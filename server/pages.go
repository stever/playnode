package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// The pages, and the files that the pages ask for. The player is one page, which works out what to show
// from the address; the server says only whether there is anything at an address.

//go:embed templates/*.html
var templateFiles embed.FS

func loadPages() *template.Template {
	return template.Must(template.ParseFS(templateFiles, "templates/*.html"))
}

// page writes a page of the site, with the site's name and theme, and the player's name for the source link.
func (a *app) page(w http.ResponseWriter, r *http.Request, name string, status int) {
	site := a.site(r.Context())
	// What the page may load and run (see policy.go). Its own scripts, and the site's, carry the nonce.
	nonce := newNonce()
	site.HeadHTML, site.BodyHTML = withNonce(site.HeadHTML, nonce), withNonce(site.BodyHTML, nonce)
	data := must1(json.Marshal(map[string]any{
		"name":     site.Name,
		"intro":    site.Intro,
		"theme":    site.Theme,
		"themeCss": site.ThemeCSS,
		"signup":   a.cfg.signup, // Whether logging in with a new address makes an account.
		"player":   map[string]string{"name": playerName, "mark": playerMark, "version": a.cfg.version, "source": a.cfg.source, "site": playerSite},
	}))
	var out bytes.Buffer
	must(a.pages.ExecuteTemplate(&out, name, map[string]any{"Site": site, "PageData": template.JS(data), "Nonce": nonce}))
	w.Header().Set("Content-Security-Policy", a.cfg.pagePolicy(nonce))
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	w.Write(out.Bytes())
}

// Files are served, and folders are not listed.
type filesOnly struct{ http.FileSystem }

func (f filesOnly) Open(name string) (http.File, error) {
	file, err := f.FileSystem.Open(name)
	if err != nil {
		return nil, err
	}
	if info, err := file.Stat(); err != nil || info.IsDir() {
		file.Close()
		return nil, fs.ErrNotExist
	}
	return file, nil
}

// files serves a folder under the start of an address. The browser is told to ask each time whether a file
// it has kept is still the current one (it is sent again only if it has changed): without that it goes on
// using an old copy of the page's code, a synth or a track for a while after it has been replaced.
func files(prefix, folder string, current bool) http.Handler {
	server := http.StripPrefix(prefix, http.FileServer(filesOnly{http.Dir(folder)}))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if current {
			w.Header().Set("Cache-Control", "no-cache")
		}
		server.ServeHTTP(w, r)
	})
}

// The addresses that are the player's page whatever is asked.
var pagesAlways = set("/", "/login", "/login/verify", "/account", "/settings", "/mix", "/moderation", "/admin", "/admin/head", "/admin/body", "/admin/themes")

// handleOther answers what no other handler does: the pages that are reached by a name.
func (a *app) handleOther(w http.ResponseWriter, r *http.Request) {
	notFound := func() { a.page(w, r, "404.html", http.StatusNotFound) }
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		notFound()
		return
	}
	ctx := r.Context()
	path := r.URL.Path
	if pagesAlways[path] || (strings.HasPrefix(path, "/admin/themes/") && themeKeyShape.MatchString(strings.TrimPrefix(path, "/admin/themes/"))) {
		a.page(w, r, "index.html", http.StatusOK)
		return
	}
	parts := strings.Split(strings.Trim(path, "/"), "/")
	for _, part := range parts {
		if part == "" {
			notFound()
			return
		}
	}
	first := parts[0]

	switch {
	case path == "/browserconfig.xml":
		// This favicon file is fixed to the root. It belongs to the site's theme.
		found := a.themeFile(ctx, a.site(ctx).Theme, "favicon/browserconfig.xml")
		if found == nil {
			notFound()
			return
		}
		a.serveStored(w, r, found, path, "no-cache")

	case first == "u" && len(parts) == 2:
		// Where profiles used to be. Only to what could be a handle: anything else could be made to lead
		// off the site ("/\\other.example" is another site to a browser).
		if !handlePattern.MatchString(parts[1]) {
			notFound()
			return
		}
		http.Redirect(w, r, "/"+parts[1], http.StatusMovedPermanently)

	// The page of a remix whose user has no handle, and where every remix's page used to be; a recorded
	// mix; a room. Whether it may be seen is decided when the page asks for it.
	case first == "remix" && (len(parts) == 2 || (len(parts) == 3 && (parts[2] == "project" || parts[2] == "about"))),
		(first == "mixes" || first == "rooms") && len(parts) == 2:
		a.page(w, r, "index.html", http.StatusOK)

	case len(parts) == 1:
		// A track, or the profile of the user with this handle.
		if a.hasTrack(ctx, first) || a.hasHandle(ctx, first) {
			a.page(w, r, "index.html", http.StatusOK)
		} else {
			notFound()
		}

	case len(parts) == 2 && parts[1] == "feed.xml":
		a.handleProfileFeed(w, r, first)

	case len(parts) == 2:
		// A remix, under its user's handle; or a page under a track or a handle: /<track>/project,
		// /<handle>/followers.
		if (!reserved[first] && a.hasHandle(ctx, first)) || ((parts[1] == "project" || parts[1] == "about") && a.hasTrack(ctx, first)) {
			a.page(w, r, "index.html", http.StatusOK)
		} else {
			notFound()
		}

	case len(parts) == 3 && (parts[2] == "project" || parts[2] == "about"):
		// The page where a remix is played and changed.
		if !reserved[first] && a.hasHandle(ctx, first) {
			a.page(w, r, "index.html", http.StatusOK)
		} else {
			notFound()
		}

	default:
		notFound()
	}
}

var xmlEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")
var xmlAttribute = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")

// handleProfileFeed is a feed (Atom) of the remixes that a user has made public, the latest first, for
// following them from outside the site. Only if their profile is public.
func (a *app) handleProfileFeed(w http.ResponseWriter, r *http.Request, handle string) {
	ctx := r.Context()
	p := a.profileUser(ctx, handle, 0)
	if p == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	base := a.cfg.siteURL // The site's own address, not whatever the request says it asked for.
	here := base + "/" + xmlAttribute.Replace(*p.Handle)
	name := shownName(p.DisplayName, p.Handle)
	stamp := func(seconds int64) string { return time.Unix(seconds, 0).UTC().Format("2006-01-02T15:04:05Z") }

	rows := must1(a.db.Query(ctx, `select `+remixColumns+` from remixes r where r.user_id = $1 and r.public order by r.published desc nulls last limit 50`, p.ID))
	var list []remix
	var updated int64
	for rows.Next() {
		x := must1(scanRemix(rows))
		updated = max(updated, x.Updated)
		list = append(list, x)
	}
	must(rows.Err())

	lines := []string{
		`<?xml version="1.0" encoding="utf-8"?>`,
		`<feed xmlns="http://www.w3.org/2005/Atom">`,
		"<title>" + xmlEscaper.Replace(name+" on "+a.site(ctx).Name) + "</title>",
		`<link rel="self" type="application/atom+xml" href="` + here + `/feed.xml"/>`,
		`<link rel="alternate" type="text/html" href="` + here + `"/>`,
		"<id>" + here + "</id>",
		"<updated>" + stamp(updated) + "</updated>",
		"<author><name>" + xmlEscaper.Replace(name) + "</name><uri>" + here + "</uri></author>",
	}
	if p.Bio != "" {
		lines = append(lines, "<subtitle>"+xmlEscaper.Replace(p.Bio)+"</subtitle>")
	}
	for _, x := range list {
		licence := describeLicence(x.Licence)
		published := x.Created
		if x.Published != nil && *x.Published != 0 {
			published = *x.Published
		}
		slug := ""
		if x.Slug != nil {
			slug = *x.Slug
		}
		lines = append(lines,
			"<entry>",
			"<title>"+xmlEscaper.Replace(x.Title)+"</title>",
			`<link rel="alternate" type="text/html" href="`+here+"/"+xmlAttribute.Replace(slug)+`"/>`,
			// The key never changes, as the address may.
			"<id>"+base+"/remix/"+x.Key+"</id>",
			"<published>"+stamp(published)+"</published>",
			"<updated>"+stamp(x.Updated)+"</updated>",
			"<summary>"+xmlEscaper.Replace(feedSummary(&x))+"</summary>",
			"<rights>"+xmlEscaper.Replace(licence.Name)+"</rights>",
		)
		if licence.URL != nil {
			lines = append(lines, `<link rel="license" href="`+xmlAttribute.Replace(*licence.URL)+`"/>`)
		}
		lines = append(lines, "</entry>")
	}
	lines = append(lines, "</feed>")

	w.Header().Set("Content-Type", "application/atom+xml")
	io.WriteString(w, strings.Join(lines, "\n")+"\n")
}

// The files that make up the player's source code, which anyone using a site that runs it may download.
// Nothing of a site is in this list: its tracks, theme and database are elsewhere.
var sourceFiles = []string{
	"LICENSE", "TRADEMARKS.md", "README.md", ".env.example", "server", "src", "style", "static/theme", "static/synthdefs", "tests",
	"package.json", "package-lock.json", "webpack.config.js", "copy-engine.js", "Dockerfile", "docker-compose.yaml",
}

// handleSource is the player's source code, as it is running here, for anyone who uses the site. The
// player's licence (AGPL-3.0-or-later, which is also the licence of the synth engine it plays through) asks
// for this. It is put together from the files that the server was built from and serves.
func (a *app) handleSource(w http.ResponseWriter, r *http.Request) {
	folder := strings.ToLower(playerName) + "-" + a.cfg.version
	a.sourceOnce.Do(func() {
		var out bytes.Buffer
		zipped := gzip.NewWriter(&out)
		archive := tar.NewWriter(zipped)
		for _, name := range sourceFiles {
			err := filepath.WalkDir(filepath.Join(a.cfg.playerDir, name), func(file string, entry fs.DirEntry, err error) error {
				if err != nil {
					if errors.Is(err, fs.ErrNotExist) {
						return nil
					}
					return err
				}
				// Not what is made from the source, nor what is only this machine's.
				base := entry.Name()
				// Nor anything hidden but the two that belong to the source: a file of settings or an
				// editor's leavings must not go out with it.
				hidden := strings.HasPrefix(base, ".") && base != ".env.example" && base != ".gitignore" && base != ".dockerignore"
				if hidden || base == "node_modules" || base == "playnode-server" || strings.HasSuffix(base, ".log") ||
					strings.HasSuffix(base, "~") || strings.HasSuffix(base, ".swp") || strings.HasSuffix(base, ".dump") {
					if entry.IsDir() {
						return filepath.SkipDir
					}
					return nil
				}
				info, err := entry.Info()
				if err != nil || !(info.Mode().IsRegular() || info.IsDir()) {
					return err
				}
				header, err := tar.FileInfoHeader(info, "")
				if err != nil {
					return err
				}
				inside, _ := filepath.Rel(a.cfg.playerDir, file)
				header.Name = folder + "/" + filepath.ToSlash(inside)
				if info.IsDir() {
					header.Name += "/"
				}
				header.Uid, header.Gid, header.Uname, header.Gname = 0, 0, "", ""
				if err := archive.WriteHeader(header); err != nil || info.IsDir() {
					return err
				}
				data, err := os.ReadFile(file)
				if err != nil {
					return err
				}
				_, err = archive.Write(data)
				return err
			})
			must(err)
		}
		must(archive.Close())
		must(zipped.Close())
		a.source = out.Bytes()
	})

	w.Header().Set("Content-Type", "application/gzip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.tar.gz"`, folder))
	w.Write(a.source)
}

// handleLogin answers a token for {"username", "password"}, which the browser then sends with each request:
// or, with 202, a challenge, where the user has a second step (see otp.go).
func (a *app) handleLogin(w http.ResponseWriter, r *http.Request) {
	sent, ok := readObject(w, r, 1<<12)
	if !ok {
		return
	}
	username, _ := sent["username"].(string)
	password, _ := sent["password"].(string)
	// Counted by where it came from as well as by whose it is: trying one password on many addresses is
	// turned away as trying many on one is.
	if len(username) > 254 || len(password) > 1000 || !a.links.allow("password "+clientAddress(r), passwordsPerAddr, linksWithin) {
		w.WriteHeader(http.StatusTooManyRequests)
		return
	}
	answer, err := a.auth.login(r.Context(), username, password)
	if errors.Is(err, errTooManyTries) {
		w.WriteHeader(http.StatusTooManyRequests)
		return
	}
	must(err)
	// The same answer whether the address or the password was wrong: it is not said which addresses have accounts.
	if answer == (loginAnswer{}) {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	answerLogin(w, answer)
}

func (a *app) handleLogout(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.need(w, r); !ok {
		return
	}
	must(a.auth.logout(r.Context(), bearer(r)))
	w.WriteHeader(http.StatusOK)
}

// feedSummary is what a feed says of a remix, or of a user's own track.
func feedSummary(x *remix) string {
	if x.original() {
		if x.About != "" {
			return x.About
		}
		return "A track."
	}
	return "A remix of " + x.SourceTitle + "."
}
