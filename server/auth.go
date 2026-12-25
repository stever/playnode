package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/http"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Logins. Someone who logs in is given a token, which their browser sends with each request. Only the
// token's hash is kept. A login that has not been used for a long while is no longer good.

const (
	sessionGoodFor   = 90 * 24 * 3600 // Seconds since it was last used.
	sessionTouchedIn = 3600           // When it was last used is written down no more often than this.
	loginTries       = 10             // Wrong passwords for one address before it must wait.
	loginTriesWithin = 10 * time.Minute
)

type user struct {
	ID     int64
	Handle *string
	Name   *string // The name they are shown by, if they have given one.
	Public bool    // Whether their profile is public.
	Roles  []string
}

func (u *user) has(role string) bool {
	if u == nil {
		return false
	}
	for _, other := range u.Roles {
		if other == role {
			return true
		}
	}
	return false
}

// idOf is the user's number, or 0 for nobody: no user has that.
func idOf(u *user) int64 {
	if u == nil {
		return 0
	}
	return u.ID
}

type auth struct {
	db *pgxpool.Pool

	mu     sync.Mutex
	failed map[string][]time.Time // Address to when wrong passwords were given for it.

	hashing chan struct{} // A place in it is held while a password is checked: only so many at once.
}

func newAuth(db *pgxpool.Pool) *auth {
	return &auth{db: db, failed: map[string][]time.Time{}, hashing: make(chan struct{}, max(2, runtime.NumCPU()/2))}
}

func tokenHash(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func splitRoles(roles string) []string {
	out := []string{}
	for _, role := range strings.Split(roles, ",") {
		if role != "" {
			out = append(out, role)
		}
	}
	return out
}

func bearer(r *http.Request) string {
	header := r.Header.Get("Authorization")
	if !strings.HasPrefix(header, "Bearer ") || len(header) > 512 {
		return ""
	}
	return header[len("Bearer "):]
}

// who answers the user a request is from, or nil if it carries no login that is good.
func (a *auth) who(ctx context.Context, r *http.Request) (*user, error) {
	return a.whoByToken(ctx, bearer(r))
}

func (a *auth) whoByToken(ctx context.Context, token string) (*user, error) {
	if token == "" {
		return nil, nil
	}

	var who user
	var name, roles string
	var session, lastUsed int64
	err := a.db.QueryRow(ctx,
		`select u.id, u.handle, u.display_name, u.public, u.roles, s.id, s.last_used
		 from sessions s join users u on u.id = s.user_id
		 where s.token_hash = $1 and u.enabled`, tokenHash(token)).
		Scan(&who.ID, &who.Handle, &name, &who.Public, &roles, &session, &lastUsed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	now := time.Now().Unix()
	if now-lastUsed > sessionGoodFor {
		a.db.Exec(ctx, `delete from sessions where id = $1`, session)
		return nil, nil
	}
	if now-lastUsed > sessionTouchedIn {
		a.db.Exec(ctx, `update sessions set last_used = $2 where id = $1`, session, now)
	}

	if name != "" {
		who.Name = &name
	}
	who.Roles = splitRoles(roles)
	return &who, nil
}

var errTooManyTries = errors.New("too many tries")

// login answers a login for the user with this address and password (or a challenge, where they have a
// second step: see otp.go), or nothing if they are not right.
func (a *auth) login(ctx context.Context, username, password string) (loginAnswer, error) {
	key := strings.ToLower(strings.TrimSpace(username))
	now := time.Now()

	// A try is counted before the password is looked at, so that many sent at once are each counted. One
	// that turns out right is taken off again.
	a.mu.Lock()
	if len(a.failed) > 100000 { // Not without end: names with nothing recent go, and the rest stay.
		for name, tries := range a.failed {
			if len(tries) == 0 || now.Sub(tries[len(tries)-1]) >= loginTriesWithin {
				delete(a.failed, name)
			}
		}
	}
	recent := a.failed[key][:0]
	for _, at := range a.failed[key] {
		if now.Sub(at) < loginTriesWithin {
			recent = append(recent, at)
		}
	}
	blocked := len(recent) >= loginTries
	if !blocked {
		recent = append(recent, now)
	}
	a.failed[key] = recent
	a.mu.Unlock()
	if blocked {
		return loginAnswer{}, errTooManyTries
	}

	// Checking a password is slow on purpose. Only so many are checked at once, and a try that cannot be
	// started soon is turned away, so that a flood of them does not take the whole machine.
	select {
	case a.hashing <- struct{}{}:
		defer func() { <-a.hashing }()
	case <-time.After(3 * time.Second):
		return loginAnswer{}, errTooManyTries
	case <-ctx.Done():
		return loginAnswer{}, ctx.Err()
	}

	var id int64
	var stored string
	err := a.db.QueryRow(ctx, `select id, password from users where username = $1 and enabled`, username).Scan(&id, &stored)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return loginAnswer{}, err
	}
	// Checked even when there is no such user, so that the answer takes as long either way.
	// And when the user has no password, as most have not: they log in by a link.
	found := err == nil && stored != ""
	if !found {
		stored = noPassword
	}
	if !checkPassword(password, stored) || !found {
		return loginAnswer{}, nil
	}

	// Right: this one was not a failed try.
	a.mu.Lock()
	if tries := a.failed[key]; len(tries) > 0 {
		a.failed[key] = tries[:len(tries)-1]
	}
	a.mu.Unlock()
	return a.begin(ctx, id)
}

// newSession is a new login for a user: its token.
func (a *auth) newSession(ctx context.Context, id int64) (string, error) {
	bytes := make([]byte, 36)
	rand.Read(bytes)
	token := base64.RawURLEncoding.EncodeToString(bytes)
	stamp := time.Now().Unix()
	if _, err := a.db.Exec(ctx, `insert into sessions (token_hash, user_id, created, last_used) values ($1, $2, $3, $3)`,
		tokenHash(token), id, stamp); err != nil {
		return "", err
	}
	return token, nil
}

func (a *auth) logout(ctx context.Context, token string) error {
	_, err := a.db.Exec(ctx, `delete from sessions where token_hash = $1`, tokenHash(token))
	return err
}
