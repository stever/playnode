package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Recorded mixes. A mix belongs to the user who made it and is private until they make it public; then
// anyone with its address can open it. The mix itself is kept as it was sent and is not read here, beyond
// checking its shape and taking the names of its tracks for the list on its page.

const (
	maxMixBytes    = 4 << 20  // The most a mix may be, as sent.
	maxMixLength   = 6 * 3600 // Seconds.
	maxMixTracks   = 200
	maxMixEvents   = 200000
	maxTitleLength = 100
	maxMixesEach   = 200 // How many mixes one user may keep.
	maxTracklist   = 500 // How many lines a mix's list of tracks may have.
)

type mixHandlers struct {
	db   *pgxpool.Pool
	auth *auth
	app  *app
}

type tracklistEntry struct {
	Title string  `json:"title"`
	At    float64 `json:"at"` // Seconds into the mix at which it is first heard.
}

type by struct {
	Handle string  `json:"handle"`
	Name   *string `json:"name"`
}

type mixSummary struct {
	Key       string           `json:"key"`
	Title     string           `json:"title"`
	About     string           `json:"about"` // What its owner says about it.
	Length    float64          `json:"length"`
	Tracklist []tracklistEntry `json:"tracklist"`
	Public    bool             `json:"public"`
	Published *time.Time       `json:"published"`
	Created   time.Time        `json:"created"`
	By        *by              `json:"by"`   // Who made it, if their profile was public when it was last saved.
	Mine      bool             `json:"mine"` // Whether it is the asker's own.
	picture
}

type mixFull struct {
	mixSummary
	Mix json.RawMessage `json:"mix"`
}

// The parts of a mix that are looked at.
type mixShape struct {
	Version int               `json:"version"`
	Length  float64           `json:"length"`
	Tracks  []json.RawMessage `json:"tracks"`
	Events  []struct {
		T  float64  `json:"t"`
		D  string   `json:"d"` // Which deck.
		K  string   `json:"k"`
		N  *int     `json:"n"`
		At *float64 `json:"at"`
	} `json:"events"`
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}

func fail(w http.ResponseWriter, err error) {
	log.Printf("error: %v", err)
	w.WriteHeader(http.StatusInternalServerError)
}

func newKey() string {
	// Twelve letters and digits that cannot be guessed.
	const letters = "abcdefghijkmnpqrstuvwxyz23456789" // 32 of them, without the ones that look alike.
	bytes := make([]byte, 12)
	rand.Read(bytes)
	for i, b := range bytes {
		bytes[i] = letters[int(b)%len(letters)]
	}
	return string(bytes)
}

func cleanTitle(title string) string {
	title = strings.Join(strings.Fields(title), " ") // No line breaks or runs of spaces.
	if utf8.RuneCountInString(title) > maxTitleLength {
		title = string([]rune(title)[:maxTitleLength])
	}
	return title
}

func readTracklist(data []byte) ([]tracklistEntry, float64, bool) {
	var shape mixShape
	if err := json.Unmarshal(data, &shape); err != nil {
		return nil, 0, false
	}
	if shape.Version != 1 || !(shape.Length > 0) || shape.Length > maxMixLength ||
		len(shape.Tracks) == 0 || len(shape.Tracks) > maxMixTracks ||
		len(shape.Events) == 0 || len(shape.Events) > maxMixEvents {
		return nil, 0, false
	}

	// When each deck next starts after each event, found in one pass from the end.
	starts := make([]*float64, len(shape.Events))
	next := map[string]*float64{}
	never := -1.0
	for i := len(shape.Events) - 1; i >= 0; i-- {
		event := shape.Events[i]
		starts[i] = next[event.D]
		if event.K == "start" {
			at := &never // It starts, at no time that can be believed: the track's own time stands.
			if event.At != nil && *event.At >= 0 && *event.At <= shape.Length {
				at = event.At
			}
			next[event.D] = at
		}
	}

	// Each track is one of this site's (see own.go), and has a title for the list.
	titles := make([]string, len(shape.Tracks))
	for i, track := range shape.Tracks {
		var has struct {
			Context struct {
				Title string `json:"title"`
			} `json:"context"`
		}
		if !trackIsOwn(track) || json.Unmarshal(track, &has) != nil {
			return nil, 0, false
		}
		titles[i] = cleanTitle(has.Context.Title)
	}

	list := []tracklistEntry{}
	for i, event := range shape.Events {
		if event.K != "track" || event.N == nil || *event.N < 0 || *event.N >= len(shape.Tracks) {
			continue
		}
		if len(list) >= maxTracklist {
			return nil, 0, false
		}
		title := titles[*event.N]
		// A track that is only set differently and started again is not listed twice in a row.
		if len(list) > 0 && list[len(list)-1].Title == title {
			continue
		}
		// It is heard from when its deck next starts, which may be some bars after it was put on.
		at := event.T
		if later := starts[i]; later != nil && *later >= 0 {
			at = *later
		}
		list = append(list, tracklistEntry{Title: title, At: at})
	}
	return list, shape.Length, true
}

func byOf(who *user) (*string, *string) {
	// Who a mix is said to be by: nobody, unless they have a handle and a public profile.
	if who.Handle == nil || *who.Handle == "" || !who.Public {
		return nil, nil
	}
	return who.Handle, who.Name
}

const summaryColumns = `key, title, length, tracklist, public, published, created, by_handle, by_name, owner, cover, cover_pending, cover_refused, about`

func scanSummary(row pgx.Row, asker *user, more ...any) (mixSummary, error) {
	var mix mixSummary
	var tracklist []byte
	var handle, name *string
	var owner, pending int64
	var cover *string
	var refused bool
	targets := append([]any{&mix.Key, &mix.Title, &mix.Length, &tracklist, &mix.Public, &mix.Published,
		&mix.Created, &handle, &name, &owner, &cover, &pending, &refused, &mix.About}, more...)
	if err := row.Scan(targets...); err != nil {
		return mix, err
	}
	if err := json.Unmarshal(tracklist, &mix.Tracklist); err != nil {
		return mix, err
	}
	if handle != nil {
		mix.By = &by{Handle: *handle, Name: name}
	}
	mix.Mine = asker != nil && asker.ID == owner
	mix.picture = pictureFor(cover, pending, refused, mix.Mine)
	return mix, nil
}

func (h *mixHandlers) asker(w http.ResponseWriter, r *http.Request, needed bool) (*user, bool) {
	who, err := h.auth.who(r.Context(), r)
	if err != nil {
		fail(w, err)
		return nil, false
	}
	if who == nil && needed {
		w.WriteHeader(http.StatusForbidden)
		return nil, false
	}
	return who, true
}

func (h *mixHandlers) listMine(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, true)
	if !ok {
		return
	}
	h.list(w, r, who, `select `+summaryColumns+` from mixes where owner = $1 order by sort_order, created desc limit $2`, who.ID, maxMixesEach)
}

// listOf is the mixes that a user has made public, the one made public last first, for anyone who may see
// their profile.
func (h *mixHandlers) listOf(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, false)
	if !ok {
		return
	}
	whose := h.app.profileUser(r.Context(), r.PathValue("handle"), idOf(who))
	if whose == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	h.list(w, r, who, `select `+summaryColumns+` from mixes where owner = $1 and public order by sort_order, published desc, id desc limit $2`,
		whose.ID, maxMixesEach)
}

func (h *mixHandlers) list(w http.ResponseWriter, r *http.Request, who *user, query string, args ...any) {
	rows, err := h.db.Query(r.Context(), query, args...)
	if err != nil {
		fail(w, err)
		return
	}
	defer rows.Close()

	list := []mixSummary{}
	for rows.Next() {
		mix, err := scanSummary(rows, who)
		if err != nil {
			fail(w, err)
			return
		}
		list = append(list, mix)
	}
	if err := rows.Err(); err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (h *mixHandlers) create(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, true)
	if !ok {
		return
	}

	// Whether they may keep another is asked before the mix is read, which is the costly part.
	var count int
	if err := h.db.QueryRow(r.Context(), `select count(*) from mixes where owner = $1`, who.ID).Scan(&count); err != nil {
		fail(w, err)
		return
	}
	if count >= maxMixesEach {
		w.WriteHeader(http.StatusConflict)
		return
	}

	var body struct {
		Title string          `json:"title"`
		Mix   json.RawMessage `json:"mix"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxMixBytes)).Decode(&body); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			w.WriteHeader(http.StatusRequestEntityTooLarge)
		} else {
			w.WriteHeader(http.StatusBadRequest)
		}
		return
	}

	tracklist, length, ok := readTracklist(body.Mix)
	if !ok {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	title := cleanTitle(body.Title)
	if title == "" {
		title = "Mix"
	}

	list, _ := json.Marshal(tracklist)
	handle, name := byOf(who)
	mix, err := scanSummary(h.db.QueryRow(r.Context(),
		`insert into mixes (key, owner, by_handle, by_name, title, length, tracklist, data)
		 values ($1, $2, $3, $4, $5, $6, $7, $8) returning `+summaryColumns,
		newKey(), who.ID, handle, name, title, length, list, []byte(body.Mix)), who)
	if err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, mix)
}

func (h *mixHandlers) get(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, false)
	if !ok {
		return
	}

	var data []byte
	mix, err := scanSummary(h.db.QueryRow(r.Context(),
		`select `+summaryColumns+`, data from mixes where key = $1`, r.PathValue("key")), who, &data)
	// A mix that is private is, to anyone else, not there.
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !mix.Public && !mix.Mine) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, mixFull{mixSummary: mix, Mix: data})
}

func (h *mixHandlers) update(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, true)
	if !ok {
		return
	}

	var body struct {
		Title  *string `json:"title"`
		About  *string `json:"about"`
		Public *bool   `json:"public"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&body); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if body.Title != nil {
		title := cleanTitle(*body.Title)
		if title == "" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		body.Title = &title
	}
	if body.About != nil {
		about := cleanAbout(*body.About)
		body.About = &about
	}

	// Who it is by is brought up to date with how its maker is now.
	handle, name := byOf(who)
	mix, err := scanSummary(h.db.QueryRow(r.Context(),
		`update mixes set
		     title = coalesce($3, title),
		     public = coalesce($4, public),
		     published = case when coalesce($4, public) and published is null then now() else published end,
		     by_handle = $5, by_name = $6, about = coalesce($7, about)
		 where key = $1 and owner = $2 returning `+summaryColumns,
		r.PathValue("key"), who.ID, body.Title, body.Public, handle, name, body.About), who)
	if errors.Is(err, pgx.ErrNoRows) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, mix)
}

func (h *mixHandlers) remove(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, true)
	if !ok {
		return
	}

	var cover *string
	err := h.db.QueryRow(context.WithoutCancel(r.Context()),
		`delete from mixes where key = $1 and owner = $2 returning cover`, r.PathValue("key"), who.ID).Scan(&cover)
	if errors.Is(err, pgx.ErrNoRows) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if err != nil {
		fail(w, err)
		return
	}
	h.app.removeCoverFile(cover, nil)
	w.WriteHeader(http.StatusNoContent)
}
