package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"log"
	"net/mail"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// The player's own name. A site gives itself a name in its settings.
const playerName = "Playnode"

// playerMark follows the player's name where the page credits it. "Playnode" is a registered trade mark (see
// TRADEMARKS.md). A changed version that is passed on takes a name of its own above and empties this.
const playerMark = "®"

// playerSite is the player's own website.
const playerSite = "https://playnode.net"

// playerSource is where the player's source code is published.
const playerSource = "https://github.com/stever/playnode"

type config struct {
	listen    string // The address to listen on.
	database  string // The PostgreSQL connection string.
	playerDir string // The top of the player: where static/, src/ and package.json are.
	version   string // The player's version: the release in package.json, or the build that PLAYNODE_BUILD names.

	siteURL string       // The site's address as its visitors know it, with no slash at its end: login links start with it.
	source  string       // Where the page's "source code" link goes: the player's repository, or /source here.
	signup  bool         // Whether an address with no user gets one by logging in.
	mail    mailSettings // How login links are sent (see links.go).

	policyOff     bool   // CSP=off: pages are sent with no content security policy of their own.
	policySources string // CSP_SOURCES: other sites that pages may load from and connect to.
}

func readEnvFile(name string) {
	// KEY=VALUE lines of a file. What is already set stays.
	file, err := os.Open(name)
	if err != nil {
		return
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, found := strings.Cut(line, "=")
		if found && os.Getenv(strings.TrimSpace(key)) == "" {
			os.Setenv(strings.TrimSpace(key), strings.TrimSpace(value))
		}
	}
}

func env(name, otherwise string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return otherwise
}

// readConfig takes the settings from the environment, and from a file .env here or at the top of the
// player. It is run from the top of the player or from the server's folder in it.
func readConfig() (config, error) {
	var cfg config
	readEnvFile(".env")

	cfg.playerDir = os.Getenv("PLAYER_DIR")
	if cfg.playerDir == "" {
		cfg.playerDir = "."
		if _, err := os.Stat("package.json"); err != nil {
			cfg.playerDir = ".."
		}
	}
	readEnvFile(filepath.Join(cfg.playerDir, ".env"))
	readEnvFile(filepath.Join(cfg.playerDir, "server", ".env"))

	data, err := os.ReadFile(filepath.Join(cfg.playerDir, "package.json"))
	if err != nil {
		return cfg, errors.New("the player's files are not here: run this from the top of the player, or set PLAYER_DIR")
	}
	var pkg struct {
		Version string `json:"version"`
	}
	json.Unmarshal(data, &pkg)
	cfg.version = pkg.Version
	// A build between releases says which it is (see the Dockerfile).
	if build := strings.TrimPrefix(os.Getenv("PLAYNODE_BUILD"), "v"); build != "" {
		cfg.version = build
	}

	cfg.listen = env("LISTEN", "127.0.0.1:8080")
	cfg.database = os.Getenv("DATABASE_URL")
	if cfg.database == "" {
		return cfg, errors.New("DATABASE_URL is not set")
	}

	cfg.siteURL = strings.TrimRight(os.Getenv("SITE_URL"), "/")
	clientAddressHeader = strings.TrimSpace(os.Getenv("CLIENT_ADDRESS_HEADER"))

	// The licence asks that the source code of what runs here is offered to the site's visitors. A site that
	// runs the player as it is published points at its repository. One that runs code of its own points at
	// where that is published, or at /source, which is this site handing out the code it runs from.
	cfg.source = env("SOURCE_URL", playerSource)
	if !strings.HasPrefix(cfg.source, "https://") && !strings.HasPrefix(cfg.source, "http://") && cfg.source != "/source" {
		return cfg, fmt.Errorf("SOURCE_URL is an address that starts with https://, or /source: not %q", cfg.source)
	}
	if cfg.siteURL == "" {
		// As it is reached on this machine.
		cfg.siteURL = "http://" + strings.Replace(cfg.listen, "0.0.0.0", "127.0.0.1", 1)
	}
	switch policy := strings.ToLower(env("CSP", "on")); policy {
	case "on", "off":
		cfg.policyOff = policy == "off"
	default:
		return cfg, errors.New("CSP is neither on nor off")
	}
	for _, source := range strings.Fields(os.Getenv("CSP_SOURCES")) {
		if !policySource.MatchString(source) {
			return cfg, errors.New("CSP_SOURCES: " + source + " is not a site's address, such as https://stats.example or https://*.example")
		}
		cfg.policySources += " " + source
	}
	switch signup := strings.ToLower(env("SIGNUP", "open")); signup {
	case "open", "closed":
		cfg.signup = signup == "open"
	default:
		return cfg, errors.New("SIGNUP is neither open nor closed")
	}
	cfg.mail = mailSettings{
		host:     os.Getenv("SMTP_HOST"),
		port:     env("SMTP_PORT", "465"),
		username: os.Getenv("SMTP_USERNAME"),
		password: os.Getenv("SMTP_PASSWORD"),
		from:     env("SMTP_FROM", os.Getenv("SMTP_USERNAME")),
	}
	if cfg.mail.set() {
		if _, err := mail.ParseAddress(cfg.mail.from); err != nil {
			return cfg, errors.New("SMTP_FROM (or SMTP_USERNAME) must be an address that mail is sent from")
		}
	}
	return cfg, nil
}

// What the site calls itself and says about itself: the one row of site_settings.
type site struct {
	Name     string        // For page titles and the default logo. The player's own name if the site gives none.
	Intro    string        // A line of text above the track list.
	HeadHTML template.HTML // HTML added to every page, for icons and analytics.
	BodyHTML template.HTML
	Theme    string // The key of the theme it wears, or "default" for the player's own look.
	ThemeCSS string // That theme's stylesheet, loaded after the player's own; "" for the default.

	OfferDefault bool // Whether users may choose the player's default look for themselves.

	ownName string // The name as the site gives it, which may be none.
}

// site is the site's settings. They are on every page, so they are believed for a few seconds without
// asking the database, and forgotten by the server that changes them.
func (a *app) site(ctx context.Context) site {
	out := a.siteSettings(ctx)
	if out.Name = out.ownName; out.Name == "" {
		out.Name = playerName
	}
	if out.ThemeCSS = a.themeHref(ctx, out.Theme); out.ThemeCSS == "" {
		out.Theme = "default"
	}
	return out
}

// siteSettings is the site's row, read at most every few seconds. The lock is let go however it ends. The
// read is not on the request's own clock, so a visitor who leaves at once does not cost the next one their
// page; and where it fails, what was last read is kept.
func (a *app) siteSettings(ctx context.Context) site {
	a.siteMu.Lock()
	defer a.siteMu.Unlock()
	if a.siteKept == nil || time.Since(a.siteRead) > siteGoodFor {
		read := &site{}
		var head, body string
		var theme *string
		asked, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		err := a.db.QueryRow(asked, `select name, intro, head_html, body_html, theme, offer_default from site_settings`).Scan(&read.ownName, &read.Intro, &head, &body, &theme, &read.OfferDefault)
		cancel()
		switch {
		case err == nil:
			read.HeadHTML, read.BodyHTML = template.HTML(head), template.HTML(body)
			if theme != nil {
				read.Theme = *theme
			}
			a.siteKept, a.siteRead = read, time.Now()
		case a.siteKept == nil:
			panic(err)
		default:
			log.Printf("error: the site's settings could not be read, and the last read is kept: %v", err)
			a.siteRead = time.Now().Add(time.Second - siteGoodFor) // Asked again in a second.
		}
	}
	return *a.siteKept
}

func (a *app) forgetSite() {
	a.siteMu.Lock()
	a.siteKept = nil
	a.siteMu.Unlock()
}
