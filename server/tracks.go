package main

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/jackc/pgx/v5"
)

// The site's tracks.

type track struct {
	Slug, Title, About string
	BPM                *float64
	Length             float64
	Piece              *string
	Settings           string
	Licence, Cover     *string
	Created            int64
}

const trackColumns = `slug, title, about, bpm, length, piece, settings, licence, cover, created`

func scanTrack(row pgx.Row) (track, error) {
	var t track
	err := row.Scan(&t.Slug, &t.Title, &t.About, &t.BPM, &t.Length, &t.Piece, &t.Settings, &t.Licence, &t.Cover, &t.Created)
	return t, err
}

// trackBySlug is a track that is on the site, or nil.
func (a *app) trackBySlug(ctx context.Context, slug string) *track {
	t, err := scanTrack(a.db.QueryRow(ctx, `select `+trackColumns+` from tracks where slug = $1 and enabled`, slug))
	if !found(err) {
		return nil
	}
	return &t
}

func (a *app) hasTrack(ctx context.Context, slug string) bool {
	var is bool
	must(a.db.QueryRow(ctx, `select exists (select 1 from tracks where slug = $1 and enabled)`, slug).Scan(&is))
	return is
}

// pieceOf names the version of the piece that a track plays, or the track's own folder for one published
// before versions were kept.
func (t *track) pieceOf() string {
	if t.Piece != nil && *t.Piece != "" {
		return *t.Piece
	}
	return t.Slug
}

func (a *app) trackJSON(ctx context.Context, t *track, who *user) map[string]any {
	publisher := who.has("publisher")
	var remixes int
	must(a.db.QueryRow(ctx, `select count(*) from remixes where source_kind = 'track' and source_ref = $1 and public`, t.Slug).Scan(&remixes))
	return map[string]any{
		"slug":     t.Slug,
		"title":    t.Title,
		"about":    t.About,
		"bpm":      t.BPM,
		"piece":    "/pieces/" + t.pieceOf() + "/",
		"settings": objectOr(t.Settings),
		"licence":  licenceFor(t.Licence, "", publisher, publisher),
		"time":     t.Length,
		"cover":    rawOr(t.Cover, "null"),
		// When it was first put on the site, and how many public remixes have been made from it.
		"released": t.Created,
		"remixes":  remixes,
	}
}

func (a *app) handleTracks(w http.ResponseWriter, r *http.Request) {
	rows := must1(a.db.Query(r.Context(),
		`select `+trackColumns+` from tracks where enabled order by sort_order is null, sort_order, title`))
	tracks := must1(pgx.CollectRows(rows, func(row pgx.CollectableRow) (track, error) { return scanTrack(row) }))
	out := []map[string]any{}
	for i := range tracks {
		out = append(out, a.trackJSON(r.Context(), &tracks[i], nil))
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *app) handleTrack(w http.ResponseWriter, r *http.Request) {
	t := a.trackBySlug(r.Context(), r.PathValue("slug"))
	if t == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	// What may be done with the track depends on who asks.
	writeJSON(w, http.StatusOK, a.trackJSON(r.Context(), t, a.who(r)))
}

// handleTrackLicence chooses the licence that one of the site's tracks is shared under: {"licence": id}.
// Only for a publisher.
func (a *app) handleTrackLicence(w http.ResponseWriter, r *http.Request) {
	if !a.who(r).has("publisher") {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	slug := r.PathValue("slug")
	if !a.hasTrack(r.Context(), slug) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	sent, ok := readObject(w, r, 1<<16)
	if !ok {
		return
	}
	id, _ := sent["licence"].(string)
	if _, known := licences[id]; !known {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	must1(a.db.Exec(r.Context(), `update tracks set licence = $2 where slug = $1`, slug, id))
	w.WriteHeader(http.StatusNoContent)
}

// handleTrackCover chooses the picture of one of the site's tracks. Only for a publisher, so an image sent
// for one does not wait for a moderator.
func (a *app) handleTrackCover(w http.ResponseWriter, r *http.Request) {
	if !a.who(r).has("publisher") {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	slug := r.PathValue("slug")
	t := a.trackBySlug(r.Context(), slug)
	if t == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	text, ok := a.readCover(w, r, "track-"+slug, trackKinds)
	if !ok {
		return
	}
	must1(a.db.Exec(r.Context(), `update tracks set cover = $2 where slug = $1`, slug, text))
	a.removeCoverFile(t.Cover, text)
	writeJSON(w, http.StatusOK, map[string]any{"cover": rawOr(text, "null")})
}

// What a user has changed about a track: get it, keep it, or forget it. The settings are JSON that the
// page makes and reads.
func (a *app) handleMyTrack(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	slug := r.PathValue("slug")
	if !a.hasTrack(r.Context(), slug) {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	if r.Method == http.MethodGet {
		var settings string
		if !found(a.db.QueryRow(r.Context(), `select settings from users_tracks where user_id = $1 and track_slug = $2`, who.ID, slug).Scan(&settings)) {
			settings = "{}"
		}
		writeJSON(w, http.StatusOK, objectOr(settings))
		return
	}

	var settings map[string]json.RawMessage
	var text []byte
	if r.Method == http.MethodPut {
		data, ok := readBody(w, r, trackSettingsMax)
		if !ok {
			return
		}
		if json.Unmarshal(data, &settings) != nil || settings == nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		text = data
	}

	// Settings with nothing in them are the track as it was made, which needs no record.
	if len(settings) > 0 {
		must1(a.db.Exec(r.Context(),
			`insert into users_tracks (user_id, track_slug, settings, updated) values ($1, $2, $3, $4)
			 on conflict (user_id, track_slug) do update set settings = excluded.settings, updated = excluded.updated`,
			who.ID, slug, string(text), now()))
	} else {
		must1(a.db.Exec(r.Context(), `delete from users_tracks where user_id = $1 and track_slug = $2`, who.ID, slug))
	}
	w.WriteHeader(http.StatusNoContent)
}
