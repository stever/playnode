package main

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"
)

// A user's second step, from turning it on to losing it: over the server's own routes.
func TestSecondStep(t *testing.T) {
	server, tokenFor, db := linkServer(t, true)
	ctx := context.Background()
	post := func(path, login, body string) (int, string) { return call(t, server, "POST", path, login, body) }
	code := func(secret string, stepsOff int64) string {
		return hotp(totpKey(secret), uint64(time.Now().Unix()/totpPeriod+stepsOff))
	}
	// A fresh count of tries, and a code that has been used no longer in the way: as if time had passed.
	rested := func() {
		db.Exec(ctx, `update user_otp set tries = 0, last_used_step = null`)
		forgetLimits() // And what one network address may send.
	}
	byLink := func() (int, string) {
		db.Exec(ctx, `delete from login_links`)
		call(t, server, "POST", "/login/email", "", `{"email": "one@example.invalid"}`)
		return post("/login/verify", "", `{"token": "`+tokenFor("one@example.invalid")+`"}`)
	}

	// A password is a first step as a link is, and is not held to a link's three in a quarter of an hour.
	byPassword := func() (int, string) {
		return post("/login", "", `{"username": "one@example.invalid", "password": "correct horse"}`)
	}

	// Nobody's until they log in; off to begin with.
	if status, _ := call(t, server, "GET", "/api/me/otp", "", ""); status != 403 {
		t.Errorf("without a login: %d", status)
	}
	if status, body := call(t, server, "GET", "/api/me/otp", "one", ""); status != 200 || object(t, body)["on"] != false {
		t.Fatalf("to begin with: %d %s", status, body)
	}
	if status, _ := post("/api/me/otp/enable", "one", `{"code": "123456"}`); status != 409 {
		t.Errorf("turning on what was never started: %d", status)
	}

	// Starting it gives a secret, the address an app reads and that address as a QR code. It is not on yet.
	status, body := post("/api/me/otp/setup", "one", "")
	started := object(t, body)
	first, _ := started["secret"].(string)
	uri, _ := started["uri"].(string)
	qr, _ := started["qr"].(string)
	if status != 200 || len(first) != 32 || !strings.HasPrefix(uri, "otpauth://totp/") || !strings.Contains(uri, "/Playnode:one@example.invalid?") ||
		!strings.Contains(uri, "secret="+first) || !strings.HasPrefix(qr, "<svg ") {
		t.Fatalf("starting: %d %.200s", status, body)
	}
	if status, login := byLink(); status != 200 || login == "" {
		t.Fatalf("a login while it is only started: %d", status)
	}
	// Started again, the earlier secret is no longer the one.
	_, body = post("/api/me/otp/setup", "one", "")
	secret, _ := object(t, body)["secret"].(string)
	if secret == first || len(secret) != 32 {
		t.Fatalf("starting again: %s", body)
	}
	if status, _ := post("/api/me/otp/enable", "one", `{"code": "`+code(first, 0)+`"}`); status != 400 {
		t.Errorf("the code of an earlier secret: %d", status)
	}
	if status, _ := post("/api/me/otp/enable", "two", `{"code": "`+code(secret, 0)+`"}`); status != 409 {
		t.Errorf("another user, with this one's code: %d", status)
	}

	// The first code turns it on and gives ten recovery codes, once.
	status, body = post("/api/me/otp/enable", "one", `{"code": " `+code(secret, 0)[:3]+` `+code(secret, 0)[3:]+` "}`)
	if status != 200 {
		t.Fatalf("turning on: %d %s", status, body)
	}
	var recovery []string
	for _, c := range object(t, body)["recoveryCodes"].([]any) {
		recovery = append(recovery, c.(string))
	}
	if len(recovery) != otpRecoveryCodes || len(recovery[0]) != 9 || recovery[0][4] != '-' || recovery[0] == recovery[1] {
		t.Fatalf("recovery codes: %v", recovery)
	}
	if status, body := call(t, server, "GET", "/api/me/otp", "one", ""); status != 200 || object(t, body)["on"] != true || object(t, body)["recoveryCodes"] != float64(otpRecoveryCodes) {
		t.Errorf("once on: %d %s", status, body)
	}
	if status, _ := post("/api/me/otp/setup", "one", ""); status != 409 {
		t.Errorf("starting another while one is on: %d", status)
	}
	if status, _ := post("/api/me/otp/enable", "one", `{"code": "`+code(secret, 1)+`"}`); status != 409 {
		t.Errorf("turning on twice: %d", status)
	}
	var kept int
	db.QueryRow(ctx, `select count(*) from otp_recovery_codes where code_hash = $1 or code_hash = $2`, []byte(recovery[0]), tokenHash(recovery[0])).Scan(&kept)
	if kept != 0 {
		t.Error("a recovery code is kept as it was given")
	}
	rested()

	// Now a link alone does not log in: it answers a challenge, and the challenge with a code answers a login.
	status, body = byLink()
	challenge, _ := object(t, body)["challenge"].(string)
	if status != 202 || len(challenge) < 40 {
		t.Fatalf("a link, with a second step: %d %s", status, body)
	}
	if status, _ := call(t, server, "GET", "/api/me", challenge, ""); status != 403 {
		t.Errorf("a challenge used as a login: %d", status)
	}
	finish := func(challenge, code string) (int, string) {
		return post("/login/otp", "", `{"challenge": "`+challenge+`", "code": "`+code+`"}`)
	}
	if status, _ := finish("never-given", code(secret, 0)); status != 401 {
		t.Errorf("a challenge never given: %d", status)
	}
	if status, _ := finish(challenge, "000000"); status != 400 && code(secret, 0) != "000000" {
		t.Errorf("a wrong code: %d", status)
	}
	if status, _ := finish(challenge, code(secret, 5)); status != 400 {
		t.Errorf("a code of some minutes from now: %d", status)
	}
	status, login := finish(challenge, code(secret, 0))
	if status != 200 || login == "" {
		t.Fatalf("the right code: %d", status)
	}
	if status, body := call(t, server, "GET", "/api/me", login, ""); status != 200 || object(t, body)["handle"] != "one" {
		t.Fatalf("who it logged in: %d %s", status, body)
	}
	if status, _ := finish(challenge, code(secret, 1)); status != 401 {
		t.Errorf("a challenge used twice: %d", status)
	}

	// A code works once: seen over a shoulder, it is of no use with another challenge.
	_, body = byPassword()
	challenge, _ = object(t, body)["challenge"].(string)
	if status, _ := finish(challenge, code(secret, 0)); status != 400 {
		t.Errorf("a code used a second time: %d", status)
	}
	if status, _ := finish(challenge, code(secret, -1)); status != 400 {
		t.Errorf("a code from before the last one taken: %d", status)
	}
	if status, _ := finish(challenge, code(secret, 1)); status != 200 {
		t.Errorf("the next code: %d", status)
	}
	rested()

	// A password is a first step too, and is held to the same second one.
	status, body = byPassword()
	challenge, _ = object(t, body)["challenge"].(string)
	if status != 202 || challenge == "" {
		t.Fatalf("a password, with a second step: %d %s", status, body)
	}
	if status, login := post("/login", "", `{"username": "two@example.invalid", "password": "correct horse"}`); status != 200 || login == "" {
		t.Errorf("a password, for a user with no second step: %d", status)
	}

	// A recovery code stands in for the app, once, however it is typed.
	typed := strings.ToLower(strings.Replace(recovery[0], "-", " ", 1))
	if status, _ := finish(challenge, typed); status != 200 {
		t.Fatalf("a recovery code: %d", status)
	}
	_, body = byPassword()
	challenge, _ = object(t, body)["challenge"].(string)
	if status, _ := finish(challenge, recovery[0]); status != 400 {
		t.Errorf("a recovery code used twice: %d", status)
	}
	if status, body := call(t, server, "GET", "/api/me/otp", "one", ""); status != 200 || object(t, body)["recoveryCodes"] != float64(otpRecoveryCodes-1) {
		t.Errorf("recovery codes left: %s", body)
	}
	rested()

	// Only so many codes may be given before a wait, and then even the right one is not looked at.
	for i := 0; i < otpTries; i++ {
		if status, _ := finish(challenge, "12345"); status != 400 {
			t.Fatalf("wrong code %d: %d", i+1, status)
		}
	}
	if status, _ := finish(challenge, code(secret, 0)); status != 429 {
		t.Errorf("the right code after too many wrong ones: %d", status)
	}
	if status, _ := post("/api/me/otp/disable", "one", `{"code": "`+code(secret, 0)+`"}`); status != 429 {
		t.Errorf("turning off after too many wrong codes: %d", status)
	}
	// After the wait they may again.
	db.Exec(ctx, `update user_otp set tries_since = tries_since - $1`, int64(otpTriesWithin/time.Second))
	if status, _ := finish(challenge, code(secret, 0)); status != 200 {
		t.Errorf("the right code after the wait: %d", status)
	}
	rested()

	// Many at once are each counted: no more of them are looked at than one at a time would be.
	_, body = byPassword()
	challenge, _ = object(t, body)["challenge"].(string)
	var wg sync.WaitGroup
	var mu sync.Mutex
	looked := 0
	for i := 0; i < 40; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if status, _ := finish(challenge, "12345"); status == 400 {
				mu.Lock()
				looked++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if looked > otpTries {
		t.Errorf("%d wrong codes sent at once were looked at, of %d allowed", looked, otpTries)
	}
	rested()

	// A challenge that is too old.
	db.Exec(ctx, `update otp_challenges set expires = 1 where used is null`)
	if status, _ := finish(challenge, code(secret, 0)); status != 401 {
		t.Errorf("a challenge that is too old: %d", status)
	}

	// A user who may no longer log in does not, challenge or no.
	_, body = byPassword()
	challenge, _ = object(t, body)["challenge"].(string)
	db.Exec(ctx, `update users set enabled = false where id = 1`)
	if status, _ := finish(challenge, code(secret, 0)); status != 401 {
		t.Errorf("a challenge of a user who may not log in: %d", status)
	}
	db.Exec(ctx, `update users set enabled = true where id = 1`)
	rested()

	// Turning it off takes a code, and then a link alone logs in again.
	if status, _ := post("/api/me/otp/disable", "one", `{"code": "000000"}`); status != 400 && code(secret, 0) != "000000" {
		t.Errorf("turning off with a wrong code: %d", status)
	}
	if status, _ := post("/api/me/otp/disable", "two", `{"code": "`+code(secret, 0)+`"}`); status != 400 {
		t.Errorf("another user turning it off: %d", status)
	}
	if status, _ := post("/api/me/otp/disable", "one", `{"code": "`+recovery[1]+`"}`); status != 204 {
		t.Fatalf("turning off with a recovery code: %d", status)
	}
	if status, _ := finish(challenge, "anything"); status != 401 {
		t.Errorf("a challenge left from before it was turned off: %d", status)
	}
	if status, login := byPassword(); status != 200 || login == "" {
		t.Errorf("a link, once it is off: %d", status)
	}
	var rows int
	db.QueryRow(ctx, `select (select count(*) from user_otp) + (select count(*) from otp_recovery_codes) + (select count(*) from otp_challenges where used is null)`).Scan(&rows)
	if rows != 0 {
		t.Errorf("%d rows are left of a second step that was turned off", rows)
	}

	// Whoever runs the site can take it away from a user who has lost it.
	_, body = post("/api/me/otp/setup", "one", "")
	secret, _ = object(t, body)["secret"].(string)
	if status, _ := post("/api/me/otp/enable", "one", `{"code": "`+code(secret, 0)+`"}`); status != 200 {
		t.Fatalf("turning on again: %d", status)
	}
	if err := commandUserOtpOff(ctx, config{}, db, []string{"One@Example.invalid"}); err != nil {
		t.Fatal(err)
	}
	if status, login := byPassword(); status != 200 || login == "" {
		t.Errorf("a link, once it was taken away: %d", status)
	}
}
