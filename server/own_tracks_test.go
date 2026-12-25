package main

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// A user's own track: kept with the remixes, listed apart from them, and never called one.
func TestOwnTracks(t *testing.T) {
	server := testServer(t)
	ctx := context.Background()
	db, err := pgxpool.New(ctx, os.Getenv("TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// As "publish --as one" leaves it, then made public by its user.
	if _, err := db.Exec(ctx,
		`insert into remixes (key, slug, user_id, title, about, settings, licence, licence_bound, created, updated, public, published,
		     piece, bpm, length, source_kind, source_ref, source_title, origin_slug, origin_title)
		 values ('own0000001', 'jasmine', 1, 'Jasmine', 'Mine.', '{}', 'by', '', 5, 5, true, 5, 'u1-jasmine/v1', 138, 200, 'none', '', '', '', '')`); err != nil {
		t.Fatal(err)
	}
	total := func(path, login string) int {
		status, body := call(t, server, "GET", path, login, "")
		var list struct{ Total int }
		if status != 200 || json.Unmarshal([]byte(body), &list) != nil {
			t.Fatalf("%s: %d %s", path, status, body)
		}
		return list.Total
	}

	// Among their tracks, and not among their remixes.
	for path, want := range map[string]int{"/api/users/one/tracks": 1, "/api/users/one/remixes": 0} {
		if got := total(path, ""); got != want {
			t.Errorf("%s: %d", path, got)
		}
	}
	if tracks, remixes := total("/api/me/tracks", "one"), total("/api/me/remixes", "one"); tracks != 1 || remixes != 0 {
		t.Fatalf("one's own lists: %d tracks, %d remixes", tracks, remixes)
	}
	_, body := call(t, server, "GET", "/api/users/one/remixes/jasmine", "", "")
	var own struct {
		Slug, Title, About string
		Remix              map[string]any
		Licence            map[string]any
	}
	json.Unmarshal([]byte(body), &own)
	if own.Slug != "one/jasmine" || own.About != "Mine." || own.Remix["original"] != true || own.Remix["source"] != nil || own.Remix["origin"] != nil || own.Licence["canRemix"] != true {
		t.Fatalf("a user's own track: %s", body)
	}
	if _, feed := call(t, server, "GET", "/one/feed.xml", "", ""); !strings.Contains(feed, "<summary>Mine.</summary>") || strings.Contains(feed, "A remix of") {
		t.Fatalf("the feed, with a track of the user's own: %s", feed)
	}

	// A remix of it says where it comes from; one of that remix still names the track as its origin.
	call(t, server, "PUT", "/api/me/profile", "two", `{"handle": "second"}`)
	status, body := call(t, server, "POST", "/api/me/remixes", "two", `{"source": {"remix": "own0000001"}, "title": "Jasmine again"}`)
	var made struct{ Key string }
	if json.Unmarshal([]byte(body), &made); status != 201 || made.Key == "" {
		t.Fatalf("a remix of a user's own track: %d %s", status, body)
	}
	status, body = call(t, server, "POST", "/api/me/remixes", "two", `{"source": {"remix": "`+made.Key+`"}, "title": "And again"}`)
	var second struct{ Key string }
	if json.Unmarshal([]byte(body), &second); status != 201 {
		t.Fatalf("a remix of that remix: %d %s", status, body)
	}
	_, body = call(t, server, "GET", "/api/remixes/"+second.Key, "two", "")
	var remix struct {
		Remix struct{ Source, Origin map[string]any }
	}
	json.Unmarshal([]byte(body), &remix)
	if origin := remix.Remix.Origin; origin["site"] != false || origin["path"] != "/one/jasmine" || origin["title"] != "Jasmine" || origin["there"] != true || origin["sameVersion"] != true ||
		remix.Remix.Source["title"] != "Jasmine again" {
		t.Fatalf("where a remix of a remix of a user's track comes from: %s", body)
	}
	if tracks, remixes := total("/api/me/tracks", "two"), total("/api/me/remixes", "two"); tracks != 0 || remixes != 2 {
		t.Fatalf("two's own lists: %d tracks, %d remixes", tracks, remixes)
	}
	// Its user puts their tracks in an order of their own, which is how others are shown them too.
	db.Exec(ctx, `insert into remixes (key, slug, user_id, title, settings, licence, licence_bound, created, updated, public, published,
		     piece, bpm, length, source_kind, source_ref, source_title, origin_slug, origin_title)
		 values ('own0000002', 'later', 1, 'Later', '{}', 'by', '', 9, 9, true, 9, 'u1-later/v1', 120, 100, 'none', '', '', '', '')`)
	first := func(login string) string {
		_, body := call(t, server, "GET", "/api/users/one/tracks?sort=own", login, "")
		var list struct{ Items []struct{ Title string } }
		json.Unmarshal([]byte(body), &list)
		if len(list.Items) != 2 {
			t.Fatalf("one's tracks: %s", body)
		}
		return list.Items[0].Title
	}
	if got := first(""); got != "Later" {
		t.Fatalf("tracks that have not been put in order, the newest first: %s", got)
	}
	if status, _ := call(t, server, "PUT", "/api/me/tracks/order", "two", `{"keys": ["own0000001", "own0000002"]}`); status != 200 || first("") != "Later" {
		t.Fatalf("someone else putting one's tracks in order: %d", status)
	}
	if status, _ := call(t, server, "PUT", "/api/me/tracks/order", "one", `{"keys": ["own0000001", "nothing"]}`); status != 200 || first("") != "Jasmine" {
		t.Fatalf("putting one's tracks in order: %d, first %s", status, first(""))
	}
	if status, _ := call(t, server, "PUT", "/api/me/tracks/order", "", `{"keys": []}`); status != 403 {
		t.Fatalf("putting tracks in order without a login: %d", status)
	}

	// It is not one of the site's tracks, so no remix can be published as it.
	call(t, server, "PUT", "/api/me/remixes/"+made.Key, "two", `{"public": true}`)
	if status, _ := call(t, server, "POST", "/api/remixes/"+made.Key+"/publish", "one", ""); status != 409 {
		t.Fatalf("publishing a remix of a user's track as the site's: %d", status)
	}
	if got := total("/api/remixes/own0000001/remixes", ""); got != 1 {
		t.Fatalf("the public remixes of a user's own track: %d", got)
	}
}
