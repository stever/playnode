package main

import (
	"net/http"
	"sort"
	"strconv"
)

// The images that users have sent, as their own pictures or those of their remixes, mixes and rooms, wait here until a moderator
// has looked at them. An accepted image is then seen by everyone. A refused one is taken away, and its
// user is told. For moderators only: to anyone else there is nothing here.

type waiting struct {
	What   string  `json:"what"` // "user" (known by the user's number), or "remix", "mix" or "room" (by its key).
	ID     string  `json:"id"`
	Name   *string `json:"name"`
	Path   *string `json:"path"`
	By     *string `json:"by,omitempty"`
	Public *bool   `json:"public,omitempty"`
	URL    *string `json:"url"`
	Sent   int64   `json:"sent"`
}

func urlOf(cover *string) *string {
	if _, url := coverOf(cover); url != "" {
		return &url
	}
	return nil
}

func (a *app) handleModeration(w http.ResponseWriter, r *http.Request) {
	if !a.who(r).has("moderator") {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	ctx := r.Context()

	if r.Method == http.MethodGet {
		// The longest wait first.
		offset, limit := paging(r)
		var total int
		must(a.db.QueryRow(ctx, `select (select count(*) from users where avatar_pending > 0) + (select count(*) from remixes where cover_pending > 0)
			+ (select count(*) from mixes where cover_pending > 0) + (select count(*) from rooms where cover_pending > 0)`).Scan(&total))

		items := []waiting{}
		people := must1(a.db.Query(ctx, `select id, handle, avatar, avatar_pending from users where avatar_pending > 0 order by avatar_pending, id limit $1`, offset+limit))
		for people.Next() {
			var id int64
			var handle, avatar *string
			item := waiting{What: "user"}
			must(people.Scan(&id, &handle, &avatar, &item.Sent))
			item.ID, item.Name, item.URL = strconv.FormatInt(id, 10), handle, urlOf(avatar)
			if handle != nil && *handle != "" {
				path := "/" + *handle
				item.Path = &path
			}
			items = append(items, item)
		}
		must(people.Err())

		rows := must1(a.db.Query(ctx, `select `+remixColumns+` from remixes r where r.cover_pending > 0 order by r.cover_pending, r.id limit $1`, offset+limit))
		var pictures []remix
		for rows.Next() {
			pictures = append(pictures, must1(scanRemix(rows)))
		}
		must(rows.Err())
		for i := range pictures {
			x := &pictures[i]
			path := "/" + a.remixPath(ctx, x)
			items = append(items, waiting{What: "remix", ID: x.Key, Name: &x.Title, Path: &path, By: a.handleOf(ctx, x.UserID),
				Public: &x.Public, URL: urlOf(x.Cover), Sent: x.CoverPending})
		}

		// Mixes and rooms: each is known by its key, which is also its address.
		for _, of := range []struct{ what, table, name, at string }{{"mix", "mixes", "title", "/mixes/"}, {"room", "rooms", "name", "/rooms/"}} {
			sets := must1(a.db.Query(ctx, `select key, `+of.name+`, by_handle, public, cover, cover_pending from `+of.table+
				` where cover_pending > 0 order by cover_pending, id limit $1`, offset+limit))
			for sets.Next() {
				var key, name string
				var by, cover *string
				var public bool
				item := waiting{What: of.what}
				must(sets.Scan(&key, &name, &by, &public, &cover, &item.Sent))
				path := of.at + key
				item.ID, item.Name, item.Path, item.By, item.Public, item.URL = key, &name, &path, by, &public, urlOf(cover)
				items = append(items, item)
			}
			must(sets.Err())
		}

		sort.SliceStable(items, func(i, j int) bool {
			if items[i].Sent != items[j].Sent {
				return items[i].Sent < items[j].Sent
			}
			if items[i].What != items[j].What {
				return items[i].What < items[j].What
			}
			return items[i].ID < items[j].ID
		})
		items = items[min(offset, len(items)):min(offset+limit, len(items))]
		writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total})
		return
	}

	// Accept or refuse one: {"what", "id", "url": the image that was looked at, "accept": true or false}.
	// 409 if another image has been sent in its place since, or none is waiting: the list is out of date.
	sent, ok := readObject(w, r, 1<<16)
	if !ok {
		return
	}
	what, _ := sent["what"].(string)
	id, isText := sent["id"].(string)
	url, hasURL := sent["url"].(string)
	accept, isBool := sent["accept"].(bool)
	number, err := strconv.ParseInt(id, 10, 64)
	if (what != "user" && what != "remix" && what != "mix" && what != "room") || !isText || !hasURL || !isBool || (what == "user" && err != nil) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	// The table, the row, and the names of its picture and of what says that it waits or was refused.
	table, theirs, picture := "remixes", "key = $1", "cover"
	var key any = id
	switch what {
	case "user":
		table, theirs, picture, key = "users", "id = $1", "avatar", number
	case "mix":
		table = "mixes"
	case "room":
		table = "rooms"
	}

	var was *string
	var pending int64
	if !found(a.db.QueryRow(ctx, `select `+picture+`, `+picture+`_pending from `+table+` where `+theirs, key).Scan(&was, &pending)) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if _, waitingURL := coverOf(was); pending == 0 || waitingURL != url {
		w.WriteHeader(http.StatusConflict)
		return
	}

	if accept {
		must1(a.db.Exec(ctx, `update `+table+` set `+picture+`_pending = 0 where `+theirs, key))
	} else {
		must1(a.db.Exec(ctx, `update `+table+` set `+picture+` = null, `+picture+`_pending = 0, `+picture+`_refused = true where `+theirs, key))
		a.removeCoverFile(was, nil)
	}
	w.WriteHeader(http.StatusNoContent)
}
