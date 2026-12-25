package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// A second step at login. A user may add an authenticator app to their account; from then on a link from
// their email, or their password, is not enough by itself: it answers a challenge, and the login is given
// only for a code from the app as well. When they turn it on they are shown ten recovery codes, once: each
// stands in for the app one time, for the day the phone is lost.
//
// What is kept: the secret that the codes are made from (as it is: there is no other way to check a code),
// the recovery codes' hashes, and the challenges' hashes.

const (
	otpRecoveryCodes = 10
	otpChallengeFor  = 10 * time.Minute
	otpTries         = 5 // Codes that may be given for one user, within otpTriesWithin, until one is right.
	otpTriesWithin   = 15 * time.Minute
	otpPerAddress    = 30 // Codes tried from one address, within otpTriesWithin.
)

var (
	errNoChallenge = errors.New("no such challenge")
	errWrongCode   = errors.New("not the code")
	errOtpIsOn     = errors.New("already on")
	errOtpNotBegun = errors.New("not begun")
)

// loginAnswer is what the first step of logging in answers: a login's token, or a challenge's where a code from
// the user's app is wanted first.
type loginAnswer struct {
	Token     string
	Challenge string
}

// begin answers a user who has passed the first step: their login, or a challenge if they have a second.
func (a *auth) begin(ctx context.Context, id int64) (loginAnswer, error) {
	var on bool
	if err := a.db.QueryRow(ctx, `select exists (select 1 from user_otp where user_id = $1 and enabled is not null)`, id).Scan(&on); err != nil {
		return loginAnswer{}, err
	}
	if !on {
		token, err := a.newSession(ctx, id)
		return loginAnswer{Token: token}, err
	}

	bytes := make([]byte, 32)
	rand.Read(bytes)
	token := base64.RawURLEncoding.EncodeToString(bytes)
	stamp := time.Now().Unix()
	// Old ones are not kept for ever.
	if _, err := a.db.Exec(ctx, `delete from otp_challenges where expires < $1`, stamp-24*3600); err != nil {
		return loginAnswer{}, err
	}
	_, err := a.db.Exec(ctx, `insert into otp_challenges (token_hash, user_id, created, expires) values ($1, $2, $3, $4)`,
		tokenHash(token), id, stamp, stamp+int64(otpChallengeFor/time.Second))
	return loginAnswer{Challenge: token}, err
}

// recoveryHash is the hash a recovery code is kept by. However it was typed (small letters, spaces, with
// or without its dash) it is the same code.
func recoveryHash(code string) []byte {
	var clean strings.Builder
	for _, c := range strings.ToUpper(code) {
		if (c >= 'A' && c <= 'Z') || (c >= '2' && c <= '7') {
			clean.WriteRune(c)
		}
	}
	sum := sha256.Sum256([]byte("recovery " + clean.String()))
	return sum[:]
}

// newRecoveryCode is eight letters and digits that cannot be guessed, as XXXX-XXXX.
func newRecoveryCode() string {
	bytes := make([]byte, 5)
	rand.Read(bytes)
	text := base32NoPadding.EncodeToString(bytes)
	return text[:4] + "-" + text[4:]
}

// takeTry counts a code that is about to be looked at, and says whether it may be. The count is kept with
// the user, so that it holds over a restart and whichever address the codes come from, and it is made in
// one statement, so that many sent at once are each counted before any is looked at.
func (a *auth) takeTry(ctx context.Context, id int64) (bool, error) {
	stamp := time.Now().Unix()
	within := int64(otpTriesWithin / time.Second)
	var tries int
	err := a.db.QueryRow(ctx,
		`update user_otp set
		     tries = case when $2 - tries_since >= $3 then 1 else tries + 1 end,
		     tries_since = case when $2 - tries_since >= $3 then $2 else tries_since end
		 where user_id = $1 returning tries`, id, stamp, within).Scan(&tries)
	if errors.Is(err, pgx.ErrNoRows) {
		return true, nil // Nothing to try a code against: the caller finds that out.
	}
	return tries <= otpTries, err
}

// checkCode says whether a code is good for a user's second step now, and uses it up: a code from the app
// (of a step of time later than the last one taken), or a recovery code that has not been used. pending
// is whether it is the first code of a secret that is not yet on.
func (a *auth) checkCode(ctx context.Context, id int64, code string, pending bool) (bool, error) {
	var secret string
	err := a.db.QueryRow(ctx, `select secret from user_otp where user_id = $1 and (enabled is null) = $2`, id, pending).Scan(&secret)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	if step, ok := totpStep(code, secret, time.Now()); ok {
		// One statement, so that of two who give the same code at once only one is let through.
		tag, err := a.db.Exec(ctx,
			`update user_otp set last_used_step = $2 where user_id = $1 and secret = $3 and (last_used_step is null or last_used_step < $2)`,
			id, step, secret)
		return err == nil && tag.RowsAffected() == 1, err
	}
	if pending {
		return false, nil
	}
	tag, err := a.db.Exec(ctx, `update otp_recovery_codes set used = $3 where user_id = $1 and code_hash = $2 and used is null`,
		id, recoveryHash(code), time.Now().Unix())
	return err == nil && tag.RowsAffected() == 1, err
}

// finish takes a challenge's token and a code, and answers a login's token. errNoChallenge: the challenge
// was never given, has been used, or is too old. errTooManyTries: too many codes have been given for the
// user lately. errWrongCode: the code is not right, or has been used.
func (a *auth) finish(ctx context.Context, challenge, code string) (string, error) {
	stamp := time.Now().Unix()
	var row, id int64
	err := a.db.QueryRow(ctx,
		`select c.id, c.user_id from otp_challenges c join users u on u.id = c.user_id
		 where c.token_hash = $1 and c.used is null and c.expires > $2 and u.enabled`, tokenHash(challenge), stamp).Scan(&row, &id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errNoChallenge
	}
	if err != nil {
		return "", err
	}

	var on bool
	if err := a.db.QueryRow(ctx, `select exists (select 1 from user_otp where user_id = $1 and enabled is not null)`, id).Scan(&on); err != nil {
		return "", err
	}
	// Turned off since the challenge was given (which takes a login and a code): there is no second step left.
	if on {
		allowed, err := a.takeTry(ctx, id)
		if err != nil {
			return "", err
		}
		if !allowed {
			return "", errTooManyTries
		}
		good, err := a.checkCode(ctx, id, code, false)
		if err != nil {
			return "", err
		}
		if !good {
			return "", errWrongCode
		}
	}

	// The challenge is used up, in one statement: it gives one login.
	tag, err := a.db.Exec(ctx, `update otp_challenges set used = $2 where id = $1 and used is null`, row, stamp)
	if err != nil {
		return "", err
	}
	if tag.RowsAffected() != 1 {
		return "", errNoChallenge
	}
	if _, err := a.db.Exec(ctx, `update user_otp set tries = 0 where user_id = $1`, id); err != nil {
		return "", err
	}
	return a.newSession(ctx, id)
}

// otpSetup starts a second step for a user: a new secret, in place of any that was started and never
// confirmed. errOtpIsOn: they have one that is on, which is turned off first.
func (a *auth) otpSetup(ctx context.Context, id int64) (string, error) {
	secret := newTotpSecret()
	tag, err := a.db.Exec(ctx,
		`insert into user_otp (user_id, secret, created) values ($1, $2, $3)
		 on conflict (user_id) do update set secret = excluded.secret, created = excluded.created, last_used_step = null
		 where user_otp.enabled is null`, id, secret, time.Now().Unix())
	if err != nil {
		return "", err
	}
	if tag.RowsAffected() != 1 {
		return "", errOtpIsOn
	}
	return secret, nil
}

// otpEnable turns a started second step on, given the first code from the app, and answers the recovery
// codes: the only time they can be read.
func (a *auth) otpEnable(ctx context.Context, id int64, code string) ([]string, error) {
	var pending bool
	err := a.db.QueryRow(ctx, `select enabled is null from user_otp where user_id = $1`, id).Scan(&pending)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errOtpNotBegun
	}
	if err != nil {
		return nil, err
	}
	if !pending {
		return nil, errOtpIsOn
	}
	if allowed, err := a.takeTry(ctx, id); err != nil {
		return nil, err
	} else if !allowed {
		return nil, errTooManyTries
	}
	if good, err := a.checkCode(ctx, id, code, true); err != nil {
		return nil, err
	} else if !good {
		return nil, errWrongCode
	}

	stamp := time.Now().Unix()
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `update user_otp set enabled = $2, tries = 0 where user_id = $1 and enabled is null`, id, stamp)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, errOtpIsOn
	}
	if _, err := tx.Exec(ctx, `delete from otp_recovery_codes where user_id = $1`, id); err != nil {
		return nil, err
	}
	codes := make([]string, otpRecoveryCodes)
	for i := range codes {
		codes[i] = newRecoveryCode()
		if _, err := tx.Exec(ctx, `insert into otp_recovery_codes (user_id, code_hash, created) values ($1, $2, $3)`,
			id, recoveryHash(codes[i]), stamp); err != nil {
			return nil, err
		}
	}
	return codes, tx.Commit(ctx)
}

// otpOff takes a user's second step away, with its recovery codes and any challenge waiting on it.
func (a *auth) otpOff(ctx context.Context, id int64) error {
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	for _, statement := range []string{
		`delete from user_otp where user_id = $1`,
		`delete from otp_recovery_codes where user_id = $1`,
		`delete from otp_challenges where user_id = $1`,
	} {
		if _, err := tx.Exec(ctx, statement, id); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// otpDisable turns a user's second step off, given a code from the app or a recovery code.
func (a *auth) otpDisable(ctx context.Context, id int64, code string) error {
	if allowed, err := a.takeTry(ctx, id); err != nil {
		return err
	} else if !allowed {
		return errTooManyTries
	}
	if good, err := a.checkCode(ctx, id, code, false); err != nil {
		return err
	} else if !good {
		return errWrongCode
	}
	return a.otpOff(ctx, id)
}

// answerLogin sends what the first step of logging in answered: the login's token as text, or with 202
// the challenge that a code is to be sent with (see handleLoginOtp).
func answerLogin(w http.ResponseWriter, answer loginAnswer) {
	if answer.Challenge != "" {
		writeJSON(w, http.StatusAccepted, map[string]string{"challenge": answer.Challenge})
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	io.WriteString(w, answer.Token)
}

// handleLoginOtp is the second step: {"challenge", "code"} answers a login's token. 401: the challenge is
// no longer good, and logging in starts again. 400: the code is not right. 429: too many codes.
func (a *app) handleLoginOtp(w http.ResponseWriter, r *http.Request) {
	sent, ok := readObject(w, r, 1<<12)
	if !ok {
		return
	}
	if !a.links.allow("otp "+clientAddress(r), otpPerAddress, otpTriesWithin) {
		w.WriteHeader(http.StatusTooManyRequests)
		return
	}
	challenge, _ := sent["challenge"].(string)
	code, _ := sent["code"].(string)
	if challenge == "" || len(challenge) > 200 || len(code) > 100 {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	token, err := a.auth.finish(r.Context(), challenge, code)
	switch {
	case errors.Is(err, errNoChallenge):
		w.WriteHeader(http.StatusUnauthorized)
	case errors.Is(err, errTooManyTries):
		w.WriteHeader(http.StatusTooManyRequests)
	case errors.Is(err, errWrongCode):
		w.WriteHeader(http.StatusBadRequest)
	default:
		must(err)
		answerLogin(w, loginAnswer{Token: token})
	}
}

// handleMyOtp says whether the user has a second step, and how many recovery codes are left.
func (a *app) handleMyOtp(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	var on bool
	var left int
	must(a.db.QueryRow(r.Context(),
		`select exists (select 1 from user_otp where user_id = $1 and enabled is not null),
		        (select count(*) from otp_recovery_codes where user_id = $1 and used is null)`, who.ID).Scan(&on, &left))
	writeJSON(w, http.StatusOK, map[string]any{"on": on, "recoveryCodes": left})
}

// handleMyOtpSetup starts a second step: it answers the secret, as text to type into an app and as the
// QR code that an app reads. Nothing is on until a first code is given (see handleMyOtpEnable).
func (a *app) handleMyOtpSetup(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	secret, err := a.auth.otpSetup(ctx, who.ID)
	if errors.Is(err, errOtpIsOn) {
		w.WriteHeader(http.StatusConflict)
		return
	}
	must(err)

	var username string
	must(a.db.QueryRow(ctx, `select username from users where id = $1`, who.ID).Scan(&username))
	uri := otpauthURI(secret, username, a.site(ctx).Name)
	answer := map[string]any{"secret": secret, "uri": uri}
	if code, err := newQR(uri, -1); err == nil { // Too long for a code: the secret can still be typed.
		answer["qr"] = code.svg()
	}
	writeJSON(w, http.StatusOK, answer)
}

// handleMyOtpEnable turns the second step on, given {"code"} from the app, and answers the recovery codes.
func (a *app) handleMyOtpEnable(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	sent, ok := readObject(w, r, 1<<12)
	if !ok {
		return
	}
	code, _ := sent["code"].(string)
	codes, err := a.auth.otpEnable(r.Context(), who.ID, code)
	switch {
	case errors.Is(err, errOtpIsOn), errors.Is(err, errOtpNotBegun):
		w.WriteHeader(http.StatusConflict)
	case errors.Is(err, errTooManyTries):
		w.WriteHeader(http.StatusTooManyRequests)
	case errors.Is(err, errWrongCode):
		w.WriteHeader(http.StatusBadRequest)
	default:
		must(err)
		writeJSON(w, http.StatusOK, map[string]any{"recoveryCodes": codes})
	}
}

// handleMyOtpDisable turns the second step off, given {"code"}: one from the app, or a recovery code.
func (a *app) handleMyOtpDisable(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	sent, ok := readObject(w, r, 1<<12)
	if !ok {
		return
	}
	code, _ := sent["code"].(string)
	if len(code) > 100 {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	err := a.auth.otpDisable(r.Context(), who.ID, code)
	switch {
	case errors.Is(err, errTooManyTries):
		w.WriteHeader(http.StatusTooManyRequests)
	case errors.Is(err, errWrongCode):
		w.WriteHeader(http.StatusBadRequest)
	default:
		must(err)
		w.WriteHeader(http.StatusNoContent)
	}
}
