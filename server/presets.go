package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
)

// The presets of the visuals, a user's favourites among them, and a user's crate.

const (
	presetsPageMax = 200
	crateMax       = 500
)

func (a *app) favourites(ctx context.Context, user int64) []int64 {
	rows := must1(a.db.Query(ctx, `select preset_id from users_presets where user_id = $1 order by preset_id`, user))
	ids := []int64{}
	for rows.Next() {
		var id int64
		must(rows.Scan(&id))
		ids = append(ids, id)
	}
	must(rows.Err())
	return ids
}

// handlePresets lists the presets, a page at a time: {"offset", "limit", "orderBy", "order",
// "favouritesOnly", "search"}.
func (a *app) handlePresets(w http.ResponseWriter, r *http.Request) {
	sent, ok := readObject(w, r, 1<<16)
	if !ok {
		return
	}
	ctx := r.Context()
	offset, ok1 := whole(sent["offset"], 0, 1<<31)
	limit, ok2 := whole(sent["limit"], 0, 1<<31)
	if !ok1 || !ok2 {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	limit = min(limit, presetsPageMax)

	// Only by a column that there is.
	orderBy, _ := sent["orderBy"].(string)
	if _, has := sent["orderBy"]; !has || !set("id", "name", "enabled", "favourite")[orderBy] {
		orderBy = "id"
	}
	order, _ := sent["order"].(string)
	order = strings.ToLower(order)
	if order != "desc" {
		order = "asc"
	}

	where := `enabled`
	args := []any{}
	if only, _ := sent["favouritesOnly"].(bool); only {
		args = append(args, idOf(a.who(r)))
		where += ` and id in (select preset_id from users_presets where user_id = $` + strconv.Itoa(len(args)) + `)`
	}
	if search, _ := sent["search"].(string); search != "" {
		escaped := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(search)
		args = append(args, "%"+escaped+"%")
		where += ` and name ilike $` + strconv.Itoa(len(args))
	}

	var total int
	must(a.db.QueryRow(ctx, `select count(*) from presets where `+where, args...).Scan(&total))

	// Names in the order of the alphabet, whether a letter is large or small.
	by := orderBy
	if by == "name" {
		by = `lower(name) collate "C"`
	}
	rows := must1(a.db.Query(ctx, `select id, name from presets where `+where+` order by `+by+` `+order+`, id`+
		` limit `+strconv.FormatInt(limit, 10)+` offset `+strconv.FormatInt(offset, 10), args...))
	list := [][]any{}
	for rows.Next() {
		var id int64
		var name string
		must(rows.Scan(&id, &name))
		list = append(list, []any{id, name})
	}
	must(rows.Err())

	writeJSON(w, http.StatusOK, map[string]any{
		"totalRows": total, "limit": limit, "offset": offset, "orderBy": orderBy, "order": order,
		"presets": map[string]any{"columns": []string{"id", "name"}, "rows": list},
	})
}

// handleRandomPreset answers the number of a preset chosen by chance. With favouritesOnly=true it is one
// of the user's favourites, if they have any. With exclude=<number> it is another than that one, if there is.
func (a *app) handleRandomPreset(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	query := r.URL.Query()
	exclude, err := strconv.ParseInt(query.Get("exclude"), 10, 64)
	if err != nil {
		exclude = 0
	}

	var id int64
	got := false
	if query.Get("favouritesOnly") == "true" {
		got = found(a.db.QueryRow(ctx,
			`select id from presets where enabled and id in (select preset_id from users_presets where user_id = $1)
			 order by id = $2, random() limit 1`, idOf(a.who(r)), exclude).Scan(&id))
	}
	if !got {
		got = found(a.db.QueryRow(ctx, `select id from presets where enabled order by id = $1, random() limit 1`, exclude).Scan(&id))
	}
	// A site need not have any presets.
	if !got {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Write([]byte(strconv.FormatInt(id, 10)))
}

func (a *app) handlePreset(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	var name string
	var preset *string
	if err != nil || !found(a.db.QueryRow(r.Context(), `select name, json from presets where id = $1 and enabled`, id).Scan(&name, &preset)) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"name": name, "preset": rawOr(preset, "null")})
}

func (a *app) handleFavourites(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, a.favourites(r.Context(), who.ID))
}

// handleFavourite adds or removes one of the logged-in user's favourite presets.
func (a *app) handleFavourite(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	var is bool
	if err == nil {
		must(a.db.QueryRow(ctx, `select exists (select 1 from presets where id = $1)`, id).Scan(&is))
	}
	if !is {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if r.Method == http.MethodPut {
		must1(a.db.Exec(ctx, `insert into users_presets (user_id, preset_id) values ($1, $2) on conflict do nothing`, who.ID, id))
	} else {
		must1(a.db.Exec(ctx, `delete from users_presets where user_id = $1 and preset_id = $2`, who.ID, id))
	}
	w.WriteHeader(http.StatusNoContent)
}

// What is in a crate: a track of the site, by its slug, or a remix, by its key.
type crateRef struct {
	Track *string `json:"track,omitempty"`
	Remix *string `json:"remix,omitempty"`
}

// handleCrate is the logged-in user's crate: the tracks and remixes they have starred, to mix from, in
// their order. It is put as a whole: [{"track": slug} or {"remix": key}, ...].
func (a *app) handleCrate(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	ctx := r.Context()

	if r.Method == http.MethodPut {
		data, ok := readBody(w, r, 1<<18)
		if !ok {
			return
		}
		var given []map[string]any
		if json.Unmarshal(data, &given) != nil || given == nil || len(given) > crateMax {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		refs := []crateRef{}
		seen := map[string]bool{}
		for _, each := range given {
			kind := "remix"
			if _, has := each["track"]; has {
				kind = "track"
			}
			name, isText := each[kind].(string)
			if each == nil || !isText || len([]rune(name)) > 200 {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if seen[kind+" "+name] {
				continue
			}
			seen[kind+" "+name] = true
			if kind == "track" {
				refs = append(refs, crateRef{Track: &name})
			} else {
				refs = append(refs, crateRef{Remix: &name})
			}
		}
		must1(a.db.Exec(ctx, `update users set crate = $2 where id = $1`, who.ID, marshal(refs)))
	}

	// The crate as the page takes tracks in a list. What is no longer there to be seen (a track taken off
	// the site, a remix removed or made private) is left out; it is gone for good the next time the crate is put.
	var text string
	must(a.db.QueryRow(ctx, `select crate from users where id = $1`, who.ID).Scan(&text))
	var refs []crateRef
	json.Unmarshal([]byte(text), &refs)
	items := []map[string]any{}
	for _, ref := range refs {
		if ref.Track != nil {
			if t := a.trackBySlug(ctx, *ref.Track); t != nil {
				items = append(items, a.trackJSON(ctx, t, who))
			}
		} else if ref.Remix != nil {
			if row := a.remixByKey(ctx, *ref.Remix, who.ID); row != nil {
				items = append(items, a.remixJSON(ctx, row, who.ID, false))
			}
		}
	}
	writeJSON(w, http.StatusOK, items)
}
