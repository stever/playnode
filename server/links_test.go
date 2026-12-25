package main

import (
	"context"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestEmails(t *testing.T) {
	for given, want := range map[string]string{
		" Someone@Example.ORG ": "someone@example.org", "a.b+c@d.example": "a.b+c@d.example",
		"": "", "nobody": "", "a@b": "", "a b@c.example": "", "Name <a@b.example>": "", "a@b.example, c@d.example": "",
		"a@b.example\r\nBcc: c@d.example": "",
	} {
		if got := emailOf(given); got != want {
			t.Errorf("the address %q: %q, not %q", given, got, want)
		}
	}
}

func TestLimiter(t *testing.T) {
	var l limiter
	for n := 1; n <= 4; n++ {
		if got := l.allow("a", 3, linksWithin); got != (n <= 3) {
			t.Errorf("try %d: %v", n, got)
		}
	}
	if !l.allow("b", 3, linksWithin) {
		t.Error("another name was held back")
	}
}

// linkApp is what the handlers of the last linkServer share: for a test to forget what its limits have counted.
var linkApp *app

func forgetLimits() {
	linkApp.links.mu.Lock()
	linkApp.links.hits = nil
	linkApp.links.mu.Unlock()
}

// linkServer is a server that keeps the links it would have sent.
func linkServer(t *testing.T, signup bool) (*httptest.Server, func(email string) string, *pgxpool.Pool) {
	t.Helper()
	testServer(t).Close() // The database as every test starts with it.
	database := os.Getenv("TEST_DATABASE_URL")
	var mu sync.Mutex
	links := map[string]string{}
	got := make(chan struct{}, 100)
	handler, closeAll, err := newServerWith(context.Background(),
		config{database: database, playerDir: "..", version: "test", siteURL: "https://site.example", signup: signup},
		func(a *app) {
			linkApp = a
			a.linkSent = func(email, link string) {
				mu.Lock()
				links[email] = link
				mu.Unlock()
				got <- struct{}{}
			}
		})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeAll)
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	db, err := pgxpool.New(context.Background(), database)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	// The token of the link that was sent to an address since the last one asked about, or "" if none was.
	tokenFor := func(email string) string {
		t.Helper()
		// A link is sent after the answer; none sent is known only by the database having none.
		var pending int
		db.QueryRow(context.Background(), `select count(*) from login_links where email = $1 and used is null and expires > extract(epoch from now())`, email).Scan(&pending)
		if pending == 0 {
			return ""
		}
		<-got
		mu.Lock()
		link := links[email]
		delete(links, email)
		mu.Unlock()
		if !strings.HasPrefix(link, "https://site.example/login/verify?token=") {
			t.Fatalf("a link: %q", link)
		}
		parsed, _ := url.Parse(link)
		return parsed.Query().Get("token")
	}
	return server, tokenFor, db
}

func TestLoginLinks(t *testing.T) {
	server, tokenFor, db := linkServer(t, true)
	ctx := context.Background()
	ask := func(email string) int {
		status, _ := call(t, server, "POST", "/login/email", "", `{"email": "`+email+`"}`)
		return status
	}
	follow := func(token string) (int, string) {
		return call(t, server, "POST", "/login/verify", "", `{"token": "`+token+`"}`)
	}

	// The page that a link opens is the player's page, and opening it uses nothing up.
	if status, body := call(t, server, "GET", "/login/verify?token=x", "", ""); status != 200 || !strings.Contains(body, "/static/dist/bundle.js") {
		t.Fatalf("the page of a link: %d", status)
	}

	// What is not an address is refused; a token that was never given lets nobody in.
	if status := ask("nobody"); status != 400 {
		t.Errorf("not an address: %d", status)
	}
	if status, _ := follow("never-given"); status != 401 {
		t.Errorf("a token never given: %d", status)
	}

	// A user that is there: the link logs them in, once.
	if status := ask("One@Example.invalid"); status != 202 {
		t.Fatalf("asking: %d", status)
	}
	token := tokenFor("one@example.invalid")
	if token == "" {
		t.Fatal("no link was sent to a user")
	}
	status, login := follow(token)
	if status != 200 || login == "" {
		t.Fatalf("following a link: %d", status)
	}
	if status, body := call(t, server, "GET", "/api/me", login, ""); status != 200 || object(t, body)["handle"] != "one" {
		t.Fatalf("who a link logged in: %d %s", status, body)
	}
	if status, _ := follow(token); status != 401 {
		t.Errorf("a link followed twice: %d", status)
	}
	var kept int
	db.QueryRow(ctx, `select count(*) from login_links where token_hash = $1`, []byte(token)).Scan(&kept)
	if kept != 0 {
		t.Error("a link's token is kept as it was sent")
	}

	// A later link takes the place of an earlier one.
	ask("one@example.invalid")
	first := tokenFor("one@example.invalid")
	ask("one@example.invalid")
	second := tokenFor("one@example.invalid")
	if status, _ := follow(first); status != 401 {
		t.Errorf("an earlier link: %d", status)
	}
	if status, _ := follow(second); status != 200 {
		t.Errorf("the later link: %d", status)
	}

	// Asked for too often, an address must wait.
	if status := ask("one@example.invalid"); status != 429 {
		t.Errorf("a fourth link in a short while: %d", status)
	}

	// A link that is too old.
	ask("two@example.invalid")
	old := tokenFor("two@example.invalid")
	db.Exec(ctx, `update login_links set expires = 1 where used is null`)
	if status, _ := follow(old); status != 401 {
		t.Errorf("a link that is too old: %d", status)
	}

	// A user who may not log in is sent nothing, and is answered as anyone is.
	db.Exec(ctx, `update users set enabled = false where username = 'two@example.invalid'`)
	if status := ask("two@example.invalid"); status != 202 || tokenFor("two@example.invalid") != "" {
		t.Errorf("a user who may not log in was sent a link (%d)", status)
	}

	// An address with no user gets one, with no handle and no password that works.
	if status := ask("new@example.invalid"); status != 202 {
		t.Fatalf("a new address: %d", status)
	}
	status, login = follow(tokenFor("new@example.invalid"))
	if status != 200 {
		t.Fatalf("a new address's link: %d", status)
	}
	if status, body := call(t, server, "GET", "/api/me", login, ""); status != 200 || object(t, body)["handle"] != nil {
		t.Fatalf("a new user: %d %s", status, body)
	}
	if status, _ := call(t, server, "POST", "/login", "", `{"username": "new@example.invalid", "password": ""}`); status != 401 {
		t.Errorf("a user with no password, logging in with none: %d", status)
	}
}

func TestLoginLinksClosed(t *testing.T) {
	server, tokenFor, _ := linkServer(t, false)
	// A site that takes no new users sends a new address nothing, and answers as it answers anyone.
	if status, _ := call(t, server, "POST", "/login/email", "", `{"email": "new@example.invalid"}`); status != 202 || tokenFor("new@example.invalid") != "" {
		t.Errorf("a closed site sent a new address a link (%d)", status)
	}
	if status, _ := call(t, server, "POST", "/login/email", "", `{"email": "one@example.invalid"}`); status != 202 || tokenFor("one@example.invalid") == "" {
		t.Errorf("a closed site sent its own user no link (%d)", status)
	}
}
