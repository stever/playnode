package main

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"net/mail"
	"net/smtp"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
)

// Logging in by a link. Someone gives their email address and is sent a link, which is good once and for a
// short while. Following it logs them in, and makes their user the first time (unless the site is closed to
// new users). Nothing in the answer to asking for a link says whether the address has an account.
//
// The link opens the player's page, which sends the link's token back in a POST: a mail program that
// fetches the links of a message to look at them does not use the link up.

const (
	linkGoodFor      = 15 * time.Minute
	linksPerEmail    = 3 // Links asked for one address, within linksWithin.
	linksPerAddress  = 20
	linksWithin      = 15 * time.Minute
	linksPerHour     = 300 // Of the whole site: what an hour may cost the mail account.
	newLinksPerHour  = 100 // Of those, how many may go to addresses that have no account yet.
	verifiesPerAddrs = 30  // Tokens tried from one address, within linksWithin.
	passwordsPerAddr = 30  // Passwords tried from one address, within linksWithin.
)

// limiter counts what happened lately under a name, and says when it is too much.
type limiter struct {
	mu   sync.Mutex
	hits map[string][]time.Time
}

// The longest that anything is counted over. A name not heard of for this long can be forgotten.
const limiterRemembers = time.Hour

func (l *limiter) allow(key string, most int, within time.Duration) bool {
	return l.count(key, most, within, true)
}

// spent says whether a name has had its fill, without counting anything.
func (l *limiter) spent(key string, most int, within time.Duration) bool {
	return !l.count(key, most-1, within, false)
}

// count answers whether one more is within the limit, and counts it if it is and if asked to. One that is
// refused is not counted: being refused does not put off the time when the next is allowed.
func (l *limiter) count(key string, most int, within time.Duration, add bool) bool {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.hits == nil {
		l.hits = map[string][]time.Time{}
	}
	if len(l.hits) > 100000 { // Not without end: names not heard of lately go, and the rest stay as they are.
		for name, hits := range l.hits {
			if len(hits) == 0 || now.Sub(hits[len(hits)-1]) > limiterRemembers {
				delete(l.hits, name)
			}
		}
		if len(l.hits) > 100000 {
			// Still too many, all of them recent: a flood. The site-wide counts are kept.
			kept := map[string][]time.Time{}
			for name, hits := range l.hits {
				if strings.HasPrefix(name, "all") {
					kept[name] = hits
				}
			}
			l.hits = kept
		}
	}
	recent := l.hits[key][:0]
	for _, at := range l.hits[key] {
		if now.Sub(at) < within {
			recent = append(recent, at)
		}
	}
	allowed := len(recent) < most
	if allowed && add {
		recent = append(recent, now)
	}
	if len(recent) == 0 {
		delete(l.hits, key)
	} else {
		l.hits[key] = recent
	}
	return allowed
}

// mailSettings is how mail is sent. With no host nothing is sent, and each link is written to the log.
type mailSettings struct {
	host, port, username, password string
	from                           string // "Name <address>", or an address.

	roots *x509.CertPool // Whose certificates are believed, where it is not the machine's own list: for tests.
}

// The connection is private from its first byte on port 465. On any other port it starts plain and is made
// private (STARTTLS) before anything is said over it.
func (m mailSettings) privateFromStart() bool { return m.port == "465" }

func (m mailSettings) set() bool { return m.host != "" }

// clientAddressHeader names a header in which the proxy in front gives the visitor's own address
// (CLIENT_ADDRESS_HEADER: "CF-Connecting-IP" behind Cloudflare, say). Empty, X-Forwarded-For is read.
var clientAddressHeader string

// clientAddress is where a request came from, as limits count it. Behind a proxy on this machine or network
// it is what the proxy says: the named header, or else the last address of X-Forwarded-For, which is the
// one the nearest proxy saw. A proxy is only believed if it is on this machine or a private network: what
// the header says is whatever a visitor likes if they can reach the server without going through it.
func clientAddress(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if ip := net.ParseIP(host); ip != nil && (ip.IsLoopback() || ip.IsPrivate()) {
		if clientAddressHeader != "" {
			if named := strings.TrimSpace(r.Header.Get(clientAddressHeader)); net.ParseIP(named) != nil {
				host = named
			}
		} else {
			// A header may be sent more than once: together they are one list.
			forwarded := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
			if last := strings.TrimSpace(forwarded[len(forwarded)-1]); net.ParseIP(last) != nil {
				host = last
			}
		}
	}
	// One customer has a whole /64 of IPv6 addresses, so they are counted as one.
	if ip := net.ParseIP(host); ip != nil && ip.To4() == nil {
		return ip.Mask(net.CIDRMask(64, 128)).String() + "/64"
	}
	return host
}

// emailOf is an address as it is kept, in small letters, or "" if it is not one.
func emailOf(text string) string {
	text = strings.ToLower(strings.TrimSpace(text))
	if len(text) > 254 || strings.ContainsAny(text, " \t\r\n<>,;\"") {
		return ""
	}
	parsed, err := mail.ParseAddress(text)
	if err != nil || parsed.Address != text {
		return ""
	}
	at := strings.LastIndex(text, "@")
	if at < 1 || !strings.Contains(text[at+1:], ".") {
		return ""
	}
	return text
}

var errNoSuchLink = errors.New("no such link")

// newLink keeps a new link for an address and answers its token. Earlier links for the address stop working.
func (a *auth) newLink(ctx context.Context, email string) (string, error) {
	bytes := make([]byte, 32)
	rand.Read(bytes)
	token := base64.RawURLEncoding.EncodeToString(bytes)
	stamp := time.Now().Unix()

	tx, err := a.db.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	// Old ones are not kept for ever.
	if _, err := tx.Exec(ctx, `delete from login_links where expires < $1`, stamp-24*3600); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `update login_links set used = $2 where email = $1 and used is null`, email, stamp); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `insert into login_links (token_hash, email, created, expires) values ($1, $2, $3, $4)`,
		tokenHash(token), email, stamp, stamp+int64(linkGoodFor/time.Second)); err != nil {
		return "", err
	}
	return token, tx.Commit(ctx)
}

// hasUser says whether an address has a user who may log in, and whether it has one at all.
func (a *auth) hasUser(ctx context.Context, email string) (enabled, exists bool, err error) {
	err = a.db.QueryRow(ctx, `select enabled from users where lower(username) = $1 order by id limit 1`, email).Scan(&enabled)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, false, nil
	}
	return enabled, err == nil, err
}

// followLink uses a link up and answers a new login for its address (or a challenge, where its user has a
// second step: see otp.go), making the user if there is none and the site takes new users. errNoSuchLink: it was never given, has been used, or is too old.
func (a *auth) followLink(ctx context.Context, token string, takeNew bool) (loginAnswer, error) {
	stamp := time.Now().Unix()
	var email string
	// One statement, so that of two who follow the same link at once only one gets in.
	err := a.db.QueryRow(ctx, `update login_links set used = $2 where token_hash = $1 and used is null and expires > $2 returning email`,
		tokenHash(token), stamp).Scan(&email)
	if errors.Is(err, pgx.ErrNoRows) {
		return loginAnswer{}, errNoSuchLink
	}
	if err != nil {
		return loginAnswer{}, err
	}

	var id int64
	var enabled bool
	err = a.db.QueryRow(ctx, `select id, enabled from users where lower(username) = $1 order by id limit 1`, email).Scan(&id, &enabled)
	if errors.Is(err, pgx.ErrNoRows) {
		if !takeNew {
			return loginAnswer{}, errNoSuchLink
		}
		enabled = true
		err = a.db.QueryRow(ctx, `insert into users (username, password, date_created) values ($1, '', $2) returning id`, email, stamp).Scan(&id)
		if err == nil {
			log.Printf("a new user: number %d", id)
		}
	}
	if err != nil {
		return loginAnswer{}, err
	}
	if !enabled {
		return loginAnswer{}, errNoSuchLink
	}
	return a.begin(ctx, id)
}

// send sends one message of plain text.
func (m mailSettings) send(to, subject, text string) error {
	from, err := mail.ParseAddress(m.from)
	if err != nil {
		return fmt.Errorf("SMTP_FROM is not an address: %w", err)
	}
	server := net.JoinHostPort(m.host, m.port)
	dialer := &net.Dialer{Timeout: 15 * time.Second}

	var conn net.Conn
	if m.privateFromStart() {
		conn, err = tls.DialWithDialer(dialer, "tcp", server, &tls.Config{ServerName: m.host, RootCAs: m.roots})
	} else {
		conn, err = dialer.Dial("tcp", server)
	}
	if err != nil {
		return err
	}
	conn.SetDeadline(time.Now().Add(45 * time.Second))
	client, err := smtp.NewClient(conn, m.host)
	if err != nil {
		conn.Close()
		return err
	}
	defer client.Close()

	// Say who is sending: the domain the mail is from. Left to itself the client says "localhost", which a
	// receiving server's spam filter reads in the message's Received line and counts against it.
	if err := client.Hello(from.Address[strings.LastIndex(from.Address, "@")+1:]); err != nil {
		return err
	}

	if !m.privateFromStart() {
		if ok, _ := client.Extension("STARTTLS"); !ok {
			return errors.New("the mail server does not offer STARTTLS")
		}
		if err := client.StartTLS(&tls.Config{ServerName: m.host, RootCAs: m.roots}); err != nil {
			return err
		}
	}
	if m.username != "" {
		if err := client.Auth(smtp.PlainAuth("", m.username, m.password, m.host)); err != nil {
			return err
		}
	}
	if err := client.Mail(from.Address); err != nil {
		return err
	}
	if err := client.Rcpt(to); err != nil {
		return err
	}
	body, err := client.Data()
	if err != nil {
		return err
	}

	id := make([]byte, 12)
	rand.Read(id)
	domain := from.Address[strings.LastIndex(from.Address, "@")+1:]
	headers := []string{
		"From: " + from.String(),
		"To: " + to,
		"Subject: " + mime.QEncoding.Encode("utf-8", subject),
		"Date: " + time.Now().Format(time.RFC1123Z),
		"Message-ID: <" + base64.RawURLEncoding.EncodeToString(id) + "@" + domain + ">",
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=utf-8",
		"Content-Transfer-Encoding: 8bit",
		"Auto-Submitted: auto-generated",
	}
	message := strings.Join(headers, "\r\n") + "\r\n\r\n" + strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\n", "\r\n") + "\r\n"
	if _, err := io.WriteString(body, message); err != nil {
		return err
	}
	if err := body.Close(); err != nil {
		return err
	}
	return client.Quit()
}

// sendLink sends an address its link, or writes it to the log where no mail is set up.
func (a *app) sendLink(ctx context.Context, email, token string) {
	// This runs by itself, after the answer: nothing thrown here may take the server down with it.
	defer func() {
		if thrown := recover(); thrown != nil {
			log.Printf("error: a login link could not be sent: %v", thrown)
		}
	}()
	link := a.cfg.siteURL + "/login/verify?token=" + url.QueryEscape(token)
	if a.linkSent != nil { // For the tests.
		a.linkSent(email, link)
	}
	if !a.cfg.mail.set() {
		log.Printf("mail is not set up (SMTP_HOST); the login link for %s: %s", email, link)
		return
	}
	name := a.site(ctx).Name
	text := "Follow this link to log in to " + name + ":\n\n" + link + "\n\n" +
		fmt.Sprintf("The link works once, and for %d minutes. ", int(linkGoodFor/time.Minute)) +
		"If you did not ask for it, you can ignore this message: nobody can log in without the link.\n"
	if err := a.cfg.mail.send(email, "Log in to "+name, text); err != nil {
		log.Printf("error: a login link could not be sent: %v", err)
	}
}

// handleLoginEmail takes an address and sends it a link. The answer is the same whether or not the address
// has an account, and whether or not a message was sent.
func (a *app) handleLoginEmail(w http.ResponseWriter, r *http.Request) {
	sent, ok := readObject(w, r, 1<<12)
	if !ok {
		return
	}
	given, _ := sent["email"].(string)
	email := emailOf(given)
	if email == "" {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	// The site's own budget says no to everyone alike once it is spent, and is spent only by mail that is
	// sent (below): asking for addresses that get no mail costs nobody else their login.
	if !a.links.allow("address "+clientAddress(r), linksPerAddress, linksWithin) ||
		!a.links.allow("email "+email, linksPerEmail, linksWithin) ||
		a.links.spent("all", linksPerHour, time.Hour) {
		w.WriteHeader(http.StatusTooManyRequests)
		return
	}

	ctx := r.Context()
	enabled, exists, err := a.auth.hasUser(ctx, email)
	must(err)
	send := exists && enabled
	if !exists && a.cfg.signup {
		// Mail to addresses with no account is the smaller part of the budget, so that a flood of made-up
		// addresses leaves the people who have accounts able to log in. Nothing in the answer says so.
		send = a.links.allow("all new", newLinksPerHour, time.Hour)
	}
	if send && a.links.allow("all", linksPerHour, time.Hour) {
		token := must1(a.auth.newLink(ctx, email))
		// Sent after the answer, so that how long the answer takes says nothing either.
		go a.sendLink(context.WithoutCancel(ctx), email, token)
	}
	w.WriteHeader(http.StatusAccepted)
}

// handleLoginVerify takes a link's token and answers a login's token, as logging in with a password does:
// or, with 202, a challenge, where the user has a second step.
func (a *app) handleLoginVerify(w http.ResponseWriter, r *http.Request) {
	sent, ok := readObject(w, r, 1<<12)
	if !ok {
		return
	}
	if !a.links.allow("verify "+clientAddress(r), verifiesPerAddrs, linksWithin) {
		w.WriteHeader(http.StatusTooManyRequests)
		return
	}
	given, _ := sent["token"].(string)
	if given == "" || len(given) > 200 {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	answer, err := a.auth.followLink(r.Context(), given, a.cfg.signup)
	if errors.Is(err, errNoSuchLink) {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	must(err)
	answerLogin(w, answer)
}
