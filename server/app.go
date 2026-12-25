package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"html/template"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// What the handlers share.
type app struct {
	cfg   config
	db    *pgxpool.Pool
	auth  *auth
	pages *template.Template
	files fileCache // What has been read of the files that the database holds (see files.go).

	siteMu   sync.Mutex // The site's settings, as they were last read (see config.go).
	siteKept *site
	siteRead time.Time

	links    limiter                  // How often login links have been asked for and tried (see links.go).
	linkSent func(email, link string) // Told of each link, where the tests set it.

	sourceOnce sync.Once
	source     []byte
}

const (
	listPageDefault = 20
	listPageMax     = 100
)

// Something that went wrong which is nobody's mistake but the server's is not handled where it happens: it
// is thrown, and caught in one place (see recovering), which answers 500.
func must(err error) {
	if err != nil {
		panic(err)
	}
}

func must1[T any](value T, err error) T {
	must(err)
	return value
}

// found says whether a row was there. Any other trouble is thrown.
func found(err error) bool {
	if errors.Is(err, pgx.ErrNoRows) {
		return false
	}
	must(err)
	return true
}

func now() int64 {
	return time.Now().Unix()
}

// who is the user a request is from, or nil.
func (a *app) who(r *http.Request) *user {
	return must1(a.auth.who(r.Context(), r))
}

// need is the user a request is from. Without one it answers 403 and false.
func (a *app) need(w http.ResponseWriter, r *http.Request) (*user, bool) {
	who := a.who(r)
	if who == nil {
		w.WriteHeader(http.StatusForbidden)
	}
	return who, who != nil
}

// readBody is what was sent, if it is no more than so many bytes; otherwise it answers 413 and false.
func readBody(w http.ResponseWriter, r *http.Request, most int64) ([]byte, bool) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, most))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			w.WriteHeader(http.StatusRequestEntityTooLarge)
		} else {
			w.WriteHeader(http.StatusBadRequest)
		}
		return nil, false
	}
	return data, true
}

// parseJSON reads JSON with its numbers kept as they were written.
func parseJSON(data []byte) (any, bool) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return nil, false
	}
	if _, err := decoder.Token(); err != io.EOF {
		return nil, false
	}
	return value, true
}

// readObject is the JSON object that was sent; otherwise it answers 400 (or 413) and false.
func readObject(w http.ResponseWriter, r *http.Request, most int64) (map[string]any, bool) {
	data, ok := readBody(w, r, most)
	if !ok {
		return nil, false
	}
	value, ok := parseJSON(data)
	object, isObject := value.(map[string]any)
	if !ok || !isObject {
		w.WriteHeader(http.StatusBadRequest)
		return nil, false
	}
	return object, true
}

func problem(w http.ResponseWriter, what string) {
	writeJSON(w, http.StatusBadRequest, map[string]string{"error": what})
}

// whole is a whole number that was sent, within bounds.
func whole(value any, least, most int64) (int64, bool) {
	number, ok := value.(json.Number)
	if !ok {
		return 0, false
	}
	n, err := strconv.ParseInt(string(number), 10, 64)
	return n, err == nil && n >= least && n <= most
}

// paging is which part of a list is asked for: ?offset=..&limit=.. A page of twenty from the start, if not said.
func paging(r *http.Request) (offset, limit int) {
	query := r.URL.Query()
	offset, limit = 0, listPageDefault
	var err1, err2 error
	if text := query.Get("offset"); text != "" {
		offset, err1 = strconv.Atoi(text)
	}
	if text := query.Get("limit"); text != "" {
		limit, err2 = strconv.Atoi(text)
	}
	if err1 != nil || err2 != nil {
		return 0, listPageDefault
	}
	return max(0, offset), min(listPageMax, max(1, limit))
}

// recovering answers 500 for whatever was thrown, and says so in the log.
func (a *app) recovering(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if thrown := recover(); thrown != nil {
				if thrown == http.ErrAbortHandler {
					panic(thrown)
				}
				log.Printf("error: %s %s: %v", r.Method, r.URL.Path, thrown)
				a.page(w, r, "500.html", http.StatusInternalServerError)
			}
		}()
		header := w.Header()
		header.Set("X-Content-Type-Options", "nosniff")
		// The site is not shown inside another site's page, does not say where its visitors came from, and
		// takes no <base> or form target from elsewhere. (A theme's files set a stricter policy of their own.)
		header.Set("Content-Security-Policy", "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'")
		header.Set("X-Frame-Options", "SAMEORIGIN")
		header.Set("Referrer-Policy", "same-origin")
		header.Set("Cross-Origin-Opener-Policy", "same-origin")
		if strings.HasPrefix(a.cfg.siteURL, "https://") {
			header.Set("Strict-Transport-Security", "max-age=15552000")
		}
		next.ServeHTTP(w, r)
	})
}

// rawOr is text that is JSON, passed on as it is; or something else if it is not.
func rawOr(text *string, otherwise string) json.RawMessage {
	if text != nil && *text != "" && json.Valid([]byte(*text)) {
		return json.RawMessage(*text)
	}
	return json.RawMessage(otherwise)
}

// objectOr is text that is a JSON object, or {}.
func objectOr(text string) json.RawMessage {
	var object map[string]json.RawMessage
	if json.Unmarshal([]byte(text), &object) != nil || object == nil {
		return json.RawMessage("{}")
	}
	return json.RawMessage(text)
}
