package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// These run against a real database, named by TEST_DATABASE_URL, which is emptied first. There are two users,
// whose logins are "one" and "two": one has a public profile, a name and both roles, the other nothing.

func testServer(t *testing.T) *httptest.Server {
	t.Helper()
	database := os.Getenv("TEST_DATABASE_URL")
	if database == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	// The tests empty the database they are given. One that is not named as a test's is not touched.
	if parsed, err := url.Parse(database); err != nil || !strings.Contains(strings.ToLower(parsed.Path), "test") {
		t.Fatal("TEST_DATABASE_URL must name a database with \"test\" in its name: the tests empty it")
	}
	handler, closeAll, err := newServer(context.Background(), config{database: database, playerDir: "..", version: "test"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeAll)

	db, err := pgxpool.New(context.Background(), database)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := context.Background()
	if _, err := db.Exec(ctx, `truncate mixes, rooms, remixes, follows, users_tracks, users_presets, sessions, users, presets, tracks restart identity cascade`); err != nil {
		t.Fatal(err)
	}
	// A picture and a piece, as the database keeps them, and the site's settings as they start.
	for _, query := range []string{
		`delete from covers`, `delete from piece_files`, `delete from themes`,
		`update site_settings set name = '', intro = '', head_html = '', body_html = '', theme = null`,
		`insert into covers (name, data, created) values ('earlier.jpg', '\xffd8ffd9', 1)`,
		`insert into piece_files (name, piece, data, etag) values
			('landslip/v1/bundle.json', 'landslip/v1', convert_to('{"bpm": 139}', 'UTF8'), 'a'),
			('landslip/v1/synthdefs/kick.scsyndef', 'landslip/v1', convert_to('SCgf', 'UTF8'), 'b')`,
	} {
		if _, err := db.Exec(ctx, query); err != nil {
			t.Fatal(err)
		}
	}
	password, _ := hashPassword("correct horse")
	for _, query := range []string{
		`insert into users (username, password, full_name, display_name, handle, public, roles, date_created) values
			('one@example.invalid', $1, 'One Person', 'Number One', 'one', true, 'publisher,moderator,uploader', 1),
			('two@example.invalid', $1, '', '', 'two', false, '', 1)`,
	} {
		if _, err := db.Exec(ctx, query, password); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(ctx, `insert into sessions (token_hash, user_id, created, last_used) values ($1, 1, $3, $3), ($2, 2, $3, $3)`,
		tokenHash("one"), tokenHash("two"), now()); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `insert into tracks (slug, title, about, bpm, length, piece, created, updated) values ('landslip', 'landslip', 'About it.', 139, 283, 'landslip/v1', 5, 5)`); err != nil {
		t.Fatal(err)
	}

	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	return server
}

func call(t *testing.T, server *httptest.Server, method, path, login, body string) (int, string) {
	t.Helper()
	request, _ := http.NewRequest(method, server.URL+path, strings.NewReader(body))
	if login != "" {
		request.Header.Set("Authorization", "Bearer "+login)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	text, _ := io.ReadAll(response.Body)
	return response.StatusCode, string(text)
}

const aMix = `{"version": 1, "length": 49.9, "tracks": [{"url": "/pieces/landslip/x/", "context": {"title": "landslip"}, "settings": {}},
	{"url": "/pieces/mirrorball/y/", "context": {"title": "mirrorball"}, "settings": {}}],
	"events": [{"t": 0, "d": "a", "k": "track", "n": 0}, {"t": 0, "d": "a", "k": "start"},
	{"t": 22.7, "d": "b", "k": "track", "n": 1}, {"t": 22.7, "d": "b", "k": "start", "at": 24.3}, {"t": 49.9, "k": "end"}]}`

func TestMixes(t *testing.T) {
	server := testServer(t)

	// The page of a mix is the player's one page.
	if status, body := call(t, server, "GET", "/mixes/abc", "", ""); status != 200 || !strings.Contains(body, "/static/dist/bundle.js") {
		t.Fatalf("a mix's page: %d %q", status, body)
	}

	// Saving needs a login.
	if status, _ := call(t, server, "POST", "/api/me/mixes", "", `{"mix": `+aMix+`}`); status != 403 {
		t.Fatalf("saving without a login: %d", status)
	}
	if status, _ := call(t, server, "POST", "/api/me/mixes", "wrong", `{"mix": `+aMix+`}`); status != 403 {
		t.Fatalf("saving with a bad login: %d", status)
	}

	// What is not a mix is refused.
	for _, bad := range []string{`{}`, `{"mix": {}}`, `{"mix": {"version": 2, "length": 1, "tracks": [{}], "events": [{}]}}`,
		`{"mix": {"version": 1, "length": 999999, "tracks": [{}], "events": [{}]}}`, `not json`} {
		if status, _ := call(t, server, "POST", "/api/me/mixes", "one", bad); status != 400 {
			t.Fatalf("saving %s: %d", bad, status)
		}
	}
	big, _ := json.Marshal(map[string]any{"title": strings.Repeat("x", maxMixBytes), "mix": json.RawMessage(aMix)})
	if status, _ := call(t, server, "POST", "/api/me/mixes", "one", string(big)); status != 413 {
		t.Fatalf("saving something very large: %d", status)
	}

	// Saved, it is private, with its tracks listed and a title that has been tidied.
	status, body := call(t, server, "POST", "/api/me/mixes", "one", `{"title": "  A\nmix  `+strings.Repeat("y", 200)+`", "mix": `+aMix+`}`)
	if status != 201 {
		t.Fatalf("saving: %d %s", status, body)
	}
	var saved mixSummary
	json.Unmarshal([]byte(body), &saved)
	if len(saved.Key) != 12 || saved.Public || !saved.Mine || len([]rune(saved.Title)) != maxTitleLength || !strings.HasPrefix(saved.Title, "A mix y") {
		t.Fatalf("what was saved: %+v", saved)
	}
	if len(saved.Tracklist) != 2 || saved.Tracklist[1].Title != "mirrorball" || saved.Tracklist[1].At != 24.3 || saved.Length != 49.9 {
		t.Fatalf("its tracks: %+v", saved)
	}
	if saved.By == nil || saved.By.Handle != "one" || saved.By.Name == nil || *saved.By.Name != "Number One" {
		t.Fatalf("who it is by: %+v", saved.By)
	}

	// Its owner can open it, and gets the mix back as it was sent. Nobody else can see that it is there.
	status, body = call(t, server, "GET", "/api/mixes/"+saved.Key, "one", "")
	var full mixFull
	json.Unmarshal([]byte(body), &full)
	var sent, got any
	json.Unmarshal([]byte(aMix), &sent)
	json.Unmarshal(full.Mix, &got)
	sentAgain, _ := json.Marshal(sent)
	gotAgain, _ := json.Marshal(got)
	if status != 200 || !bytes.Equal(sentAgain, gotAgain) || !full.Mine {
		t.Fatalf("opening my own: %d %s", status, body)
	}
	for _, login := range []string{"", "two"} {
		if status, _ := call(t, server, "GET", "/api/mixes/"+saved.Key, login, ""); status != 404 {
			t.Fatalf("opening a private mix as %q: %d", login, status)
		}
	}

	// Only its owner can change it or remove it.
	if status, _ := call(t, server, "PUT", "/api/me/mixes/"+saved.Key, "two", `{"public": true}`); status != 404 {
		t.Fatalf("changing someone else's: %d", status)
	}
	if status, _ := call(t, server, "DELETE", "/api/me/mixes/"+saved.Key, "two", ""); status != 404 {
		t.Fatalf("removing someone else's: %d", status)
	}
	if status, _ := call(t, server, "PUT", "/api/me/mixes/"+saved.Key, "one", `{"title": "   "}`); status != 400 {
		t.Fatalf("an empty title: %d", status)
	}

	// Made public, anyone can open it, and it is not theirs.
	status, body = call(t, server, "PUT", "/api/me/mixes/"+saved.Key, "one", `{"title": "Friday", "public": true}`)
	json.Unmarshal([]byte(body), &saved)
	if status != 200 || !saved.Public || saved.Published == nil || saved.Title != "Friday" {
		t.Fatalf("making it public: %d %s", status, body)
	}
	status, body = call(t, server, "GET", "/api/mixes/"+saved.Key, "", "")
	full = mixFull{}
	json.Unmarshal([]byte(body), &full)
	if status != 200 || full.Mine || full.Title != "Friday" {
		t.Fatalf("opening a public mix: %d %s", status, body)
	}

	// What it says about itself: its owner's to write, tidied and kept short, and kept through other changes.
	status, body = call(t, server, "PUT", "/api/me/mixes/"+saved.Key, "one", `{"about": " Recorded\nin one go. `+strings.Repeat("z", 600)+`"}`)
	json.Unmarshal([]byte(body), &saved)
	if status != 200 || !strings.HasPrefix(saved.About, "Recorded in one go. z") || len([]rune(saved.About)) != maxAboutLength || saved.Title != "Friday" {
		t.Fatalf("a mix's description: %d %s", status, body)
	}
	if status, _ := call(t, server, "PUT", "/api/me/mixes/"+saved.Key, "two", `{"about": "Mine now"}`); status != 404 {
		t.Fatalf("describing someone else's mix: %d", status)
	}
	call(t, server, "PUT", "/api/me/mixes/"+saved.Key, "one", `{"about": "Recorded in one go."}`)
	call(t, server, "PUT", "/api/me/mixes/"+saved.Key, "one", `{"title": "Friday"}`)
	if _, body := call(t, server, "GET", "/api/mixes/"+saved.Key, "", ""); !strings.Contains(body, `"about":"Recorded in one go."`) {
		t.Fatalf("a mix with its description: %s", body)
	}

	// A mix by someone whose profile is private does not say whose it is.
	status, body = call(t, server, "POST", "/api/me/mixes", "two", `{"mix": `+aMix+`}`)
	var other mixSummary
	json.Unmarshal([]byte(body), &other)
	if status != 201 || other.By != nil || other.Title != "Mix" {
		t.Fatalf("saving as two: %d %s", status, body)
	}

	// Each sees their own in their list.
	status, body = call(t, server, "GET", "/api/me/mixes", "one", "")
	var list []mixSummary
	json.Unmarshal([]byte(body), &list)
	if status != 200 || len(list) != 1 || list[0].Key != saved.Key {
		t.Fatalf("my mixes: %d %s", status, body)
	}
	if status, _ := call(t, server, "GET", "/api/me/mixes", "", ""); status != 403 {
		t.Fatalf("the list without a login: %d", status)
	}

	// A user's public mixes are listed for whoever may see their profile; a private one is not among them.
	call(t, server, "POST", "/api/me/mixes", "one", `{"title": "Kept back", "mix": `+aMix+`}`)
	status, body = call(t, server, "GET", "/api/users/one/mixes", "", "")
	list = nil
	json.Unmarshal([]byte(body), &list)
	if status != 200 || len(list) != 1 || list[0].Key != saved.Key || list[0].Mine {
		t.Fatalf("the public mixes of one: %d %s", status, body)
	}
	if status, _ := call(t, server, "GET", "/api/users/two/mixes", "one", ""); status != 404 {
		t.Fatalf("the mixes of someone whose profile is private: %d", status)
	}
	if status, _ := call(t, server, "GET", "/api/users/two/mixes", "two", ""); status != 200 {
		t.Fatalf("my own, with a private profile: %d", status)
	}

	// Its picture: its owner's to choose. A pattern is shown at once; a drawing of a track it cannot be.
	cover := "/api/me/mixes/" + saved.Key + "/cover"
	if status, _ := call(t, server, "PUT", cover, "two", `{"cover": {"kind": "art", "style": "haze", "seed": 7}}`); status != 404 {
		t.Fatalf("the picture of someone else's: %d", status)
	}
	if status, _ := call(t, server, "PUT", cover, "one", `{"cover": {"kind": "data", "seed": 1, "sections": [{"bars": 4, "levels": "01"}]}}`); status != 400 {
		t.Fatalf("a track's drawing as a mix's picture: %d", status)
	}
	if status, body := call(t, server, "PUT", cover, "one", `{"cover": {"kind": "art", "style": "haze", "seed": 7}}`); status != 200 || !strings.Contains(body, `"haze"`) {
		t.Fatalf("a pattern as its picture: %d %s", status, body)
	}
	if _, body := call(t, server, "GET", "/api/mixes/"+saved.Key, "", ""); !strings.Contains(body, `"haze"`) {
		t.Fatalf("the pattern, for anyone: %s", body)
	}

	// An image of the owner's own waits for a moderator: until then only they see it.
	jpeg := []byte{0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0, 3, 0, 2, 0x01, 0x01, 0x11, 0x00, 0xFF, 0xD9}
	image := `{"cover": {"kind": "image", "image": "data:image/jpeg;base64,` + base64.StdEncoding.EncodeToString(jpeg) + `"}}`
	status, body = call(t, server, "PUT", cover, "one", image)
	var shown struct {
		Cover        *struct{ Kind, URL string }
		CoverPending bool
		CoverRefused bool
	}
	json.Unmarshal([]byte(body), &shown)
	if status != 200 || shown.Cover == nil || shown.Cover.Kind != "image" || !shown.CoverPending {
		t.Fatalf("an image as its picture: %d %s", status, body)
	}
	url := shown.Cover.URL
	if _, body := call(t, server, "GET", "/api/mixes/"+saved.Key, "", ""); strings.Contains(body, url) || strings.Contains(body, "coverPending") {
		t.Fatalf("an image that waits, for another: %s", body)
	}
	if _, body := call(t, server, "GET", "/api/moderation/images", "one", ""); !strings.Contains(body, url) || !strings.Contains(body, `"what":"mix"`) || !strings.Contains(body, `/mixes/`+saved.Key) {
		t.Fatalf("the queue: %s", body)
	}
	decide := func(accept string) string {
		return `{"what": "mix", "id": "` + saved.Key + `", "url": "` + url + `", "accept": ` + accept + `}`
	}
	if status, _ := call(t, server, "PUT", "/api/moderation/images", "two", decide("true")); status != 403 {
		t.Fatalf("deciding without the role: %d", status)
	}
	if status, _ := call(t, server, "PUT", "/api/moderation/images", "one", decide("true")); status != 204 {
		t.Fatalf("accepting: %d", status)
	}
	if _, body := call(t, server, "GET", "/api/mixes/"+saved.Key, "", ""); !strings.Contains(body, url) {
		t.Fatalf("an accepted image, for another: %s", body)
	}

	// Sent again and refused, it is taken away and its owner is told.
	call(t, server, "PUT", cover, "one", `{"cover": null}`)
	if status, _ := call(t, server, "GET", url, "", ""); status != 404 {
		t.Fatalf("the file of a picture that was replaced: %d", status)
	}
	call(t, server, "PUT", cover, "one", image)
	if status, _ := call(t, server, "PUT", "/api/moderation/images", "one", decide("false")); status != 204 {
		t.Fatalf("refusing: %d", status)
	}
	_, body = call(t, server, "GET", "/api/mixes/"+saved.Key, "one", "")
	shown.Cover, shown.CoverRefused = nil, false
	json.Unmarshal([]byte(body), &shown)
	if shown.Cover != nil || !shown.CoverRefused {
		t.Fatalf("after a refusal: %s", body)
	}
	if status, _ := call(t, server, "GET", url, "", ""); status != 404 {
		t.Fatalf("the file of an image that was refused: %d", status)
	}

	// Removed with a picture, the picture's file goes too.
	call(t, server, "PUT", cover, "one", image)
	if status, _ := call(t, server, "GET", url, "", ""); status != 200 {
		t.Fatalf("the image's file: %d", status)
	}

	// Removed, it is gone.
	if status, _ := call(t, server, "DELETE", "/api/me/mixes/"+saved.Key, "one", ""); status != 204 {
		t.Fatalf("removing: %d", status)
	}
	if status, _ := call(t, server, "GET", "/api/mixes/"+saved.Key, "one", ""); status != 404 {
		t.Fatalf("opening what was removed: %d", status)
	}
	if status, _ := call(t, server, "GET", url, "", ""); status != 404 {
		t.Fatalf("the picture of what was removed: %d", status)
	}
}
