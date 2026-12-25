package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"path"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Themes: how a site looks. The player's own look is its default theme (static/theme/theme.css), in which
// every colour and font is a variable. A theme says what those variables are, and a little more: fonts of
// its own, a picture behind the page, a logo, how round the corners are, and CSS of its own for anything
// else. It is kept in the database as settings and files, and the stylesheet is written from the settings
// here, in one place: the theme builder asks this server what a theme that is being changed looks like.

type themeFace struct {
	Family string `json:"family"` // The name the font is used by.
	Weight int    `json:"weight"` // The weight it stands for, which need not be the file's own.
	Style  string `json:"style"`  // "normal" or "italic".
	File   string `json:"file"`   // One of the theme's files.
}

type themeBackdrop struct {
	Kind string `json:"kind"` // "none": the page's colour; "image": a picture.
	File string `json:"file"`
	Fit  string `json:"fit"` // "tile", "cover" or "centre".
}

type themeLogo struct {
	Kind   string `json:"kind"` // "name": the site's name in words; "image": a picture in its place.
	File   string `json:"file"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Font   string `json:"font"` // For the name: "body", "mono" or "label".
	Size   int    `json:"size"`
	Weight int    `json:"weight"`
	// Beside the name: "player" for the player's own icon, "none", or a picture of the theme's. A theme that
	// was made before there were icons says nothing, and has none.
	Icon string `json:"icon"`
}

type themeSettings struct {
	Scheme   string            `json:"scheme"` // "dark" or "light": what the browser's own parts are drawn for.
	Colors   map[string]string `json:"colors"`
	Fonts    map[string]string `json:"fonts"` // "body", "mono", "label": each a list of font names, as CSS has them.
	Faces    []themeFace       `json:"faces"`
	Backdrop themeBackdrop     `json:"backdrop"`
	Logo     themeLogo         `json:"logo"`
	Corners  int               `json:"corners"` // How round, in pixels, a button's corners are. Panels follow.
	CSS      string            `json:"css"`     // Rules of the theme's own, after everything else.
}

// The colours of a theme, in the order of the default theme's file. A test holds the two together.
var themeColors = []string{
	"text", "text-strong", "text-dim", "icon", "inactive", "link", "link-visited", "accent", "favourite", "outline",
	"page", "panel", "panel-clear", "panel-solid", "panel-alt", "raised", "table-head", "bar", "header-top", "header-bottom", "scroll-thumb",
	"line", "line-strong", "rule",
	"dialog", "button", "button-hover", "button-text",
}

var themeFontVars = map[string]string{"body": "--font", "mono": "--font-mono", "label": "--font-label"}

const (
	systemSans = `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
	systemMono = `ui-monospace, "SF Mono", Menlo, Consolas, monospace`

	themeNameMax      = 60
	themesMax         = 50
	themeCSSMax       = 50000
	themeFacesMax     = 24
	themeFilesMax     = 80
	themeFileMax      = 2 << 20  // One file.
	themeFilesTotal   = 12 << 20 // All of a theme's files.
	themeCornersMax   = 20
	themeCornersUsual = 6
)

// defaultTheme is the player's own look, as settings: what a new theme starts from. It is the light look of
// the two that the default theme has (its dark one is only in static/theme/theme.css).
func defaultTheme() themeSettings {
	return themeSettings{
		Scheme: "light",
		Colors: map[string]string{
			"text": "#222222", "text-strong": "#000000", "text-dim": "#666666", "icon": "#555555",
			"inactive": "rgba(0, 0, 0, 0.3)", "link": "#b8650a", "link-visited": "#96520a", "accent": "#f08a12",
			"favourite": "#e89a00", "outline": "#f6f6f6",
			"page": "#f6f6f6", "panel": "rgba(255, 255, 255, 0.9)", "panel-clear": "rgba(255, 255, 255, 0.6)",
			"panel-solid": "#ffffff", "panel-alt": "#f7f7f7", "raised": "#ececec", "table-head": "#efefef", "bar": "#ffffff",
			"header-top": "rgba(246, 246, 246, 0.92)", "header-bottom": "rgba(246, 246, 246, 0.3)", "scroll-thumb": "#b9b9b9",
			"line": "#e2e2e2", "line-strong": "#cfcfcf", "rule": "#cfcfcf",
			"dialog": "rgba(255, 255, 255, 0.96)", "button": "#f8ad52", "button-hover": "#ffbb66", "button-text": "#1e1300",
		},
		Fonts:    map[string]string{"body": systemSans, "mono": systemMono, "label": `"Play", ` + systemSans},
		Faces:    []themeFace{},
		Backdrop: themeBackdrop{Kind: "none", Fit: "tile"},
		Logo:     themeLogo{Kind: "name", Font: "label", Size: 20, Weight: 700, Icon: "player"},
		Corners:  themeCornersUsual,
	}
}

var (
	themeKeyShape   = regexp.MustCompile(`^[a-z0-9]{12}$`)
	themeColorShape = regexp.MustCompile(`^(#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d{1,4}|1\.0+)\s*)?\))$`)
	themeFontsShape = regexp.MustCompile(`^[A-Za-z0-9 ,"'._-]{1,200}$`)
	themeFaceShape  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$`)
	themeFileShape  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*$`)
)

// What a theme's file may be, by the end of its name, and what a browser is told it is. A name with no
// ending is words (a font's LICENSE).
var themeFileKinds = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
	".svg": "image/svg+xml", ".ico": "image/x-icon",
	".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf",
	".xml": "application/xml", ".webmanifest": "application/manifest+json", ".json": "application/json",
	".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", "": "text/plain; charset=utf-8",
}

var themeFontFormats = map[string]string{".woff2": "woff2", ".woff": "woff", ".ttf": "truetype", ".otf": "opentype"}

// themeFileKind is what a file of that name is, or "" if a theme may not have it. The stylesheet and the
// settings have their names to themselves.
func themeFileKind(name string) string {
	if len(name) > 120 || !themeFileShape.MatchString(name) || name == "theme.css" || name == "theme.json" {
		return ""
	}
	return themeFileKinds[strings.ToLower(path.Ext(name))]
}

// check puts a theme's settings in order: what is missing is as the default theme has it. It answers what
// is wrong, by name, or "".
func (s *themeSettings) check() string {
	usual := defaultTheme()
	if s.Scheme == "" {
		s.Scheme = usual.Scheme
	}
	if s.Scheme != "dark" && s.Scheme != "light" {
		return "scheme"
	}
	colors := map[string]string{}
	for _, name := range themeColors {
		value := strings.TrimSpace(s.Colors[name])
		if value == "" {
			value = usual.Colors[name]
		}
		if !themeColorShape.MatchString(value) {
			return "colour " + name
		}
		colors[name] = value
	}
	s.Colors = colors
	fonts := map[string]string{}
	for role := range themeFontVars {
		value := strings.TrimSpace(s.Fonts[role])
		if value == "" {
			value = usual.Fonts[role]
		}
		if !themeFontsShape.MatchString(value) {
			return "font " + role
		}
		fonts[role] = value
	}
	s.Fonts = fonts
	if s.Faces == nil {
		s.Faces = []themeFace{}
	}
	if len(s.Faces) > themeFacesMax {
		return "fonts"
	}
	for i := range s.Faces {
		face := &s.Faces[i]
		face.Family = strings.Join(strings.Fields(face.Family), " ")
		if face.Weight == 0 {
			face.Weight = 400
		}
		if face.Style == "" {
			face.Style = "normal"
		}
		if !themeFaceShape.MatchString(face.Family) || face.Weight < 1 || face.Weight > 1000 ||
			(face.Style != "normal" && face.Style != "italic") ||
			themeFileKind(face.File) == "" || themeFontFormats[strings.ToLower(path.Ext(face.File))] == "" {
			return "fonts"
		}
	}

	if s.Backdrop.Kind == "" {
		s.Backdrop.Kind = "none"
	}
	if s.Backdrop.Fit == "" {
		s.Backdrop.Fit = "tile"
	}
	isPicture := func(name string) bool { return strings.HasPrefix(themeFileKind(name), "image/") }
	if (s.Backdrop.Kind != "none" && s.Backdrop.Kind != "image") ||
		(s.Backdrop.Fit != "tile" && s.Backdrop.Fit != "cover" && s.Backdrop.Fit != "centre") ||
		(s.Backdrop.File != "" && !isPicture(s.Backdrop.File)) || (s.Backdrop.Kind == "image" && s.Backdrop.File == "") {
		return "backdrop"
	}

	logo := &s.Logo
	if logo.Kind == "" {
		logo.Kind = "name"
	}
	if logo.Font == "" {
		logo.Font = usual.Logo.Font
	}
	if logo.Size == 0 {
		logo.Size = usual.Logo.Size
	}
	if logo.Weight == 0 {
		logo.Weight = usual.Logo.Weight
	}
	if logo.Icon == "" {
		logo.Icon = "none"
	}
	if logo.Icon != "none" && logo.Icon != "player" && !isPicture(logo.Icon) {
		return "logo"
	}
	if (logo.Kind != "name" && logo.Kind != "image") || themeFontVars[logo.Font] == "" ||
		logo.Size < 10 || logo.Size > 40 || logo.Weight < 100 || logo.Weight > 900 ||
		(logo.File != "" && !isPicture(logo.File)) ||
		(logo.Kind == "image" && (logo.File == "" || logo.Width < 8 || logo.Width > 400 || logo.Height < 8 || logo.Height > 60)) {
		return "logo"
	}

	if s.Corners < 0 || s.Corners > themeCornersMax {
		return "corners"
	}
	if len(s.CSS) > themeCSSMax || !utf8.ValidString(s.CSS) || strings.Contains(strings.ToLower(s.CSS), "</style") {
		return "css"
	}
	return ""
}

var themeOwnAddress = regexp.MustCompile(`url\(\s*(["']?)/theme/`)

// css writes a theme's stylesheet. It is loaded after the default theme's, so it need only say what a
// theme can change. `base` is where the theme's files are, with its closing slash.
func (s themeSettings) css(base string) string {
	var out strings.Builder
	for _, face := range s.Faces {
		fmt.Fprintf(&out, "@font-face {\n    font-family: \"%s\";\n    font-style: %s;\n    font-weight: %d;\n    font-display: swap;\n    src: url(\"%s%s\") format(\"%s\");\n}\n\n",
			face.Family, face.Style, face.Weight, base, face.File, themeFontFormats[strings.ToLower(path.Ext(face.File))])
	}

	out.WriteString(":root {\n")
	fmt.Fprintf(&out, "    color-scheme: %s;\n", s.Scheme)
	for _, role := range []string{"body", "mono", "label"} {
		fmt.Fprintf(&out, "    %s: %s;\n", themeFontVars[role], s.Fonts[role])
	}
	for _, name := range themeColors {
		fmt.Fprintf(&out, "    --%s: %s;\n", name, s.Colors[name])
	}
	background := "var(--page)"
	if s.Backdrop.Kind == "image" {
		address := `url("` + base + s.Backdrop.File + `")`
		switch s.Backdrop.Fit {
		case "cover":
			background = address + " center / cover no-repeat"
		case "centre":
			background = address + " center no-repeat"
		default:
			background = address + " repeat"
		}
	}
	fmt.Fprintf(&out, "    --background: %s;\n", background)
	// A button's corners, a panel's and a large panel's: 6, 8 and 12 pixels as the player comes.
	fmt.Fprintf(&out, "    --radius: %dpx;\n    --radius-panel: %dpx;\n    --radius-large: %dpx;\n", s.Corners, (s.Corners*4+1)/3, s.Corners*2)
	out.WriteString("}\n\n")

	if s.Logo.Kind == "image" {
		fmt.Fprintf(&out, ".site-logo {\n    width: %dpx;\n    height: %dpx;\n    background: url(\"%s%s\") center / contain no-repeat;\n    font-size: 0;\n    line-height: 0;\n}\n",
			s.Logo.Width, s.Logo.Height, base, s.Logo.File)
		out.WriteString("\n.site-logo::before {\n    display: none;\n}\n")
	} else {
		fmt.Fprintf(&out, ".site-logo {\n    font-family: var(%s);\n    font-size: %dpx;\n    font-weight: %d;\n}\n", themeFontVars[s.Logo.Font], s.Logo.Size, s.Logo.Weight)
		// The icon beside the name. The player's own is what the default theme shows, so nothing is said for it.
		switch s.Logo.Icon {
		case "player":
		case "none", "":
			out.WriteString("\n.site-logo::before {\n    display: none;\n}\n")
		default:
			fmt.Fprintf(&out, "\n.site-logo::before {\n    background-image: url(\"%s%s\");\n}\n", base, s.Logo.Icon)
		}
	}

	if strings.TrimSpace(s.CSS) != "" {
		// In its own rules a theme calls its files /theme/<name>, wherever they are served from.
		out.WriteString("\n" + themeOwnAddress.ReplaceAllString(strings.TrimSpace(s.CSS), "url(${1}"+base) + "\n")
	}
	return out.String()
}

func themeBase(key string) string {
	return "/themes/" + key + "/"
}

// ---------- reading ----------

type theme struct {
	Key      string
	Name     string
	Settings themeSettings
	Updated  int64
	Offered  bool // Whether users may choose it for themselves.
}

func (a *app) readTheme(ctx context.Context, key string) *theme {
	if !themeKeyShape.MatchString(key) {
		return nil
	}
	out := theme{Key: key}
	var settings []byte
	if !found(a.db.QueryRow(ctx, `select name, settings, updated, offered from themes where key = $1`, key).Scan(&out.Name, &settings, &out.Updated, &out.Offered)) {
		return nil
	}
	json.Unmarshal(settings, &out.Settings)
	if wrong := out.Settings.check(); wrong != "" {
		// Kept by an earlier version, perhaps: the default look, not a broken page.
		out.Settings = defaultTheme()
	}
	return &out
}

// themeCSS is a theme's stylesheet, or nil if there is no such theme. It is believed for a few seconds, as
// the site's own files are, and forgotten by the server that changes the theme.
func (a *app) themeCSS(ctx context.Context, key string) *file {
	if !themeKeyShape.MatchString(key) {
		return nil
	}
	cached := "themes " + key
	if kept := a.files.get(cached, siteGoodFor); kept != nil {
		if kept.etag == "" {
			return nil
		}
		return kept
	}
	found := a.readTheme(ctx, key)
	if found == nil {
		a.files.put(cached, &file{read: time.Now()})
		return nil
	}
	data := []byte(found.Settings.css(themeBase(key)))
	sum := sha256.Sum256(data)
	out := &file{data: data, etag: hex.EncodeToString(sum[:])[:20], read: time.Now()}
	a.files.put(cached, out)
	return out
}

// themeHref is the address of a theme's stylesheet as it now is, or "" if there is no such theme. The address
// changes when the stylesheet does, so a browser may keep what it is given.
func (a *app) themeHref(ctx context.Context, key string) string {
	css := a.themeCSS(ctx, key)
	if css == nil {
		return ""
	}
	return themeBase(key) + "theme.css?v=" + css.etag
}

func (a *app) themeFile(ctx context.Context, key, name string) *file {
	if !themeKeyShape.MatchString(key) || themeFileKind(name) == "" {
		return nil
	}
	cached := "theme_files " + key + "/" + name
	if kept := a.files.get(cached, siteGoodFor); kept != nil {
		if kept.etag == "" {
			return nil
		}
		return kept
	}
	out := &file{read: time.Now()}
	err := a.db.QueryRow(ctx, `select data, etag from theme_files where theme = $1 and name = $2`, key, name).Scan(&out.data, &out.etag)
	if err == pgx.ErrNoRows {
		a.files.put(cached, &file{read: time.Now()})
		return nil
	}
	must(err)
	a.files.put(cached, out)
	return out
}

func (a *app) forgetTheme(key string, names ...string) {
	a.files.forget("themes " + key)
	for _, name := range names {
		a.files.forget("theme_files " + key + "/" + name)
	}
}

// serveTheme sends a theme's stylesheet or one of its files.
func (a *app) serveTheme(w http.ResponseWriter, r *http.Request, key, name string) {
	ctx := r.Context()
	if name == "theme.css" {
		css := a.themeCSS(ctx, key)
		keep := "no-cache"
		if css != nil && r.URL.Query().Get("v") == css.etag {
			keep = "public, max-age=31536000, immutable" // Asked for by what it holds: it will not change under that.
		}
		a.serveStored(w, r, css, name, keep)
		return
	}
	found := a.themeFile(ctx, key, name)
	if found == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	etag := `"` + found.etag + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "no-cache")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", themeFileKind(name))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// A picture that is drawn from instructions (SVG) may hold script: opened by itself, it runs none.
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	w.Write(found.data)
}

func (a *app) handleThemesFile(w http.ResponseWriter, r *http.Request) {
	a.serveTheme(w, r, r.PathValue("key"), r.PathValue("name"))
}

// The files of the theme the site wears are also at /theme/<name>: what a site's HTML for every page
// calls its icons by.
func (a *app) handleThemeFile(w http.ResponseWriter, r *http.Request) {
	a.serveTheme(w, r, a.site(r.Context()).Theme, r.PathValue("name"))
}

// ---------- the theme builder ----------

type themeFileInfo struct {
	Name string `json:"name"`
	Size int    `json:"size"`
	Kind string `json:"kind"` // "image", "font" or "other".
}

func (a *app) themeFiles(ctx context.Context, key string) []themeFileInfo {
	out := []themeFileInfo{}
	rows := must1(a.db.Query(ctx, `select name, length(data) from theme_files where theme = $1 order by name`, key))
	defer rows.Close()
	for rows.Next() {
		var info themeFileInfo
		must(rows.Scan(&info.Name, &info.Size))
		kind := themeFileKind(info.Name)
		switch {
		case strings.HasPrefix(kind, "image/"):
			info.Kind = "image"
		case strings.HasPrefix(kind, "font/"):
			info.Kind = "font"
		default:
			info.Kind = "other"
		}
		out = append(out, info)
	}
	must(rows.Err())
	return out
}

func (a *app) themeDetail(ctx context.Context, found *theme) map[string]any {
	return map[string]any{
		"key":      found.Key,
		"name":     found.Name,
		"settings": found.Settings,
		"files":    a.themeFiles(ctx, found.Key),
		"updated":  found.Updated,
		"inUse":    a.site(ctx).Theme == found.Key,
		"offered":  found.Offered,
		"css":      a.themeHref(ctx, found.Key),
		"limits":   map[string]int{"file": themeFileMax, "files": themeFilesMax, "total": themeFilesTotal, "css": themeCSSMax},
	}
}

// handleThemes is the themes a user may choose between for themselves: those the admin offers, and what the
// site wears, which is what anyone who has not chosen sees.
func (a *app) handleThemes(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	list := []map[string]any{}
	rows := must1(a.db.Query(ctx, `select key from themes where offered order by lower(name), key`))
	keys := []string{}
	for rows.Next() {
		var key string
		must(rows.Scan(&key))
		keys = append(keys, key)
	}
	rows.Close()
	must(rows.Err())
	for _, key := range keys {
		if found := a.readTheme(ctx, key); found != nil {
			list = append(list, map[string]any{"key": key, "name": found.Name, "colors": found.Settings.Colors, "css": a.themeHref(ctx, key)})
		}
	}
	site := a.site(ctx)
	if site.OfferDefault {
		// The player's default look: no stylesheet of its own.
		list = append(list, map[string]any{"key": "default", "name": playerName + "'s default theme", "colors": defaultTheme().Colors, "css": ""})
	}
	own := map[string]any{"name": "", "colors": defaultTheme().Colors} // "": the player's default look.
	if found := a.readTheme(ctx, site.Theme); found != nil {
		own = map[string]any{"name": found.Name, "colors": found.Settings.Colors}
	}
	writeJSON(w, http.StatusOK, map[string]any{"themes": list, "site": own})
}

// ownTheme is the theme a user has chosen for themselves and its stylesheet, or "" and "" if they have chosen
// none or the one they chose is no longer offered. The player's default look is "default", with no stylesheet.
func (a *app) ownTheme(ctx context.Context, user int64) (string, string) {
	var plain bool
	must(a.db.QueryRow(ctx, `select theme_default from users where id = $1`, user).Scan(&plain))
	if plain {
		if a.site(ctx).OfferDefault {
			return "default", ""
		}
		return "", ""
	}
	var key string
	if !found(a.db.QueryRow(ctx, `select t.key from users u join themes t on t.key = u.theme and t.offered where u.id = $1`, user).Scan(&key)) {
		return "", ""
	}
	href := a.themeHref(ctx, key)
	if href == "" {
		return "", ""
	}
	return key, href
}

func cleanThemeName(given any) (string, bool) {
	text, isText := given.(string)
	text = strings.Join(strings.Fields(text), " ")
	return text, isText && text != "" && utf8.RuneCountInString(text) <= themeNameMax
}

// sentSettings is the settings that were sent, in order; otherwise it answers 400 and false.
func sentSettings(w http.ResponseWriter, given any) (themeSettings, bool) {
	var settings themeSettings
	data, _ := json.Marshal(given)
	if _, isObject := given.(map[string]any); !isObject || json.Unmarshal(data, &settings) != nil {
		problem(w, "settings")
		return settings, false
	}
	if wrong := settings.check(); wrong != "" {
		problem(w, wrong)
		return settings, false
	}
	return settings, true
}

func (a *app) adminOnly(w http.ResponseWriter, r *http.Request) bool {
	if !a.who(r).has("admin") {
		w.WriteHeader(http.StatusForbidden)
		return false
	}
	return true
}

// GET: the site's themes. POST: a new one, as the default theme is or as another is.
func (a *app) handleAdminThemes(w http.ResponseWriter, r *http.Request) {
	if !a.adminOnly(w, r) {
		return
	}
	ctx := r.Context()

	if r.Method == http.MethodPost {
		sent, ok := readObject(w, r, 1<<16)
		if !ok {
			return
		}
		name, ok := cleanThemeName(sent["name"])
		if !ok {
			problem(w, "name")
			return
		}
		var count int
		must(a.db.QueryRow(ctx, `select count(*) from themes`).Scan(&count))
		if count >= themesMax {
			problem(w, "number of themes")
			return
		}
		settings := defaultTheme()
		from, _ := sent["from"].(string)
		if from != "" && from != "default" {
			source := a.readTheme(ctx, from)
			if source == nil {
				problem(w, "from")
				return
			}
			settings = source.Settings
		}
		made := &theme{Key: newKey(), Name: name, Settings: settings, Updated: now()}
		tx := must1(a.db.Begin(ctx))
		defer tx.Rollback(ctx)
		must1(tx.Exec(ctx, `insert into themes (key, name, settings, created, updated) values ($1, $2, $3, $4, $4)`,
			made.Key, made.Name, must1(json.Marshal(made.Settings)), made.Updated))
		if from != "" && from != "default" {
			must1(tx.Exec(ctx, `insert into theme_files (theme, name, data, etag, updated) select $1, name, data, etag, $3 from theme_files where theme = $2`,
				made.Key, from, made.Updated))
		}
		must(tx.Commit(ctx))
		a.forgetTheme(made.Key)
		writeJSON(w, http.StatusOK, a.themeDetail(ctx, made))
		return
	}

	inUse := a.site(ctx).Theme
	list := []map[string]any{}
	rows := must1(a.db.Query(ctx,
		`select t.key, t.name, t.settings, t.updated, t.offered, count(f.name), coalesce(sum(length(f.data)), 0)
		 from themes t left join theme_files f on f.theme = t.key group by t.key order by lower(t.name), t.key`))
	defer rows.Close()
	for rows.Next() {
		var key, name string
		var raw []byte
		var updated, files, size int64
		var offered bool
		must(rows.Scan(&key, &name, &raw, &updated, &offered, &files, &size))
		var settings themeSettings
		json.Unmarshal(raw, &settings)
		if settings.check() != "" {
			settings = defaultTheme()
		}
		list = append(list, map[string]any{
			"key": key, "name": name, "updated": updated, "files": files, "bytes": size, "inUse": key == inUse,
			"offered": offered, "colors": settings.Colors,
		})
	}
	must(rows.Err())
	if inUse == "" {
		inUse = "default"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"themes":         list,
		"defaultOffered": a.site(ctx).OfferDefault,
		"inUse":          inUse,
		"defaults":       defaultTheme(),
		"playerName":     playerName,
	})
}

// GET, PUT (its name, its settings, whether users may choose it) and DELETE of one theme.
func (a *app) handleAdminTheme(w http.ResponseWriter, r *http.Request) {
	if !a.adminOnly(w, r) {
		return
	}
	ctx := r.Context()
	found := a.readTheme(ctx, r.PathValue("key"))
	if found == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	switch r.Method {
	case http.MethodPut:
		sent, ok := readObject(w, r, 1<<18)
		if !ok {
			return
		}
		if given, has := sent["name"]; has {
			if found.Name, ok = cleanThemeName(given); !ok {
				problem(w, "name")
				return
			}
		}
		if given, has := sent["settings"]; has {
			if found.Settings, ok = sentSettings(w, given); !ok {
				return
			}
		}
		if given, has := sent["offered"]; has {
			if found.Offered, ok = given.(bool); !ok {
				problem(w, "offered")
				return
			}
		}
		found.Updated = now()
		must1(a.db.Exec(ctx, `update themes set name = $2, settings = $3, updated = $4, offered = $5 where key = $1`,
			found.Key, found.Name, must1(json.Marshal(found.Settings)), found.Updated, found.Offered))
		a.forgetTheme(found.Key)

	case http.MethodDelete:
		if a.site(ctx).Theme == found.Key {
			// The site would be left wearing nothing.
			writeJSON(w, http.StatusConflict, map[string]string{"error": "in use"})
			return
		}
		names := []string{}
		for _, info := range a.themeFiles(ctx, found.Key) {
			names = append(names, info.Name)
		}
		must1(a.db.Exec(ctx, `delete from themes where key = $1`, found.Key))
		a.forgetTheme(found.Key, names...)
		writeJSON(w, http.StatusOK, map[string]bool{"removed": true})
		return
	}
	writeJSON(w, http.StatusOK, a.themeDetail(ctx, found))
}

// PUT (what is sent is the file) and DELETE of one of a theme's files.
func (a *app) handleAdminThemeFile(w http.ResponseWriter, r *http.Request) {
	if !a.adminOnly(w, r) {
		return
	}
	ctx := r.Context()
	found := a.readTheme(ctx, r.PathValue("key"))
	if found == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	name := r.PathValue("name")
	if themeFileKind(name) == "" {
		problem(w, "name")
		return
	}

	if r.Method == http.MethodPut {
		data, ok := readBody(w, r, themeFileMax)
		if !ok {
			return
		}
		if len(data) == 0 {
			problem(w, "file")
			return
		}
		var count, total int
		must(a.db.QueryRow(ctx, `select count(*), coalesce(sum(length(data)), 0) from theme_files where theme = $1 and name <> $2`, found.Key, name).Scan(&count, &total))
		if count+1 > themeFilesMax || total+len(data) > themeFilesTotal {
			problem(w, "room")
			return
		}
		must(putThemeFile(ctx, a.db, found.Key, name, data))
	} else {
		must1(a.db.Exec(ctx, `delete from theme_files where theme = $1 and name = $2`, found.Key, name))
	}
	// The stylesheet's address goes by what it holds, which has not changed: the theme is marked changed
	// only so that lists show it.
	must1(a.db.Exec(ctx, `update themes set updated = $2 where key = $1`, found.Key, now()))
	a.forgetTheme(found.Key, name)
	writeJSON(w, http.StatusOK, a.themeDetail(ctx, found))
}

type execer interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

func putThemeFile(ctx context.Context, db execer, key, name string, data []byte) error {
	sum := sha256.Sum256(data)
	_, err := db.Exec(ctx,
		`insert into theme_files (theme, name, data, etag, updated) values ($1, $2, $3, $4, $5)
		 on conflict (theme, name) do update set data = excluded.data, etag = excluded.etag, updated = excluded.updated`,
		key, name, data, hex.EncodeToString(sum[:])[:20], now())
	return err
}

// POST: the stylesheet of a theme as it would be with the settings that are sent. Nothing is kept. This
// is how the theme builder shows a change before it is saved.
func (a *app) handleAdminThemeCSS(w http.ResponseWriter, r *http.Request) {
	if !a.adminOnly(w, r) {
		return
	}
	key := r.PathValue("key")
	if !themeKeyShape.MatchString(key) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	sent, ok := readObject(w, r, 1<<18)
	if !ok {
		return
	}
	settings, ok := sentSettings(w, sent["settings"])
	if !ok {
		return
	}
	w.Header().Set("Content-Type", "text/css; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Write([]byte(settings.css(themeBase(key))))
}

// sortedKeys is for writing things out in an order that does not change.
func sortedKeys[T any](from map[string]T) []string {
	keys := make([]string, 0, len(from))
	for key := range from {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}
