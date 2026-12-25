package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"
)

// What was found by going through the server looking for ways to harm it, each kept from coming back.

func TestLimiterRefusalsAndFloods(t *testing.T) {
	var l limiter
	for i := 0; i < 3; i++ {
		if !l.allow("a", 3, time.Hour) {
			t.Fatalf("try %d was refused", i+1)
		}
	}
	// Being refused is not counted: however many are refused, there are still three.
	for i := 0; i < 10; i++ {
		if l.allow("a", 3, time.Hour) {
			t.Fatal("a fourth was allowed")
		}
	}
	if len(l.hits["a"]) != 3 {
		t.Errorf("%d are counted, of 3 allowed", len(l.hits["a"]))
	}
	// Asking whether it is spent counts nothing.
	if !l.spent("a", 3, time.Hour) || l.spent("b", 3, time.Hour) || len(l.hits["b"]) != 0 {
		t.Error("spent")
	}
	// A flood of names does not empty the site-wide counts, nor a name that is being held back.
	l.allow("all", 300, time.Hour)
	for i := 0; i < 100002; i++ {
		l.hits[fmt.Sprint("old ", i)] = []time.Time{time.Now().Add(-2 * time.Hour)}
	}
	l.allow("c", 3, time.Hour)
	if len(l.hits) > 10 || len(l.hits["all"]) != 1 || len(l.hits["a"]) != 3 {
		t.Errorf("after a flood: %d names, all %d, a %d", len(l.hits), len(l.hits["all"]), len(l.hits["a"]))
	}
}

func TestClientAddress(t *testing.T) {
	request := func(peer string, headers ...string) *http.Request {
		r, _ := http.NewRequest("GET", "/", nil)
		r.RemoteAddr = peer
		for i := 0; i < len(headers); i += 2 {
			r.Header.Add(headers[i], headers[i+1])
		}
		return r
	}
	defer func(was string) { clientAddressHeader = was }(clientAddressHeader)
	clientAddressHeader = ""
	for _, c := range []struct {
		r    *http.Request
		want string
	}{
		{request("203.0.113.9:4000"), "203.0.113.9"},
		// Only a proxy on this machine or network is believed.
		{request("203.0.113.9:4000", "X-Forwarded-For", "198.51.100.1"), "203.0.113.9"},
		{request("127.0.0.1:4000", "X-Forwarded-For", "198.51.100.1"), "198.51.100.1"},
		{request("10.0.0.2:4000", "X-Forwarded-For", "1.2.3.4, 198.51.100.7"), "198.51.100.7"},
		// A header sent twice is one list, and its last entry is the nearest proxy's.
		{request("10.0.0.2:4000", "X-Forwarded-For", "198.51.100.7", "X-Forwarded-For", "198.51.100.8"), "198.51.100.8"},
		{request("10.0.0.2:4000", "X-Forwarded-For", "nonsense"), "10.0.0.2"},
		// A whole /64 is one customer.
		{request("[2001:db8:1:2:aaaa:bbbb:cccc:dddd]:4000"), "2001:db8:1:2::/64"},
		{request("127.0.0.1:4000", "X-Forwarded-For", "2001:db8:1:2::9"), "2001:db8:1:2::/64"},
	} {
		if got := clientAddress(c.r); got != c.want {
			t.Errorf("%s %v: %q, not %q", c.r.RemoteAddr, c.r.Header, got, c.want)
		}
	}
	// A named header is read in place of X-Forwarded-For, and only from a proxy.
	clientAddressHeader = "CF-Connecting-IP"
	if got := clientAddress(request("172.18.0.3:4000", "CF-Connecting-IP", "198.51.100.20", "X-Forwarded-For", "198.51.100.1")); got != "198.51.100.20" {
		t.Errorf("the named header: %q", got)
	}
	if got := clientAddress(request("203.0.113.9:4000", "CF-Connecting-IP", "198.51.100.20")); got != "203.0.113.9" {
		t.Errorf("the named header, not from a proxy: %q", got)
	}
}

func TestOwnAddresses(t *testing.T) {
	for settings, want := range map[string]bool{
		``:                                    true,
		`{}`:                                  true,
		`{"sounds": "none"}`:                  true,
		`{"sounds": [null, 3, {"id": "x1"}]}`: true, // The player leaves these out.
		`{"sounds": [{"id": "x1", "def": "x1_hat", "name": "hat", "from": "/pieces/landslip/0123456789ab/", "notes": []}]}`:                             true,
		`{"sounds": [{"id": "x2", "def": "x2_my-synth", "name": "my-synth", "from": "/sounds/abc123/", "notes": []}]}`:                                  true,
		`{"sounds": [{"id": "x1", "def": "x1_hat", "name": "hat", "from": "/remixes/abcdefgh12/piece/", "notes": []}]}`:                                 true,
		`{"sounds": [{"id": "x1", "def": "x1_hat", "name": "hat", "from": "https://other.example/", "notes": []}]}`:                                     false,
		`{"sounds": [{"id": "x1", "def": "x1_hat", "name": "hat", "from": "//other.example/pieces/a/", "notes": []}]}`:                                  false,
		`{"sounds": [{"id": "x1", "def": "x1_hat", "name": "hat", "from": "/pieces/../api/users/", "notes": []}]}`:                                      false,
		`{"sounds": [{"id": "x1", "def": "x1_hat", "name": "hat", "from": "/api/presets/", "notes": []}]}`:                                              false,
		`{"sounds": [{"id": "x1", "def": "x1_hat", "name": "../../hat", "from": "/pieces/landslip/v1/", "notes": []}]}`:                                 false,
		`{"sounds": [{"id": "x1", "def": "__proto__", "name": "hat", "from": "/pieces/landslip/v1/", "notes": []}]}`:                                    false,
		`{"sounds": [{"id": "x1", "def": "x1_hat", "name": "hat", "from": "/pieces/landslip/v1/"}, {"def": "x2_a", "name": "a", "from": "http://x/"}]}`: false,
	} {
		if got := settingsAreOwn(json.RawMessage(settings)); got != want {
			t.Errorf("%s: %v", settings, got)
		}
	}
	for track, want := range map[string]bool{
		`{"url": "/pieces/landslip/v1/", "context": {"title": "x"}, "settings": {}}`: true,
		`{"url": "/remixes/abcdefgh12/piece/"}`:                                      true,
		`{"url": "https://other.example/x/", "settings": {}}`:                        false,
		`{"url": "/pieces/landslip/v1"}`:                                             false,
		`{"url": 3}`:                                                                 false,
		`{}`:                                                                         false,
		`{"url": "/pieces/landslip/v1/", "settings": {"sounds": [{"def": "x1_a", "name": "a", "from": "//x/"}]}}`: false,
	} {
		if got := trackIsOwn(json.RawMessage(track)); got != want {
			t.Errorf("%s: %v", track, got)
		}
	}
}

func TestTracklistIsBounded(t *testing.T) {
	// A mix of the most events there may be, none of which starts a deck, is read in a moment, not in the
	// minutes that looking ahead from every one of them took.
	var events []string
	for i := 0; i < maxTracklist; i++ {
		events = append(events, fmt.Sprintf(`{"t": %d, "d": "a", "k": "track", "n": %d}`, i, i%2))
	}
	for len(events) < maxMixEvents {
		events = append(events, `{"t": 1, "d": "b", "k": "stop"}`)
	}
	mix := `{"version": 1, "length": 3600, "tracks": [{"url": "/pieces/a/b/", "context": {"title": "a"}}, {"url": "/pieces/c/d/", "context": {"title": "c"}}], "events": [` + strings.Join(events, ",") + `]}`
	began := time.Now()
	list, _, ok := readTracklist([]byte(mix))
	if !ok || len(list) != maxTracklist || time.Since(began) > 5*time.Second {
		t.Fatalf("a long mix: ok %v, %d lines, %v", ok, len(list), time.Since(began))
	}
	// One more track than the list may have lines, and it is not a mix.
	longer := strings.Replace(mix, `"events": [`, `"events": [{"t": 0, "d": "a", "k": "track", "n": 1},`, 1)
	longer = longer[:strings.LastIndex(longer, `,{"t": 1, "d": "b", "k": "stop"}`)] + `]}`
	if _, _, ok := readTracklist([]byte(longer)); ok {
		t.Error("a mix with more tracks than its list may have was taken")
	}
	// When each track is heard is as before: from when its deck next starts, where that says when.
	list, _, ok = readTracklist([]byte(aMix))
	if !ok || len(list) != 2 || list[0].At != 0 || list[1].At != 24.3 {
		t.Errorf("the times of a mix's tracks: %v %+v", ok, list)
	}
	// A track from somewhere else is not a mix either.
	if _, _, ok := readTracklist([]byte(strings.Replace(aMix, `/pieces/landslip/x/`, `https://other.example/x/`, 1))); ok {
		t.Error("a mix with a track from another site was taken")
	}
}

func TestFileCacheCountsEntries(t *testing.T) {
	// That there is no such file is remembered too, and counts towards what is kept.
	var c fileCache
	for i := 0; i < 1000; i++ {
		c.put(fmt.Sprint("none ", i), &file{read: time.Now()})
	}
	if c.bytes != 1000*fileEntryCost {
		t.Errorf("1000 empty entries count %d", c.bytes)
	}
	c.forget("none 1")
	c.put("none 2", &file{data: []byte("abc"), read: time.Now()})
	if c.bytes != 999*fileEntryCost+3 {
		t.Errorf("after one is forgotten and one replaced: %d", c.bytes)
	}
}

func TestRoomKeepsOnlySoMuch(t *testing.T) {
	h := newHub()
	room := h.room("a", true)
	dj := &liveClient{send: make(chan []byte, sendBuffer), dj: true}
	room.clients[dj], room.dj = true, dj
	say := func(message string) bool {
		var m djMessage
		if err := json.Unmarshal([]byte(message), &m); err != nil {
			t.Fatal(err)
		}
		return room.take(dj, m)
	}
	track := `{"url": "/pieces/landslip/v1/", "context": {"title": "landslip"}, "settings": {}}`
	if !say(`{"start": true, "now": 0}`) || !say(`{"e": {"k": "track", "d": "a", "t": 0, "n": 0}, "track": `+track+`}`) || !say(`{"e": {"k": "start", "d": "a", "t": 0}}`) {
		t.Fatal("a session's first messages were not taken")
	}
	if room.logged == 0 || h.bytes.Load() != room.logged {
		t.Fatalf("what is kept is counted as %d in the room and %d in all", room.logged, h.bytes.Load())
	}
	// A track from somewhere else, an event too big to be one, and a track too big to be one.
	for what, message := range map[string]string{
		"a track from another site": `{"e": {"k": "track", "d": "b", "t": 1, "n": 1}, "track": {"url": "https://other.example/x/", "settings": {}}}`,
		"an event too big":          `{"e": {"k": "dial", "d": "a", "t": 1, "x": "` + strings.Repeat("x", maxLiveEvent) + `"}}`,
		"a track too big":           `{"e": {"k": "track", "d": "b", "t": 1, "n": 1}, "track": {"url": "/pieces/landslip/v1/", "x": "` + strings.Repeat("x", maxLiveTrack) + `"}}`,
	} {
		before := room.logged
		if say(message) || room.logged != before {
			t.Errorf("%s was taken", what)
		}
	}
	// The whole of a session is bounded, however small its messages.
	event := `{"e": {"k": "dial", "d": "a", "t": 1, "x": "` + strings.Repeat("x", 3000) + `"}}`
	taken := 0
	for say(event) {
		if taken++; taken > 5000 {
			break
		}
	}
	if room.logged > maxLiveBytes || taken < 1000 || taken > 5000 {
		t.Errorf("%d events were taken, which came to %d bytes of %d", taken, room.logged, maxLiveBytes)
	}
	// And is let go when the session ends.
	room.mu.Lock()
	room.endSession()
	room.mu.Unlock()
	if room.logged != 0 || h.bytes.Load() != 0 || room.events != nil {
		t.Errorf("after the session: %d in the room, %d in all", room.logged, h.bytes.Load())
	}

	// Only so many connections are held from one place, and each is counted out again.
	for i := 0; i < maxLivePerAddr; i++ {
		if !h.enter("198.51.100.1") {
			t.Fatalf("connection %d was turned away", i+1)
		}
	}
	if h.enter("198.51.100.1") || !h.enter("198.51.100.2") {
		t.Error("the limit for one address")
	}
	h.leave("198.51.100.1")
	if !h.enter("198.51.100.1") {
		t.Error("a place given up was not given out again")
	}
}

func TestHardening(t *testing.T) {
	server, _, db := linkServer(t, false)
	ctx := context.Background()

	// The old address of a profile leads only to what could be one.
	noFollow := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for path, want := range map[string]int{"/u/one": 301, "/u/%5Cother.example": 404, "/u/%2F%2Fother.example": 404, "/u/One": 404} {
		response, err := noFollow.Get(server.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode != want || (want == 301 && response.Header.Get("Location") != "/one") {
			t.Errorf("%s: %d to %q", path, response.StatusCode, response.Header.Get("Location"))
		}
	}

	// Every answer says not to be framed by another site, and (the site being https) to come back by https.
	response, err := http.Get(server.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	for header, want := range map[string]string{
		"Content-Security-Policy": "frame-ancestors 'self'", "X-Frame-Options": "SAMEORIGIN", "X-Content-Type-Options": "nosniff",
		"Referrer-Policy": "same-origin", "Strict-Transport-Security": "max-age=",
	} {
		if got := response.Header.Get(header); !strings.Contains(got, want) {
			t.Errorf("%s: %q", header, got)
		}
	}

	// A feed's links are the site's own, whatever host was asked for.
	request, _ := http.NewRequest("GET", server.URL+"/one/feed.xml", nil)
	request.Host = "other.example"
	request.Header.Set("X-Forwarded-Proto", "gopher")
	response, err = http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	feed, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if response.StatusCode != 200 || strings.Contains(string(feed), "other.example") || strings.Contains(string(feed), "gopher") ||
		!strings.Contains(string(feed), `href="https://site.example/one/feed.xml"`) {
		t.Errorf("a feed asked for under another name: %d %.400s", response.StatusCode, feed)
	}

	// The site's settings are read even for a visitor who has already gone, and the page after is served.
	gone, cancel := context.WithCancel(ctx)
	cancel()
	linkApp.forgetSite()
	if got := linkApp.siteSettings(gone); got.Intro == "" && got.ownName != "" {
		t.Error("the settings read for a visitor who had gone")
	}
	done := make(chan int, 1)
	go func() {
		status, _ := call(t, server, "GET", "/", "", "")
		done <- status
	}()
	select {
	case status := <-done:
		if status != 200 {
			t.Errorf("the page after: %d", status)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the page after a visitor who had gone was never served")
	}

	// Asking for links for addresses that get none costs the site's budget nothing (sign-ups are closed here).
	for i := 0; i < 5; i++ {
		call(t, server, "POST", "/login/email", "", fmt.Sprintf(`{"email": "nobody%d@example.invalid"}`, i))
	}
	linkApp.links.mu.Lock()
	spent := len(linkApp.links.hits["all"])
	linkApp.links.mu.Unlock()
	if spent != 0 {
		t.Errorf("%d of the site's links were spent on addresses that got none", spent)
	}
	forgetLimits()

	// Wrong passwords sent all at once are each counted: no more are looked at than one at a time would be.
	var wg sync.WaitGroup
	var mu sync.Mutex
	looked := 0
	for i := 0; i < 30; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if status, _ := call(t, server, "POST", "/login", "", `{"username": "one@example.invalid", "password": "wrong"}`); status == 401 {
				mu.Lock()
				looked++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if looked > loginTries {
		t.Errorf("%d wrong passwords sent at once were looked at, of %d allowed", looked, loginTries)
	}
	// And a right one does not count against the user.
	forgetLimits()
	for i := 0; i < loginTries+2; i++ {
		if status, _ := call(t, server, "POST", "/login", "", `{"username": "two@example.invalid", "password": "correct horse"}`); status != 200 {
			t.Fatalf("right password %d: %d", i+1, status)
		}
	}
	// From one place only so many passwords are tried, whoever's they are.
	forgetLimits()
	last := 0
	for i := 0; i <= passwordsPerAddr; i++ {
		last, _ = call(t, server, "POST", "/login", "", fmt.Sprintf(`{"username": "nobody%d@example.invalid", "password": "x"}`, i))
		if i < passwordsPerAddr && last != 401 {
			t.Fatalf("password try %d for nobody: %d", i+1, last)
		}
	}
	if last != 429 {
		t.Errorf("one password more than a place may try: %d", last)
	}
	forgetLimits()
	// A user with no password is answered as one with a wrong one is.
	db.Exec(ctx, `update users set password = '' where id = 2`)
	if status, _ := call(t, server, "POST", "/login", "", `{"username": "two@example.invalid", "password": ""}`); status != 401 {
		t.Errorf("a user with no password: %d", status)
	}

	// A remix names only this site's files for the sounds it adds, when made and when changed.
	foreign := `{"sounds": [{"id": "x1", "def": "x1_a", "name": "a", "from": "https://other.example/", "notes": []}]}`
	own := `{"sounds": [{"id": "x1", "def": "x1_a", "name": "a", "from": "/pieces/landslip/v1/", "notes": []}]}`
	if status, body := call(t, server, "POST", "/api/me/remixes", "one", `{"source": {"track": "landslip"}, "title": "Elsewhere", "settings": `+foreign+`}`); status != 400 {
		t.Errorf("a remix with a sound from another site: %d %s", status, body)
	}
	status, body := call(t, server, "POST", "/api/me/remixes", "one", `{"source": {"track": "landslip"}, "title": "Here", "settings": `+own+`}`)
	if status != 200 && status != 201 {
		t.Fatalf("a remix with a sound of this site's: %d %s", status, body)
	}
	key, _ := object(t, body)["key"].(string)
	if status, _ := call(t, server, "PUT", "/api/me/remixes/"+key, "one", `{"settings": `+foreign+`}`); status != 400 {
		t.Errorf("a remix changed to have a sound from another site: %d", status)
	}
	if status, _ := call(t, server, "PUT", "/api/me/remixes/"+key, "one", `{"settings": `+own+`}`); status != 200 && status != 204 {
		t.Errorf("a remix changed, with this site's sound: %d", status)
	}
	// And a recorded mix only this site's tracks.
	if status, _ := call(t, server, "POST", "/api/me/mixes", "one", `{"title": "Elsewhere", "mix": `+strings.Replace(aMix, `/pieces/landslip/x/`, `https://other.example/x/`, 1)+`}`); status != 400 {
		t.Errorf("a mix with a track from another site: %d", status)
	}
	if status, _ := call(t, server, "POST", "/api/me/mixes", "one", `{"title": "Here", "mix": `+aMix+`}`); status != 201 {
		t.Errorf("a mix of this site's tracks: %d", status)
	}

	// A still is a picture that a user sends, as an image is, and waits for a moderator as an image does:
	// the server cannot tell that it is a moment of the site's visuals and not anything else.
	still := `{"cover": {"kind": "still", "preset": "x", "image": "data:image/jpeg;base64,` +
		base64.StdEncoding.EncodeToString([]byte{0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0, 3, 0, 2, 0x01, 0x01, 0x11, 0x00, 0xFF, 0xD9}) + `"}}`
	status, body = call(t, server, "PUT", "/api/me/avatar", "one", still)
	if status != 200 || object(t, body)["avatarPending"] != true {
		t.Errorf("a still as my picture: %d %s", status, body)
	}
	if _, body := call(t, server, "GET", "/api/users/one", "two", ""); object(t, body)["avatar"] != nil {
		t.Errorf("a still that waits, as another sees it: %.200s", body)
	}
	status, body = call(t, server, "PUT", "/api/me/remixes/"+key+"/cover", "one", still)
	if status != 200 || object(t, body)["coverPending"] != true {
		t.Errorf("a still as a remix's picture: %d %s", status, body)
	}
}

func TestPagePolicy(t *testing.T) {
	server, _, db := linkServer(t, false)
	ctx := context.Background()
	page := func(path string) (http.Header, string) {
		response, err := http.Get(server.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		text, _ := io.ReadAll(response.Body)
		return response.Header, string(text)
	}
	nonceOf := regexp.MustCompile(`'nonce-([A-Za-z0-9_-]{20,})'`)

	// A page says what it may load, and its own scripts carry the number that lets them run: a new one
	// each time, and no script without it.
	header, text := page("/")
	policy := header.Get("Content-Security-Policy")
	found := nonceOf.FindStringSubmatch(policy)
	if found == nil || !strings.Contains(policy, "default-src 'self';") || !strings.Contains(policy, "frame-ancestors 'self'") ||
		!strings.Contains(policy, "object-src 'none'") || strings.Contains(policy, "'unsafe-inline' blob") ||
		strings.Contains(strings.SplitN(policy, "style-src", 2)[0], "'unsafe-inline'") {
		t.Fatalf("a page's policy: %s", policy)
	}
	if scripts, carrying := strings.Count(text, "<script"), strings.Count(text, `<script nonce="`+found[1]+`"`); scripts == 0 || scripts != carrying {
		t.Errorf("%d scripts, of which %d carry the nonce", scripts, carrying)
	}
	again, _ := page("/")
	if next := nonceOf.FindStringSubmatch(again.Get("Content-Security-Policy")); next == nil || next[1] == found[1] {
		t.Error("the same nonce twice")
	}
	// The page that says there is no such page has it too.
	if missing, _ := page("/no/such/page/here"); nonceOf.FindStringSubmatch(missing.Get("Content-Security-Policy")) == nil {
		t.Errorf("the policy of a page that is not found: %s", missing.Get("Content-Security-Policy"))
	}
	// What is not a page has the few lines everything has.
	if api, _ := page("/api/tracks"); api.Get("Content-Security-Policy") != policyOfEverything {
		t.Errorf("the policy of what is not a page: %s", api.Get("Content-Security-Policy"))
	}

	// The site's own HTML is the site's: its scripts carry the nonce too.
	db.Exec(ctx, `update site_settings set head_html = '<SCRIPT src="https://stats.example/s.js"></script><script>var a = 1</script>', body_html = '<script async>var b = 2</script>'`)
	linkApp.forgetSite()
	header, text = page("/")
	found = nonceOf.FindStringSubmatch(header.Get("Content-Security-Policy"))
	if scripts, carrying := strings.Count(strings.ToLower(text), "<script"), strings.Count(text, ` nonce="`+found[1]+`"`); scripts != 6 || carrying != 6 {
		t.Errorf("with the site's own: %d scripts, of which %d carry the nonce", scripts, carrying)
	}
	db.Exec(ctx, `update site_settings set head_html = '', body_html = ''`)
	linkApp.forgetSite()

	// Other sites are allowed by name, in the settings, and the whole policy can be turned off there.
	with := config{siteURL: "https://site.example", policySources: " https://stats.example"}.pagePolicy("n")
	for _, part := range []string{"script-src 'self' 'nonce-n' 'unsafe-eval' 'wasm-unsafe-eval' blob: https://stats.example;", "connect-src 'self' data: blob: ws://site.example wss://site.example https://stats.example;", "worker-src 'self' blob:;"} {
		if !strings.Contains(with, part) {
			t.Errorf("no %q in %s", part, with)
		}
	}
	if off := (config{policyOff: true}).pagePolicy("n"); off != policyOfEverything {
		t.Errorf("turned off: %s", off)
	}
	for source, want := range map[string]bool{
		"https://stats.example": true, "https://*.example.org": true, "wss://live.example:8443": true, "http://127.0.0.1:9000": true,
		"*": false, "https:": false, "'unsafe-inline'": false, "https://a.example;script-src": false, "https://a.example/path": false, "data:": false, "https://": false,
	} {
		if policySource.MatchString(source) != want {
			t.Errorf("the source %q: %v", source, !want)
		}
	}
}
