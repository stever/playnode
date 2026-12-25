package main

import (
	"encoding/json"
	"testing"
)

func TestStarred(t *testing.T) {
	server := testServer(t)
	keyOf := func(body string) string {
		var made struct{ Key string }
		json.Unmarshal([]byte(body), &made)
		return made.Key
	}
	// How many of one's favourites of each kind someone sees: tracks, live sets, rooms.
	sees := func(login string) [3]int {
		status, body := call(t, server, "GET", "/api/users/one/starred", login, "")
		var out struct{ Tracks, Mixes, Rooms []map[string]any }
		if status != 200 || json.Unmarshal([]byte(body), &out) != nil || out.Tracks == nil || out.Mixes == nil || out.Rooms == nil {
			t.Fatalf("one's favourites as %q: %d %s", login, status, body)
		}
		return [3]int{len(out.Tracks), len(out.Mixes), len(out.Rooms)}
	}
	keys := func(login string) map[string][]string {
		_, body := call(t, server, "GET", "/api/me/starred", login, "")
		var out map[string][]string
		json.Unmarshal([]byte(body), &out)
		return out
	}

	// Two makes a live set and a room, both private; one, whose profile is public, stars what they can.
	_, body := call(t, server, "POST", "/api/me/mixes", "two", `{"mix": `+aMix+`}`)
	mix := keyOf(body)
	_, body = call(t, server, "POST", "/api/me/rooms", "two", `{"name": "Back room", "public": false}`)
	room := keyOf(body)
	if mix == "" || room == "" {
		t.Fatalf("a mix and a room to star: %q %q", mix, room)
	}

	// Only with a login, and only what there is.
	if status, _ := call(t, server, "GET", "/api/me/starred", "", ""); status != 403 {
		t.Errorf("what one has starred, without a login: %d", status)
	}
	for _, path := range []string{"/api/me/starred/mixes/" + mix, "/api/me/starred/rooms/" + room} {
		if status, _ := call(t, server, "PUT", path, "", ""); status != 403 {
			t.Errorf("starring %s without a login: %d", path, status)
		}
	}
	for _, path := range []string{"/api/me/starred/mixes/nothing", "/api/me/starred/rooms/nothing", "/api/me/starred/users/" + mix} {
		if status, _ := call(t, server, "PUT", path, "one", ""); status != 404 {
			t.Errorf("starring %s: %d", path, status)
		}
	}

	// A private live set is not there for anyone else; its maker may star it.
	if status, _ := call(t, server, "PUT", "/api/me/starred/mixes/"+mix, "one", ""); status != 404 {
		t.Fatalf("starring someone's private live set: %d", status)
	}
	if status, _ := call(t, server, "PUT", "/api/me/starred/mixes/"+mix, "two", ""); status != 200 {
		t.Fatalf("starring one's own live set: %d", status)
	}
	call(t, server, "PUT", "/api/me/mixes/"+mix, "two", `{"public": true}`)
	for range 2 { // Twice is once.
		if status, _ := call(t, server, "PUT", "/api/me/starred/mixes/"+mix, "one", ""); status != 200 {
			t.Fatalf("starring a public live set: %d", status)
		}
	}
	// A private room is found by its address, so whoever has that may star it.
	if status, _ := call(t, server, "PUT", "/api/me/starred/rooms/"+room, "one", ""); status != 200 {
		t.Fatalf("starring a room: %d", status)
	}
	if got := keys("one"); len(got["mixes"]) != 1 || got["mixes"][0] != mix || len(got["rooms"]) != 1 || got["rooms"][0] != room {
		t.Fatalf("what one has starred: %v", got)
	}
	// The crate is the favourite tracks and remixes.
	if status, _ := call(t, server, "PUT", "/api/me/crate", "one", `[{"track": "landslip"}]`); status != 200 {
		t.Fatalf("putting a track in the crate: %d", status)
	}

	// On the profile: everything for its user; for others, not the room that is private, unless it is theirs.
	if got := sees("one"); got != [3]int{1, 1, 1} {
		t.Fatalf("one's favourites, as one: %v", got)
	}
	if got := sees(""); got != [3]int{1, 1, 0} {
		t.Fatalf("one's favourites, as anyone: %v", got)
	}
	if got := sees("two"); got != [3]int{1, 1, 1} {
		t.Fatalf("one's favourites, as the owner of the private room: %v", got)
	}
	// A live set made private again is listed only for its maker; public once more, for all.
	call(t, server, "PUT", "/api/me/mixes/"+mix, "two", `{"public": false}`)
	if one, anyone, maker := sees("one"), sees(""), sees("two"); one[1] != 0 || anyone[1] != 0 || maker[1] != 1 || len(keys("one")["mixes"]) != 0 {
		t.Fatalf("a starred live set that went private: %v %v %v", one, anyone, maker)
	}
	call(t, server, "PUT", "/api/me/mixes/"+mix, "two", `{"public": true}`)
	if got := sees(""); got[1] != 1 {
		t.Fatalf("a starred live set that is public again: %v", got)
	}
	// A profile that is private, or not there, shows nothing to anyone else.
	for _, path := range []string{"/api/users/two/starred", "/api/users/nobody/starred"} {
		if status, _ := call(t, server, "GET", path, "one", ""); status != 404 {
			t.Errorf("%s: %d", path, status)
		}
	}
	call(t, server, "PUT", "/api/me/profile", "one", `{"public": false}`)
	if status, _ := call(t, server, "GET", "/api/users/one/starred", "", ""); status != 404 {
		t.Fatalf("the favourites of a private profile: %d", status)
	}
	if got := sees("one"); got != [3]int{1, 1, 1} {
		t.Fatalf("one's favourites on their private profile, as one: %v", got)
	}
	call(t, server, "PUT", "/api/me/profile", "one", `{"public": true}`)

	// One puts their favourites in an order of their own; and their own live sets.
	_, body = call(t, server, "POST", "/api/me/mixes", "two", `{"mix": `+aMix+`, "title": "Second"}`)
	other := keyOf(body)
	call(t, server, "PUT", "/api/me/mixes/"+other, "two", `{"public": true}`)
	call(t, server, "PUT", "/api/me/starred/mixes/"+other, "one", "")
	if got := keys("one")["mixes"]; len(got) != 2 || got[0] != other {
		t.Fatalf("favourites not yet put in order, the one starred last first: %v", got)
	}
	if status, _ := call(t, server, "PUT", "/api/me/starred/mixes/order", "one", `{"keys": ["`+mix+`", "`+other+`"]}`); status != 200 {
		t.Fatalf("putting favourites in order: %d", status)
	}
	if got := keys("one")["mixes"]; len(got) != 2 || got[0] != mix {
		t.Fatalf("favourites put in order: %v", got)
	}
	if status, _ := call(t, server, "PUT", "/api/me/starred/users/order", "one", `{"keys": []}`); status != 404 {
		t.Fatalf("putting an unknown kind in order: %d", status)
	}
	firstMix := func() string {
		_, body := call(t, server, "GET", "/api/me/mixes", "two", "")
		var list []struct{ Key string }
		json.Unmarshal([]byte(body), &list)
		return list[0].Key
	}
	if firstMix() != other {
		t.Fatalf("one's own live sets, the newest first: %s", firstMix())
	}
	if status, _ := call(t, server, "PUT", "/api/me/mixes/order", "two", `{"keys": ["`+mix+`"]}`); status != 200 || firstMix() != mix {
		t.Fatalf("putting one's live sets in order: %d", status)
	}
	call(t, server, "DELETE", "/api/me/mixes/"+other, "two", "")

	// Taking a star off; and what is removed takes its stars with it.
	if status, _ := call(t, server, "DELETE", "/api/me/starred/mixes/"+mix, "one", ""); status != 200 || sees("one")[1] != 0 {
		t.Fatalf("taking a star off: %d", status)
	}
	call(t, server, "PUT", "/api/me/starred/mixes/"+mix, "one", "")
	if status, _ := call(t, server, "DELETE", "/api/me/rooms/"+room, "two", ""); status >= 300 {
		t.Fatalf("removing a starred room: %d", status)
	}
	if status, _ := call(t, server, "DELETE", "/api/me/mixes/"+mix, "two", ""); status >= 300 {
		t.Fatalf("removing a starred live set: %d", status)
	}
	if got := keys("one"); len(got["mixes"]) != 0 || len(got["rooms"]) != 0 {
		t.Fatalf("after what was starred is removed: %v", got)
	}
}
