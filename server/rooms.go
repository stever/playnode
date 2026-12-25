package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Listening rooms. A room has an owner, who mixes in it. A public room is listed for everyone; a private
// one is reached only by its address, which cannot be guessed, so whoever is given the address is invited.

const (
	maxRoomsEach   = 20
	maxAboutLength = 400 // Characters in what a room or a mix says about itself.
)

// cleanAbout is what a room or a mix says about itself, as it is kept: one paragraph, and not a long one.
func cleanAbout(about string) string {
	about = strings.Join(strings.Fields(about), " ")
	if utf8.RuneCountInString(about) > maxAboutLength {
		about = string([]rune(about)[:maxAboutLength])
	}
	return about
}

type roomHandlers struct {
	db   *pgxpool.Pool
	auth *auth
	hub  *hub
	app  *app
}

type room struct {
	Key       string    `json:"key"`
	Name      string    `json:"name"`
	About     string    `json:"about"` // What its owner says about it.
	Public    bool      `json:"public"`
	Created   time.Time `json:"created"`
	By        *by       `json:"by"`
	Mine      bool      `json:"mine"`
	Live      bool      `json:"live"`      // Whether someone is mixing in it now.
	Listeners int       `json:"listeners"` // How many are listening.
	picture
	owner int64
}

const roomColumns = `key, name, public, created, by_handle, by_name, owner, cover, cover_pending, cover_refused, about`

func (h *roomHandlers) scan(row pgx.Row, asker *user) (room, error) {
	var found room
	var handle, name, cover *string
	var pending int64
	var refused bool
	if err := row.Scan(&found.Key, &found.Name, &found.Public, &found.Created, &handle, &name, &found.owner,
		&cover, &pending, &refused, &found.About); err != nil {
		return found, err
	}
	if handle != nil {
		found.By = &by{Handle: *handle, Name: name}
	}
	found.Mine = asker != nil && asker.ID == found.owner
	found.picture = pictureFor(cover, pending, refused, found.Mine)
	found.Live, found.Listeners = h.hub.state(found.Key)
	return found, nil
}

func (h *roomHandlers) asker(w http.ResponseWriter, r *http.Request, needed bool) (*user, bool) {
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

func (h *roomHandlers) list(w http.ResponseWriter, r *http.Request, asker *user, query string, args ...any) {
	rows, err := h.db.Query(r.Context(), query, args...)
	if err != nil {
		fail(w, err)
		return
	}
	defer rows.Close()

	list := []room{}
	for rows.Next() {
		found, err := h.scan(rows, asker)
		if err != nil {
			fail(w, err)
			return
		}
		list = append(list, found)
	}
	if err := rows.Err(); err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (h *roomHandlers) listMine(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, true)
	if !ok {
		return
	}
	h.list(w, r, who, `select `+roomColumns+` from rooms where owner = $1 order by created desc`, who.ID)
}

func (h *roomHandlers) listPublic(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, false)
	if !ok {
		return
	}
	h.list(w, r, who, `select `+roomColumns+` from rooms where public order by created desc limit 200`)
}

func (h *roomHandlers) find(ctx context.Context, key string, asker *user) (room, error) {
	return h.scan(h.db.QueryRow(ctx, `select `+roomColumns+` from rooms where key = $1`, key), asker)
}

func (h *roomHandlers) get(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, false)
	if !ok {
		return
	}
	found, err := h.find(r.Context(), r.PathValue("key"), who)
	if errors.Is(err, pgx.ErrNoRows) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, found)
}

func (h *roomHandlers) create(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, true)
	if !ok {
		return
	}

	var body struct {
		Name   string `json:"name"`
		About  string `json:"about"`
		Public bool   `json:"public"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&body); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	name := cleanTitle(body.Name)
	if name == "" {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	var count int
	if err := h.db.QueryRow(r.Context(), `select count(*) from rooms where owner = $1`, who.ID).Scan(&count); err != nil {
		fail(w, err)
		return
	}
	if count >= maxRoomsEach {
		w.WriteHeader(http.StatusConflict)
		return
	}

	handle, byName := byOf(who)
	found, err := h.scan(h.db.QueryRow(r.Context(),
		`insert into rooms (key, owner, by_handle, by_name, name, public, about) values ($1, $2, $3, $4, $5, $6, $7) returning `+roomColumns,
		newKey(), who.ID, handle, byName, name, body.Public, cleanAbout(body.About)), who)
	if err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, found)
}

func (h *roomHandlers) update(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, true)
	if !ok {
		return
	}

	var body struct {
		Name   *string `json:"name"`
		About  *string `json:"about"`
		Public *bool   `json:"public"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&body); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if body.Name != nil {
		name := cleanTitle(*body.Name)
		if name == "" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		body.Name = &name
	}
	if body.About != nil {
		about := cleanAbout(*body.About)
		body.About = &about
	}

	handle, byName := byOf(who)
	found, err := h.scan(h.db.QueryRow(r.Context(),
		`update rooms set name = coalesce($3, name), public = coalesce($4, public), by_handle = $5, by_name = $6,
		     about = coalesce($7, about)
		 where key = $1 and owner = $2 returning `+roomColumns,
		r.PathValue("key"), who.ID, body.Name, body.Public, handle, byName, body.About), who)
	if errors.Is(err, pgx.ErrNoRows) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, found)
}

func (h *roomHandlers) remove(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, true)
	if !ok {
		return
	}
	key := r.PathValue("key")
	var cover *string
	err := h.db.QueryRow(context.WithoutCancel(r.Context()),
		`delete from rooms where key = $1 and owner = $2 returning cover`, key, who.ID).Scan(&cover)
	if errors.Is(err, pgx.ErrNoRows) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if err != nil {
		fail(w, err)
		return
	}
	h.app.removeCoverFile(cover, nil)
	h.hub.close(key)
	w.WriteHeader(http.StatusNoContent)
}
