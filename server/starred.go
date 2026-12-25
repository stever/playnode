package main

import (
	"encoding/json"
	"net/http"
)

// A user's favourites: the live sets (recorded mixes) and rooms they have starred, and the tracks and remixes
// in their crate, which is what the star on those fills. They are shown on the user's profile, to whoever may
// see the profile, without what is private: a live set or remix that is not public is listed only for its
// maker, and a room that is not public only for its owner and for the user whose favourite it is.
// A live set can be starred by whoever may open it: its maker, or anyone once it is public. A room can be
// starred by anyone who has its address, which is what a private room is found by.

const starredMax = 500 // Of each kind, for one user.

// The kinds of thing that are starred: the table of each, its table of favourites and the column there, and
// who may see one.
var starredKinds = map[string]struct{ table, favourites, column, visible string }{
	"mixes": {"mixes", "mix_favourites", "mix_id", "(t.public or t.owner = $1)"},
	"rooms": {"rooms", "room_favourites", "room_id", "true"},
}

// GET /api/me/starred: the keys of what the user has starred, {"mixes": [...], "rooms": [...]}.
func (a *app) handleStarred(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	out := map[string][]string{}
	for kind, of := range starredKinds {
		keys := []string{}
		rows := must1(a.db.Query(r.Context(),
			`select t.key from `+of.table+` t join `+of.favourites+` f on f.`+of.column+` = t.id
			 where f.user_id = $1 and `+of.visible+` order by f.sort_order, f.starred desc`, who.ID))
		for rows.Next() {
			var key string
			must(rows.Scan(&key))
			keys = append(keys, key)
		}
		rows.Close()
		must(rows.Err())
		out[kind] = keys
	}
	writeJSON(w, http.StatusOK, out)
}

// PUT and DELETE /api/me/starred/{kind}/{key}: star one, or take the star off.
func (a *app) handleStar(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	of, known := starredKinds[r.PathValue("kind")]
	if !known {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	ctx := r.Context()
	key := r.PathValue("key")

	if r.Method == http.MethodDelete {
		must1(a.db.Exec(ctx, `delete from `+of.favourites+` f using `+of.table+` t where f.`+of.column+` = t.id and f.user_id = $1 and t.key = $2`, who.ID, key))
		writeJSON(w, http.StatusOK, map[string]bool{"starred": false})
		return
	}

	var id int64
	if !found(a.db.QueryRow(ctx, `select t.id from `+of.table+` t where t.key = $2 and `+of.visible+` and $1::bigint is not null`, who.ID, key).Scan(&id)) {
		// What cannot be seen is, to the asker, not there.
		w.WriteHeader(http.StatusNotFound)
		return
	}
	var count int
	must(a.db.QueryRow(ctx, `select count(*) from `+of.favourites+` where user_id = $1`, who.ID).Scan(&count))
	if count >= starredMax {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "full"})
		return
	}
	must1(a.db.Exec(ctx, `insert into `+of.favourites+` (user_id, `+of.column+`) values ($1, $2) on conflict do nothing`, who.ID, id))
	writeJSON(w, http.StatusOK, map[string]bool{"starred": true})
}

// GET /api/me/starred/rooms: the rooms the user has starred, the one starred last first.
func (h *roomHandlers) listStarred(w http.ResponseWriter, r *http.Request) {
	who, ok := h.asker(w, r, true)
	if !ok {
		return
	}
	h.list(w, r, who, `select `+roomColumns+` from rooms join room_favourites f on f.room_id = rooms.id
		where f.user_id = $1 order by f.sort_order, f.starred desc limit $2`, who.ID, starredMax)
}

// GET /api/users/{handle}/starred: a user's favourites as the asker may see them,
// {"tracks": [...], "mixes": [...], "rooms": [...]}, each as its own lists have it. For anyone who may see the
// profile.
func (a *app) handleUserStarred(mixes *mixHandlers, rooms *roomHandlers) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		who := a.who(r)
		asker := idOf(who)
		whose := a.profileUser(ctx, r.PathValue("handle"), asker)
		if whose == nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}

		// The crate, in its order. What the asker may not see, or is no longer there, is left out.
		var text string
		must(a.db.QueryRow(ctx, `select crate from users where id = $1`, whose.ID).Scan(&text))
		var refs []crateRef
		json.Unmarshal([]byte(text), &refs)
		tracks := []map[string]any{}
		for _, ref := range refs {
			if ref.Track != nil {
				if t := a.trackBySlug(ctx, *ref.Track); t != nil {
					tracks = append(tracks, a.trackJSON(ctx, t, who))
				}
			} else if ref.Remix != nil {
				if row := a.remixByKey(ctx, *ref.Remix, asker); row != nil {
					tracks = append(tracks, a.remixJSON(ctx, row, asker, false))
				}
			}
		}

		sets := []mixSummary{}
		rows := must1(a.db.Query(ctx, `select `+summaryColumns+` from mixes join mix_favourites f on f.mix_id = mixes.id
			where f.user_id = $1 and (public or owner = $2) order by f.sort_order, f.starred desc limit $3`, whose.ID, asker, starredMax))
		for rows.Next() {
			sets = append(sets, must1(scanSummary(rows, who)))
		}
		rows.Close()
		must(rows.Err())

		places := []room{}
		rows = must1(a.db.Query(ctx, `select `+roomColumns+` from rooms join room_favourites f on f.room_id = rooms.id
			where f.user_id = $1 and (public or owner = $2 or f.user_id = $2) order by f.sort_order, f.starred desc limit $3`, whose.ID, asker, starredMax))
		for rows.Next() {
			places = append(places, must1(rooms.scan(rows, who)))
		}
		rows.Close()
		must(rows.Err())

		writeJSON(w, http.StatusOK, map[string]any{"tracks": tracks, "mixes": sets, "rooms": places})
	}
}

// PUT /api/me/starred/{kind}/order: the user's favourites of one kind, in the order sent (see putOrder).
func (a *app) handleStarOrder(w http.ResponseWriter, r *http.Request) {
	of, known := starredKinds[r.PathValue("kind")]
	if !known {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	a.putOrder(w, r,
		`select t.key from `+of.table+` t join `+of.favourites+` f on f.`+of.column+` = t.id where f.user_id = $1 order by f.sort_order, f.starred desc`,
		`update `+of.favourites+` f set sort_order = $3 from `+of.table+` t where f.`+of.column+` = t.id and f.user_id = $1 and t.key = $2`)
}
