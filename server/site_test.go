package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"time"

	"encoding/base64"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"strings"
	"testing"
)

// What was moved here from the earlier server, gone through as a visitor and two users would.

func object(t *testing.T, body string) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal([]byte(body), &out); err != nil {
		t.Fatalf("not an object: %q", body)
	}
	return out
}

func TestPasswords(t *testing.T) {
	// A hash as the earlier server made them (Python's passlib), for the password "password".
	const earlier = "$pbkdf2-sha256$29000$DgGgdK5VCmFsLSVkrJUSAg$71T1.KHV54.Y2azhWbAfTo3ypjiX7rJiPC2m7t.dD3w"
	if !checkPassword("password", earlier) || checkPassword("Password", earlier) {
		t.Fatal("a hash of the earlier server's is not checked as it was")
	}
	made, _ := hashPassword("s3cret words")
	if !checkPassword("s3cret words", made) || checkPassword("s3cret word", made) || checkPassword("x", "nonsense") {
		t.Fatal("a new hash is not checked rightly")
	}
}

func TestNames(t *testing.T) {
	for title, want := range map[string]string{"Mirrorball (Slow Burn)!": "mirrorball-slow-burn", "  Café  del_mar ": "cafe-del-mar", "!!!": "remix", "about": "about-2"} {
		if got := remixSlug(title, nil); got != want {
			t.Errorf("the name for %q: %q, not %q", title, got, want)
		}
	}
	if got := remixSlug("One", map[string]bool{"one": true, "one-2": true}); got != "one-3" {
		t.Errorf("a name that is taken: %q", got)
	}
}

func TestSite(t *testing.T) {
	server := testServer(t)
	get := func(path, login string) (int, string) { return call(t, server, "GET", path, login, "") }

	// Pages: the player's page where there is something, and not where there is nothing.
	for path, want := range map[string]int{"/": 200, "/landslip": 200, "/landslip/project": 200, "/one": 200, "/one/followers": 200,
		"/nobody": 404, "/nobody/thing": 404, "/api/nothing": 404, "/static/": 404, "/static/theme/": 404, "/remix/abc": 200} {
		if status, _ := get(path, ""); status != want {
			t.Errorf("%s: %d, not %d", path, status, want)
		}
	}
	if status, body := get("/static/../main.go", ""); status == 200 && strings.Contains(body, "package main") {
		t.Fatal("a file outside the static folder was served")
	}

	// A picture that the earlier server kept as a file is now in the database, and the file is gone.
	if status, _ := get("/covers/earlier.jpg", ""); status != 200 {
		t.Errorf("a picture that was a file: %d", status)
	}

	// So is a piece. It is served under its own address and under a remix's (below).
	if status, body := get("/pieces/landslip/v1/bundle.json", ""); status != 200 || body != `{"bpm": 139}` {
		t.Errorf("a piece's notes: %d %q", status, body)
	}
	if status, body := get("/pieces/landslip/v1/synthdefs/kick.scsyndef", ""); status != 200 || body != "SCgf" {
		t.Errorf("a piece's synth: %d %q", status, body)
	}
	if status, _ := get("/pieces/landslip/v1/", ""); status != 404 {
		t.Errorf("a piece's folder: %d", status)
	}

	// Logging in: the same answer for a wrong password as for nobody; then the token is good, until logged out.
	if status, _ := call(t, server, "POST", "/login", "", `{"username": "one@example.invalid", "password": "wrong"}`); status != 401 {
		t.Fatalf("a wrong password: %d", status)
	}
	if status, _ := call(t, server, "POST", "/login", "", `{"username": "nobody@example.invalid", "password": "wrong"}`); status != 401 {
		t.Fatalf("nobody: %d", status)
	}
	status, token := call(t, server, "POST", "/login", "", `{"username": "one@example.invalid", "password": "correct horse"}`)
	if status != 200 || len(token) < 40 {
		t.Fatalf("logging in: %d %q", status, token)
	}
	status, body := get("/api/me", token)
	me := object(t, body)
	if status != 200 || me["handle"] != "one" || me["username"] != "one@example.invalid" || me["name"] != "Number One" {
		t.Fatalf("me: %d %s", status, body)
	}
	if status, _ := call(t, server, "POST", "/logout", token, ""); status != 200 {
		t.Fatalf("logging out: %d", status)
	}
	if status, _ := get("/api/me", token); status != 403 {
		t.Fatalf("me, after logging out: %d", status)
	}
	// Too many wrong passwords for one address, and it must wait.
	for i := 0; i < loginTries; i++ {
		call(t, server, "POST", "/login", "", `{"username": "two@example.invalid", "password": "wrong"}`)
	}
	if status, _ := call(t, server, "POST", "/login", "", `{"username": "two@example.invalid", "password": "correct horse"}`); status != 429 {
		t.Fatalf("after many wrong passwords: %d", status)
	}

	// The track, as a visitor and as a publisher see it.
	status, body = get("/api/tracks/landslip", "")
	track := object(t, body)
	if status != 200 || track["piece"] != "/pieces/landslip/v1/" || track["licence"].(map[string]any)["canRemix"] != false {
		t.Fatalf("the track: %d %s", status, body)
	}
	_, body = get("/api/tracks/landslip", "one")
	if licence := object(t, body)["licence"].(map[string]any); licence["canRemix"] != true || licence["canSet"] != true {
		t.Fatalf("the track for a publisher: %s", body)
	}

	// A profile: private to others; a handle cannot be a track's name or a name the player uses.
	if status, _ := get("/api/users/two", ""); status != 404 {
		t.Fatalf("a private profile: %d", status)
	}
	if status, _ := get("/api/users/two", "two"); status != 200 {
		t.Fatalf("my own private profile: %d", status)
	}
	for handle, want := range map[string]int{`"landslip"`: 409, `"rooms"`: 409, `"one"`: 409, `"X"`: 400, `"second"`: 200} {
		if status, _ := call(t, server, "PUT", "/api/me/profile", "two", `{"handle": `+handle+`}`); status != want {
			t.Errorf("the handle %s: %d, not %d", handle, status, want)
		}
	}
	if status, body := call(t, server, "PUT", "/api/me/profile", "two", `{"name": "  Second   Person ", "birthYear": 1985, "decadePublic": true, "link": "javascript:alert(1)"}`); status != 400 || !strings.Contains(body, "link") {
		t.Fatalf("a link that is not of the web: %d %s", status, body)
	}
	call(t, server, "PUT", "/api/me/profile", "two", `{"name": "  Second   Person ", "birthYear": 1985, "decadePublic": true, "public": true, "fullname": "Private Name"}`)
	_, body = get("/api/users/second", "")
	if profile := object(t, body); profile["name"] != "Second Person" || profile["decade"] != float64(1980) || strings.Contains(body, "Private Name") || strings.Contains(body, "1985") {
		t.Fatalf("the profile: %s", body)
	}

	// Following.
	if status, _ := call(t, server, "PUT", "/api/me/follows/one", "one", ""); status != 400 {
		t.Fatalf("following oneself: %d", status)
	}
	call(t, server, "PUT", "/api/me/follows/one", "two", "")
	call(t, server, "PUT", "/api/me/follows/one", "two", "")
	_, body = get("/api/users/one/followers", "")
	if list := object(t, body); list["total"] != float64(1) || !strings.Contains(body, "Second Person") {
		t.Fatalf("followers: %s", body)
	}

	// A remix: only a publisher may make one of a track with no licence chosen; it is private until made public.
	if status, _ := call(t, server, "POST", "/api/me/remixes", "two", `{"source": {"track": "landslip"}, "title": "Mine"}`); status != 403 {
		t.Fatalf("a remix of a track that does not allow it: %d", status)
	}
	status, body = call(t, server, "POST", "/api/me/remixes", "one", `{"source": {"track": "landslip"}, "title": "Slow Burn!", "settings": {"rate": 0.9, "open": ["kick"]}}`)
	made := object(t, body)
	if status != 201 || made["slug"] != "one/slow-burn" {
		t.Fatalf("making a remix: %d %s", status, body)
	}
	key := made["key"].(string)
	if status, _ := get("/api/remixes/"+key, "two"); status != 404 {
		t.Fatalf("a private remix, for another: %d", status)
	}
	if status, _ := call(t, server, "PUT", "/api/me/remixes/"+key, "two", `{"public": true}`); status != 404 {
		t.Fatalf("changing another's remix: %d", status)
	}
	if status, _ := call(t, server, "PUT", "/api/me/remixes/"+key, "one", `{"slug": "followers"}`); status != 409 {
		t.Fatalf("a name the player uses: %d", status)
	}
	status, body = call(t, server, "PUT", "/api/me/remixes/"+key, "one", `{"public": true, "licence": "by-sa", "slug": "burn"}`)
	if status != 200 || object(t, body)["slug"] != "one/burn" {
		t.Fatalf("changing a remix: %d %s", status, body)
	}
	_, body = get("/api/users/one/remixes/burn", "two")
	remix := object(t, body)
	if remix["piece"] != "/remixes/"+key+"/piece/" || remix["remix"].(map[string]any)["mine"] != false ||
		remix["remix"].(map[string]any)["by"].(map[string]any)["name"] != "Number One" || remix["licence"].(map[string]any)["canRemix"] != true {
		t.Fatalf("the remix, for another: %s", body)
	}
	if status, body := get("/remixes/"+key+"/piece/synthdefs/kick.scsyndef", ""); status != 200 || body != "SCgf" {
		t.Fatalf("the remix's piece: %d %q", status, body)
	}
	if status, _ := get("/remixes/"+key+"/piece/../../mirrorball/v1/bundle.json", ""); status == 200 {
		t.Fatal("another piece was served under a remix's address")
	}
	_, body = get("/api/tracks/landslip/remixes", "")
	if list := object(t, body); list["total"] != float64(1) {
		t.Fatalf("the track's remixes: %s", body)
	}
	_, body = get("/api/me/feed", "two")
	if list := object(t, body); list["total"] != float64(1) {
		t.Fatalf("new from those I follow: %s", body)
	}
	// A remix of it is share-alike, whatever is asked.
	if status, _ := call(t, server, "POST", "/api/me/remixes", "two", `{"source": {"remix": "`+key+`"}, "title": "Again", "licence": "arr"}`); status != 400 {
		t.Fatalf("a licence that the source does not allow: %d", status)
	}
	// Its feed.
	if status, body := get("/one/feed.xml", ""); status != 200 || !strings.Contains(body, "<title>Slow Burn!</title>") || !strings.Contains(body, "CC BY-SA 4.0") {
		t.Fatalf("the feed: %d %s", status, body)
	}
	// Published as the site's track, without which sounds were open.
	if status, _ := call(t, server, "POST", "/api/remixes/"+key+"/publish", "two", ""); status != 403 {
		t.Fatalf("publishing, without the role: %d", status)
	}
	call(t, server, "POST", "/api/remixes/"+key+"/publish", "one", "")
	_, body = get("/api/tracks/landslip", "")
	if settings := object(t, body)["settings"].(map[string]any); settings["rate"] != 0.9 || settings["open"] != nil {
		t.Fatalf("the track after publishing: %s", body)
	}

	// What a user has changed about a track.
	call(t, server, "PUT", "/api/me/tracks/landslip", "two", `{"rate": 1.1}`)
	if _, body := get("/api/me/tracks/landslip", "two"); object(t, body)["rate"] != 1.1 {
		t.Fatalf("my settings: %s", body)
	}
	call(t, server, "PUT", "/api/me/tracks/landslip", "two", `{}`)
	if _, body := get("/api/me/tracks/landslip", "two"); body != "{}\n" {
		t.Fatalf("my settings, cleared: %q", body)
	}

	// The crate.
	_, body = call(t, server, "PUT", "/api/me/crate", "two", `[{"track": "landslip"}, {"remix": "`+key+`"}, {"track": "landslip"}, {"track": "gone"}]`)
	var crate []map[string]any
	json.Unmarshal([]byte(body), &crate)
	if len(crate) != 2 || crate[0]["slug"] != "landslip" || crate[1]["slug"] != "one/burn" {
		t.Fatalf("the crate: %s", body)
	}

	// A picture: a pattern is kept; an image is small, and waits for a moderator.
	if status, _ := call(t, server, "PUT", "/api/me/avatar", "two", `{"cover": {"kind": "art", "style": "nonsense", "seed": 1}}`); status != 400 {
		t.Fatalf("a style that there is not: %d", status)
	}
	if status, _ := call(t, server, "PUT", "/api/me/avatar", "two", `{"cover": {"kind": "data", "seed": 1, "sections": [{"bars": 4, "levels": "01"}]}}`); status != 400 {
		t.Fatalf("a track's drawing as a person's picture: %d", status)
	}
	// The smallest of JPEGs by its header: 2 by 3, and one that says it is 4000 wide.
	jpeg := func(width, height int) string {
		data := []byte{0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 0x08, byte(height >> 8), byte(height), byte(width >> 8), byte(width), 0x01, 0x01, 0x11, 0x00, 0xFF, 0xD9}
		return `{"cover": {"kind": "image", "image": "data:image/jpeg;base64,` + base64.StdEncoding.EncodeToString(data) + `"}}`
	}
	if status, _ := call(t, server, "PUT", "/api/me/avatar", "two", jpeg(4000, 3)); status != 400 {
		t.Fatalf("an image that is too wide: %d", status)
	}
	status, body = call(t, server, "PUT", "/api/me/avatar", "two", jpeg(2, 3))
	avatar := object(t, body)
	if status != 200 || avatar["avatarPending"] != true {
		t.Fatalf("an image as my picture: %d %s", status, body)
	}
	url := avatar["avatar"].(map[string]any)["url"].(string)
	if status, _ := get(url, ""); status != 200 {
		t.Fatalf("the image's file: %d", status)
	}
	if _, body := get("/api/users/second", "one"); object(t, body)["avatar"] != nil {
		t.Fatalf("an image that waits, for another: %s", body)
	}
	if status, _ := get("/api/moderation/images", "two"); status != 403 {
		t.Fatalf("the queue, without the role: %d", status)
	}
	_, body = get("/api/moderation/images", "one")
	if queue := object(t, body); queue["total"] != float64(1) || !strings.Contains(body, url) {
		t.Fatalf("the queue: %s", body)
	}
	if status, _ := call(t, server, "PUT", "/api/moderation/images", "one", `{"what": "user", "id": "2", "url": "/covers/other.jpg", "accept": true}`); status != 409 {
		t.Fatalf("accepting an image that is not the one waiting: %d", status)
	}
	if status, _ := call(t, server, "PUT", "/api/moderation/images", "one", `{"what": "user", "id": "2", "url": "`+url+`", "accept": false}`); status != 204 {
		t.Fatalf("refusing: %d", status)
	}
	if status, _ := get(url, ""); status != 404 {
		t.Fatalf("the file of an image that was refused: %d", status)
	}
	if _, body := get("/api/users/second", "two"); object(t, body)["avatarRefused"] != true {
		t.Fatalf("after a refusal: %s", body)
	}

	// Removing the remix.
	if status, _ := call(t, server, "DELETE", "/api/me/remixes/"+key, "one", ""); status != 204 {
		t.Fatalf("removing a remix: %d", status)
	}
}

// A site whose name and theme are in the database, with no folder.
func TestSiteFromDatabase(t *testing.T) {
	database := os.Getenv("TEST_DATABASE_URL")
	if database == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	ctx := context.Background()
	handler, closeAll, err := newServer(ctx, config{database: database, playerDir: "..", version: "test"})
	if err != nil {
		t.Fatal(err)
	}
	defer closeAll()
	server := httptest.NewServer(handler)
	defer server.Close()
	db, _ := pgxpool.New(ctx, database)
	defer db.Close()
	db.Exec(ctx, `delete from themes`)
	db.Exec(ctx, `update site_settings set name = '', intro = '', head_html = '', body_html = '', theme = null`)

	// With nothing set, it is the player by itself.
	if status, body := call(t, server, "GET", "/", "", ""); status != 200 || !strings.Contains(body, "<title>Playnode</title>") || strings.Contains(body, `" data-site-theme>`) {
		t.Fatalf("the page of a site with nothing of its own: %d %s", status, body)
	}

	// Settings that were written to a file are brought in; a theme that is not here is left out.
	folder := t.TempDir()
	os.WriteFile(folder+"/site.json", []byte(`{"name": "Testsite <1>", "intro": "A line.", "headHtml": "<meta name=\"x\" content=\"head-here\">", "theme": "abcdefghjkmn"}`), 0o644)
	if err := commandSiteImport(ctx, config{}, db, []string{folder + "/site.json"}); err != nil {
		t.Fatalf("bringing in the site's settings: %v", err)
	}
	time.Sleep(siteGoodFor + 200*time.Millisecond) // What was read before is believed for this long.

	// A theme that there is not is the default one.
	status, body := call(t, server, "GET", "/", "", "")
	if status != 200 || !strings.Contains(body, "<title>Testsite &lt;1&gt;</title>") || strings.Contains(body, `" data-site-theme>`) || !strings.Contains(body, `\u003c1`) || !strings.Contains(body, `<meta name="x" content="head-here">`) {
		t.Fatalf("the page: %d %s", status, body)
	}
	for path, want := range map[string]int{"/theme/theme.css": 404, "/theme/": 404, "/theme/../site.json": 404, "/themes/abcdefghjkmn/theme.css": 404, "/design/secret.png": 404} {
		if status, _ := call(t, server, "GET", path, "", ""); status != want {
			t.Errorf("%s: %d, not %d", path, status, want)
		}
	}

	// The site's admin changes what it says of itself, and which theme it wears. Nobody else can.
	db.Exec(ctx, `truncate mixes, rooms, remixes, follows, users_tracks, users_presets, sessions, users restart identity cascade`)
	db.Exec(ctx, `insert into users (username, password, roles, date_created) values ('a@example.invalid', 'x', 'admin', 1), ('b@example.invalid', 'x', 'moderator', 1)`)
	db.Exec(ctx, `insert into sessions (token_hash, user_id, created, last_used) values ($1, 1, $3, $3), ($2, 2, $3, $3)`, tokenHash("admin"), tokenHash("other"), now())
	for _, login := range []string{"", "other"} {
		if status, _ := call(t, server, "GET", "/api/admin/site", login, ""); status != 403 {
			t.Fatalf("the site's settings, as %q: %d", login, status)
		}
		if status, _ := call(t, server, "PUT", "/api/admin/site", login, `{"name": "Taken over"}`); status != 403 {
			t.Fatalf("changing the site's settings, as %q: %d", login, status)
		}
	}
	if status, body := call(t, server, "GET", "/api/admin/site", "admin", ""); status != 200 || object(t, body)["name"] != "Testsite <1>" || object(t, body)["theme"] != "default" {
		t.Fatalf("the site's settings: %d %s", status, body)
	}
	for _, bad := range []string{`{"name": "  "}`, `{"theme": "other"}`, `{"theme": "abcdefghjkmn"}`, `{"intro": 5}`} {
		if status, _ := call(t, server, "PUT", "/api/admin/site", "admin", bad); status != 400 {
			t.Fatalf("changing the site's settings to %s: %d", bad, status)
		}
	}
	if status, body := call(t, server, "PUT", "/api/admin/site", "admin", `{"name": " New  name "}`); status != 200 || object(t, body)["name"] != "New name" {
		t.Fatalf("changing the site's settings: %d %s", status, body)
	}
	// At once, for the server that was told; and what was not changed is kept.
	if _, body := call(t, server, "GET", "/", "", ""); !strings.Contains(body, "<title>New name</title>") || !strings.Contains(body, "A line.") {
		t.Fatalf("the page after the change: %s", body)
	}

	// Themes are the admin's too.
	for _, login := range []string{"", "other"} {
		for _, request := range [][2]string{{"GET", "/api/admin/themes"}, {"POST", "/api/admin/themes"}} {
			if status, _ := call(t, server, request[0], request[1], login, `{"name": "Mine"}`); status != 403 {
				t.Fatalf("%s %s as %q: %d", request[0], request[1], login, status)
			}
		}
	}
	status, body = call(t, server, "GET", "/api/admin/themes", "admin", "")
	if list := object(t, body); status != 200 || len(list["themes"].([]any)) != 0 || list["inUse"] != "default" {
		t.Fatalf("the themes, before there are any: %d %s", status, body)
	}
	if status, _ := call(t, server, "POST", "/api/admin/themes", "admin", `{"name": " "}`); status != 400 {
		t.Fatalf("a theme with no name: %d", status)
	}
	status, body = call(t, server, "POST", "/api/admin/themes", "admin", `{"name": "First  look"}`)
	made := object(t, body)
	key, _ := made["key"].(string)
	if status != 200 || !themeKeyShape.MatchString(key) || made["name"] != "First look" || made["inUse"] != false {
		t.Fatalf("a new theme: %d %s", status, body)
	}
	at := "/api/admin/themes/" + key

	// Its files: only kinds a theme has, under plain names, and no larger than allowed.
	for name, want := range map[string]int{"logo.png": 200, "fonts/a.woff2": 200, "LICENSE": 200, "run.js": 400, "theme.css": 400, "page.html": 400, ".hidden.png": 400} {
		if status, _ := call(t, server, "PUT", at+"/files/"+name, "admin", "data of "+name); status != want {
			t.Errorf("putting %s: %d, not %d", name, status, want)
		}
	}
	if status, _ := call(t, server, "PUT", at+"/files/big.png", "admin", strings.Repeat("x", themeFileMax+1)); status != 413 {
		t.Errorf("a file that is too large: %d", status)
	}
	if status, _ := call(t, server, "PUT", at+"/files/other.png", "other", "x"); status != 403 {
		t.Errorf("a file from someone else: %d", status)
	}

	// Its settings: put in order, and refused where they are not as they should be.
	for _, bad := range []string{
		`{"settings": {"colors": {"text": "red"}}}`,
		`{"settings": {"colors": {"text": "#fff; } body { display: none"}}}`,
		`{"settings": {"fonts": {"body": "x; } * { color: red"}}}`,
		`{"settings": {"faces": [{"family": "A", "file": "logo.png"}]}}`,
		`{"settings": {"faces": [{"family": "A\"; }", "file": "fonts/a.woff2"}]}}`,
		`{"settings": {"backdrop": {"kind": "image", "file": "../x.png"}}}`,
		`{"settings": {"logo": {"kind": "image", "file": "logo.png", "width": 5000, "height": 40}}}`,
		`{"settings": {"corners": 99}}`,
		`{"settings": {"css": "</STYLE><script>"}}`,
		`{"settings": "dark"}`,
		`{"name": ""}`,
	} {
		if status, _ := call(t, server, "PUT", at, "admin", bad); status != 400 {
			t.Errorf("changing a theme to %s: %d", bad, status)
		}
	}
	change := `{"name": "Second look", "settings": {"scheme": "light", "colors": {"text": "#123456", "panel": "rgba(1, 2, 3, 0.5)"},
		"fonts": {"body": "\"A Font\", sans-serif"}, "faces": [{"family": "A Font", "weight": 400, "file": "fonts/a.woff2"}],
		"backdrop": {"kind": "image", "file": "logo.png", "fit": "cover"},
		"logo": {"kind": "image", "file": "logo.png", "width": 99, "height": 41}, "corners": 0,
		"css": ".x { background: url(\"/theme/logo.png\") }"}}`
	// As it would look, without being kept.
	if status, body := call(t, server, "POST", at+"/css", "admin", change); status != 200 || !strings.Contains(body, "--text: #123456;") {
		t.Fatalf("a theme as it would be: %d %s", status, body)
	}
	if _, body := call(t, server, "GET", "/themes/"+key+"/theme.css", "", ""); strings.Contains(body, "#123456") {
		t.Fatalf("asking how a theme would look changed it: %s", body)
	}
	status, body = call(t, server, "PUT", at, "admin", change)
	if status != 200 || object(t, body)["name"] != "Second look" || len(object(t, body)["files"].([]any)) != 3 {
		t.Fatalf("changing a theme: %d %s", status, body)
	}
	_, css := call(t, server, "GET", "/themes/"+key+"/theme.css", "", "")
	for _, want := range []string{
		"color-scheme: light;", "--text: #123456;", "--panel: rgba(1, 2, 3, 0.5);", "--link: #b8650a;", `--font: "A Font", sans-serif;`,
		`src: url("/themes/` + key + `/fonts/a.woff2") format("woff2");`, `--background: url("/themes/` + key + `/logo.png") center / cover no-repeat;`,
		"--radius: 0px;", "width: 99px;", `.x { background: url("/themes/` + key + `/logo.png") }`,
	} {
		if !strings.Contains(css, want) {
			t.Errorf("the stylesheet has no %q:\n%s", want, css)
		}
	}

	// The site wears it: its stylesheet is on every page, by what it holds, and its files are at /theme too.
	if status, body := call(t, server, "PUT", "/api/admin/site", "admin", `{"theme": "`+key+`"}`); status != 200 || object(t, body)["theme"] != key || object(t, body)["themeName"] != "Second look" {
		t.Fatalf("wearing a theme: %d %s", status, body)
	}
	_, body = call(t, server, "GET", "/", "", "")
	link := regexp.MustCompile(`href="(/themes/` + key + `/theme\.css\?v=[0-9a-f]+)" data-site-theme`).FindStringSubmatch(body)
	if link == nil {
		t.Fatalf("the page with the theme: %s", body)
	}
	request, _ := http.NewRequest("GET", server.URL+link[1], nil)
	first, _ := http.DefaultClient.Do(request)
	first.Body.Close()
	request.Header.Set("If-None-Match", first.Header.Get("ETag"))
	again, _ := http.DefaultClient.Do(request)
	again.Body.Close()
	if again.StatusCode != 304 || first.Header.Get("Content-Type") != "text/css; charset=utf-8" || !strings.Contains(first.Header.Get("Cache-Control"), "immutable") {
		t.Fatalf("the stylesheet: %d, %s, %s", again.StatusCode, first.Header.Get("Content-Type"), first.Header.Get("Cache-Control"))
	}
	for path, want := range map[string]string{"/theme/logo.png": "data of logo.png", "/themes/" + key + "/fonts/a.woff2": "data of fonts/a.woff2", "/theme/LICENSE": "data of LICENSE"} {
		if status, body := call(t, server, "GET", path, "", ""); status != 200 || body != want {
			t.Errorf("%s: %d %q", path, status, body)
		}
	}
	if status, _ := call(t, server, "DELETE", at, "admin", ""); status != 409 {
		t.Fatalf("removing the theme that is worn: %d", status)
	}

	// A copy has the settings and the files, and is the other's no longer.
	// A user may wear a theme of their own choosing, from those the admin offers.
	own := func(login string) (string, string) {
		_, body := call(t, server, "GET", "/api/me", login, "")
		me := object(t, body)
		theme, _ := me["theme"].(string)
		css, _ := me["themeCss"].(string)
		return theme, css
	}
	if _, body := call(t, server, "GET", "/api/themes", "", ""); len(object(t, body)["themes"].([]any)) != 0 {
		t.Fatalf("the themes on offer, before any is: %s", body)
	}
	if status, _ := call(t, server, "PUT", "/api/me/profile", "other", `{"theme": "`+key+`"}`); status != 400 {
		t.Fatalf("choosing a theme that is not offered: %d", status)
	}
	if status, _ := call(t, server, "PUT", at, "other", `{"offered": true}`); status != 403 {
		t.Fatalf("offering a theme, not as an admin: %d", status)
	}
	if status, _ := call(t, server, "PUT", at, "admin", `{"offered": "yes"}`); status != 400 {
		t.Fatalf("offering a theme with a word: %d", status)
	}
	if status, body := call(t, server, "PUT", at, "admin", `{"offered": true}`); status != 200 || object(t, body)["offered"] != true || object(t, body)["name"] != "Second look" {
		t.Fatalf("offering a theme: %d %s", status, body)
	}
	_, body = call(t, server, "GET", "/api/themes", "", "")
	offer := object(t, body)
	if list := offer["themes"].([]any); len(list) != 1 || list[0].(map[string]any)["key"] != key || !strings.HasPrefix(list[0].(map[string]any)["css"].(string), "/themes/"+key+"/theme.css?v=") {
		t.Fatalf("the themes on offer: %s", body)
	}
	if offer["site"].(map[string]any)["name"] != "Second look" {
		t.Fatalf("what the site wears, among the themes on offer: %s", body)
	}
	if theme, css := own("other"); theme != "" || css != "" {
		t.Fatalf("a user who has chosen no theme: %q %q", theme, css)
	}
	for _, wrong := range []string{`{"theme": 3}`, `{"theme": "abcdefghjkmn"}`} {
		if status, _ := call(t, server, "PUT", "/api/me/profile", "other", wrong); status != 400 {
			t.Fatalf("choosing %s: %d", wrong, status)
		}
	}
	if status, _ := call(t, server, "PUT", "/api/me/profile", "other", `{"theme": "`+key+`"}`); status != 200 {
		t.Fatalf("choosing a theme: %d", status)
	}
	if theme, css := own("other"); theme != key || !strings.HasPrefix(css, "/themes/"+key+"/theme.css?v=") {
		t.Fatalf("a user's own theme: %q %q", theme, css)
	}
	if theme, _ := own("admin"); theme != "" {
		t.Fatalf("someone else's theme after one user chose: %q", theme)
	}
	// What else is saved leaves the choice alone; a theme no longer offered is not worn, and is again if offered again.
	call(t, server, "PUT", "/api/me/profile", "other", `{"bio": "x"}`)
	call(t, server, "PUT", at, "admin", `{"offered": false}`)
	if theme, css := own("other"); theme != "" || css != "" {
		t.Fatalf("a user's theme that is no longer offered: %q %q", theme, css)
	}
	call(t, server, "PUT", at, "admin", `{"offered": true}`)
	if theme, _ := own("other"); theme != key {
		t.Fatalf("a user's theme that is offered again: %q", theme)
	}
	if status, _ := call(t, server, "PUT", "/api/me/profile", "other", `{"theme": null}`); status != 200 {
		t.Fatalf("going back to the site's theme: %d", status)
	}
	if theme, _ := own("other"); theme != "" {
		t.Fatalf("after going back to the site's theme: %q", theme)
	}
	// The player's default look is offered by the site's own setting.
	if status, _ := call(t, server, "PUT", "/api/me/profile", "other", `{"theme": "default"}`); status != 400 {
		t.Fatalf("choosing the default look, not offered: %d", status)
	}
	if status, body := call(t, server, "PUT", "/api/admin/site", "admin", `{"offerDefault": true}`); status != 200 || object(t, body)["offerDefault"] != true {
		t.Fatalf("offering the default look: %d %s", status, body)
	}
	if _, body := call(t, server, "GET", "/api/themes", "", ""); len(object(t, body)["themes"].([]any)) != 2 {
		t.Fatalf("the themes on offer, with the default look: %s", body)
	}
	if _, body := call(t, server, "GET", "/api/admin/themes", "admin", ""); object(t, body)["defaultOffered"] != true {
		t.Fatalf("the admin's list, with the default look offered: %s", body)
	}
	call(t, server, "PUT", "/api/me/profile", "other", `{"theme": "default"}`)
	if theme, css := own("other"); theme != "default" || css != "" {
		t.Fatalf("a user who chose the default look: %q %q", theme, css)
	}
	call(t, server, "PUT", "/api/admin/site", "admin", `{"offerDefault": false}`)
	if theme, _ := own("other"); theme != "" {
		t.Fatalf("the default look, no longer offered: %q", theme)
	}
	// Left chosen: the theme is removed below, and the choice goes with it.
	call(t, server, "PUT", "/api/me/profile", "other", `{"theme": "`+key+`"}`)

	status, body = call(t, server, "POST", "/api/admin/themes", "admin", `{"name": "Copy", "from": "`+key+`"}`)
	copied, _ := object(t, body)["key"].(string)
	if status != 200 || copied == key || len(object(t, body)["files"].([]any)) != 3 {
		t.Fatalf("a copy of a theme: %d %s", status, body)
	}
	if status, _ := call(t, server, "DELETE", at+"/files/logo.png", "admin", ""); status != 200 {
		t.Fatalf("removing a file: %d", status)
	}
	if status, _ := call(t, server, "GET", "/theme/logo.png", "", ""); status != 404 {
		t.Errorf("a file that was removed: %d", status)
	}
	if status, body := call(t, server, "GET", "/themes/"+copied+"/logo.png", "", ""); status != 200 || body != "data of logo.png" {
		t.Errorf("the copy's file: %d %q", status, body)
	}

	// Written out to a folder and brought in again, it is the same theme.
	out := t.TempDir()
	if count, err := exportTheme(ctx, db, copied, out); err != nil || count != 3 {
		t.Fatalf("writing a theme out: %d %v", count, err)
	}
	// Every theme at once: each to a folder of its name.
	all := t.TempDir()
	if count, err := exportThemes(ctx, db, all); err != nil || count < 2 {
		t.Fatalf("writing every theme out: %d %v", count, err)
	}
	if _, err := os.Stat(filepath.Join(all, "copy", "theme.json")); err != nil {
		t.Errorf("the copy's folder: %v", err)
	}
	if folderName("Some Site  Dark!") != "some-site-dark" {
		t.Errorf("a folder's name: %q", folderName("Some Site  Dark!"))
	}

	name, settings, files, notes, err := readThemeFolder(out)
	if err != nil || name != "Copy" || len(files) != 3 || len(notes) != 0 || settings.Colors["text"] != "#123456" || settings.Logo.Width != 99 {
		t.Fatalf("reading it back: %v %q %d %v", err, name, len(files), notes)
	}
	again2, err := importTheme(ctx, db, name, settings, files)
	if err != nil {
		t.Fatal(err)
	}
	_, one := call(t, server, "GET", "/themes/"+copied+"/theme.css", "", "")
	_, two := call(t, server, "GET", "/themes/"+again2+"/theme.css", "", "")
	if strings.ReplaceAll(one, copied, "") != strings.ReplaceAll(two, again2, "") {
		t.Fatalf("the theme that was brought in is not the one written out:\n%s\n%s", one, two)
	}

	// The default look again, and then the theme can go, with its files.
	call(t, server, "PUT", "/api/admin/site", "admin", `{"theme": "default"}`)
	if _, body := call(t, server, "GET", "/", "", ""); strings.Contains(body, `" data-site-theme>`) {
		t.Fatalf("the page with the default theme back: %s", body)
	}
	if status, _ := call(t, server, "DELETE", at, "admin", ""); status != 200 {
		t.Fatalf("removing a theme: %d", status)
	}
	if theme, _ := own("other"); theme != "" {
		t.Fatalf("a user's theme that was removed: %q", theme)
	}
	for _, path := range []string{"/themes/" + key + "/theme.css", "/themes/" + key + "/fonts/a.woff2"} {
		if status, _ := call(t, server, "GET", path, "", ""); status != 404 {
			t.Errorf("%s of a theme that was removed: %d", path, status)
		}
	}

	// Written to a file, the settings are what the site has.
	if err := commandSiteExport(ctx, config{}, db, []string{folder + "/out.json"}); err != nil {
		t.Fatal(err)
	}
	var written map[string]string
	data, _ := os.ReadFile(folder + "/out.json")
	if json.Unmarshal(data, &written) != nil || written["name"] != "New name" || written["intro"] != "A line." || written["theme"] != "default" || !strings.Contains(written["headHtml"], "head-here") {
		t.Fatalf("the settings as written out: %s", data)
	}
	db.Exec(ctx, `delete from themes`)
	db.Exec(ctx, `update site_settings set name = '', intro = '', head_html = '', body_html = '', theme = null`)
}

// The default theme is written down twice: as the stylesheet every page loads, and as the settings a new
// theme starts from. They say the same.
func TestDefaultTheme(t *testing.T) {
	data, err := os.ReadFile("../static/theme/theme.css")
	if err != nil {
		t.Fatal(err)
	}
	read, _ := parseThemeCSS(string(data))
	usual := defaultTheme()
	for _, name := range themeColors {
		if !strings.Contains(string(data), "--"+name+": "+usual.Colors[name]+";") {
			t.Errorf("--%s is not %s in the default theme's stylesheet", name, usual.Colors[name])
		}
	}
	if !reflect.DeepEqual(read.Colors, usual.Colors) || !reflect.DeepEqual(read.Fonts, usual.Fonts) || read.Scheme != usual.Scheme || read.Corners != usual.Corners {
		t.Errorf("the default theme, read from its stylesheet, is not the settings a theme starts from:\n%+v\n%+v", read, usual)
	}
	if wrong := usual.check(); wrong != "" {
		t.Errorf("the default theme's %s is not as it should be", wrong)
	}
	// As a theme of its own it changes nothing: the corners are the player's.
	if css := usual.css("/themes/x/"); !strings.Contains(css, "--radius: 6px;\n    --radius-panel: 8px;\n    --radius-large: 12px;") || !strings.Contains(css, "--background: var(--page);") {
		t.Errorf("the default theme as a stylesheet:\n%s", css)
	}
}

// A theme made by hand is read for what the builder has settings for, and the rest is kept as CSS.
func TestThemeFromStylesheet(t *testing.T) {
	folder := t.TempDir()
	os.MkdirAll(folder+"/fonts/ox", 0o755)
	os.WriteFile(folder+"/logo.png", []byte("logo"), 0o644)
	os.WriteFile(folder+"/back.jpg", []byte("back"), 0o644)
	os.WriteFile(folder+"/fonts/ox/ox-600.woff2", []byte("font"), 0o644)
	os.WriteFile(folder+"/fonts/ox/LICENSE", []byte("licence"), 0o644)
	os.WriteFile(folder+"/notes.exe", []byte("no"), 0o644)
	os.WriteFile(folder+"/theme.css", []byte(`/* A theme { with braces in a comment } */
@font-face {
    font-family: "Ox";
    font-style: normal;
    font-weight: 400;
    font-display: swap;
    src: url("/theme/fonts/ox/ox-600.woff2") format("woff2");
}
:root {
    --font: "Ox", sans-serif;
    --text: #CCC;
    --link: #4E4;
    --favourite: rgb(255, 208, 74);
    --background: url("/theme/back.jpg") repeat;
    --button: rgba(16, 68, 45, 1);
    --made-up: 4px;
    --rule: teal;
}
.site-logo {
    width: 99px;
    height: 41px;
    background: url("/theme/logo.png") no-repeat;
    font-size: 0;
    line-height: 0;
}
@media (max-width: 600px) {
    .site-logo { opacity: 0.5; }
}
.card { box-shadow: none; }
`), 0o644)
	_, settings, files, notes, err := readThemeFolder(folder)
	if err != nil {
		t.Fatal(err)
	}
	usual := defaultTheme()
	if len(files) != 4 || files["fonts/ox/LICENSE"] == nil || files["notes.exe"] != nil {
		t.Errorf("the files: %d", len(files))
	}
	if len(settings.Faces) != 1 || settings.Faces[0] != (themeFace{Family: "Ox", Weight: 400, Style: "normal", File: "fonts/ox/ox-600.woff2"}) {
		t.Errorf("the fonts: %+v", settings.Faces)
	}
	if settings.Fonts["body"] != `"Ox", sans-serif` || settings.Fonts["mono"] != usual.Fonts["mono"] {
		t.Errorf("the font names: %+v", settings.Fonts)
	}
	if settings.Colors["text"] != "#CCC" || settings.Colors["favourite"] != "rgb(255, 208, 74)" || settings.Colors["rule"] != usual.Colors["rule"] || settings.Colors["page"] != usual.Colors["page"] {
		t.Errorf("the colours: %+v", settings.Colors)
	}
	if settings.Backdrop != (themeBackdrop{Kind: "image", File: "back.jpg", Fit: "tile"}) {
		t.Errorf("the backdrop: %+v", settings.Backdrop)
	}
	if settings.Logo.Kind != "image" || settings.Logo.File != "logo.png" || settings.Logo.Width != 99 || settings.Logo.Height != 41 {
		t.Errorf("the logo: %+v", settings.Logo)
	}
	for _, want := range []string{"--made-up: 4px;", "--rule: teal;", "@media (max-width: 600px) {", ".site-logo { opacity: 0.5; }", ".card { box-shadow: none;"} {
		if !strings.Contains(settings.CSS, want) {
			t.Errorf("the theme's own CSS has no %q:\n%s", want, settings.CSS)
		}
	}
	if strings.Contains(settings.CSS, "font-face") || strings.Contains(settings.CSS, "--text") || strings.Contains(settings.CSS, "comment") {
		t.Errorf("the theme's own CSS repeats what became settings:\n%s", settings.CSS)
	}
	if len(notes) != 2 {
		t.Errorf("the notes: %q", notes)
	}
}

// The icon before the site's name: the player's own in the default theme, a theme's own picture, or none;
// a theme from before there were icons has none, and a picture as the logo takes the icon's place too.
func TestLogoIcon(t *testing.T) {
	hidden := ".site-logo::before {\n    display: none;\n}"
	css := func(change func(*themeSettings)) string {
		settings := defaultTheme()
		change(&settings)
		if wrong := settings.check(); wrong != "" {
			t.Fatalf("the settings: %s", wrong)
		}
		return settings.css("/themes/x/")
	}
	if got := css(func(s *themeSettings) {}); strings.Contains(got, "::before") {
		t.Errorf("the default theme says something of the icon:\n%s", got)
	}
	if got := css(func(s *themeSettings) { s.Logo.Icon = "" }); !strings.Contains(got, hidden) {
		t.Errorf("a theme that says nothing of an icon has one:\n%s", got)
	}
	if got := css(func(s *themeSettings) { s.Logo.Icon = "none" }); !strings.Contains(got, hidden) {
		t.Errorf("a theme with no icon has one:\n%s", got)
	}
	if got := css(func(s *themeSettings) { s.Logo.Icon = "mark.svg" }); !strings.Contains(got, `.site-logo::before {`+"\n"+`    background-image: url("/themes/x/mark.svg");`) || strings.Contains(got, hidden) {
		t.Errorf("a theme's own icon:\n%s", got)
	}
	if got := css(func(s *themeSettings) {
		s.Logo.Kind, s.Logo.File, s.Logo.Width, s.Logo.Height = "image", "logo.png", 99, 41
	}); !strings.Contains(got, hidden) {
		t.Errorf("a picture as the logo keeps the icon:\n%s", got)
	}
	bad := defaultTheme()
	bad.Logo.Icon = "run.js"
	if bad.check() != "logo" {
		t.Error("an icon that is not a picture was taken")
	}
}
