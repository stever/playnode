package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Bringing a theme in from a folder, and writing one out to a folder.
//
// A folder that was written out holds theme.json (the theme's name and settings) and the theme's files.
// A folder may also be a theme as it was made by hand before there was a builder: a theme.css that sets
// the default theme's variables, with its pictures and fonts beside it. That stylesheet is read for what
// the builder has a setting for (the variables, @font-face rules, a logo that is a picture); every rule
// that it has no setting for is kept as it is, as the theme's own CSS.

// readThemeFolder reads a theme from a folder. `notes` say what was left out or kept only as CSS.
func readThemeFolder(folder string) (name string, settings themeSettings, files map[string][]byte, notes []string, err error) {
	files = map[string][]byte{}
	var stylesheet, exported []byte
	err = filepath.WalkDir(folder, func(full string, entry fs.DirEntry, err error) error {
		if err != nil || !entry.Type().IsRegular() {
			return err
		}
		inside, _ := filepath.Rel(folder, full)
		inside = filepath.ToSlash(inside)
		data, err := os.ReadFile(full)
		if err != nil {
			return err
		}
		switch {
		case inside == "theme.css":
			stylesheet = data
		case inside == "theme.json":
			exported = data
		case themeFileKind(inside) == "":
			notes = append(notes, "left out, not a kind of file a theme has: "+inside)
		case len(data) == 0 || len(data) > themeFileMax:
			notes = append(notes, "left out, empty or too large: "+inside)
		default:
			files[inside] = data
		}
		return nil
	})
	if err != nil {
		return
	}

	switch {
	case exported != nil:
		var kept struct {
			Name     string        `json:"name"`
			Settings themeSettings `json:"settings"`
		}
		if err = json.Unmarshal(exported, &kept); err != nil {
			err = fmt.Errorf("theme.json: %w", err)
			return
		}
		name, settings = kept.Name, kept.Settings
	case stylesheet != nil:
		var more []string
		settings, more = parseThemeCSS(string(stylesheet))
		notes = append(notes, more...)
	default:
		err = fmt.Errorf("there is no theme.json and no theme.css in %s", folder)
		return
	}
	if wrong := settings.check(); wrong != "" {
		err = fmt.Errorf("the theme's %s is not as it should be", wrong)
		return
	}
	total := 0
	for _, data := range files {
		total += len(data)
	}
	if len(files) > themeFilesMax || total > themeFilesTotal {
		err = errors.New("the theme has more files than a theme may")
	}
	return
}

var (
	cssComment = regexp.MustCompile(`(?s)/\*.*?\*/`)
	cssAddress = regexp.MustCompile(`url\(\s*["']?([^"')]+)["']?\s*\)`)
	cssPixels  = regexp.MustCompile(`^(\d+)px$`)
)

type cssRule struct {
	selector string
	body     string
}

// cssRules splits a stylesheet into its rules, at the top level: what is inside one is left as it is.
func cssRules(css string) []cssRule {
	var rules []cssRule
	css = cssComment.ReplaceAllString(css, "")
	for {
		open := strings.IndexByte(css, '{')
		if open < 0 {
			break
		}
		depth, end := 0, -1
		for i := open; i < len(css); i++ {
			if css[i] == '{' {
				depth++
			} else if css[i] == '}' {
				if depth--; depth == 0 {
					end = i
					break
				}
			}
		}
		if end < 0 {
			break
		}
		rules = append(rules, cssRule{strings.Join(strings.Fields(css[:open]), " "), css[open+1 : end]})
		css = css[end+1:]
	}
	return rules
}

// declarations are a rule's settings, in order, when it holds nothing but settings.
func declarations(body string) (list [][2]string, plain bool) {
	if strings.ContainsAny(body, "{}") {
		return nil, false
	}
	for _, part := range strings.Split(body, ";") {
		name, value, found := strings.Cut(part, ":")
		if strings.TrimSpace(part) == "" {
			continue
		}
		if !found {
			return nil, false
		}
		list = append(list, [2]string{strings.ToLower(strings.TrimSpace(name)), strings.TrimSpace(value)})
	}
	return list, true
}

// ownFile is the file of the theme's that an address in its stylesheet means, or "".
func ownFile(value string) string {
	match := cssAddress.FindStringSubmatch(value)
	if match == nil {
		return ""
	}
	name := strings.TrimPrefix(strings.TrimPrefix(match[1], "/theme/"), "./")
	if themeFileKind(name) == "" {
		return ""
	}
	return name
}

func parseThemeCSS(css string) (themeSettings, []string) {
	settings := defaultTheme()
	var notes, own []string
	keep := func(rule cssRule) {
		own = append(own, rule.selector+" {"+strings.TrimRight(rule.body, " \t\n")+"\n}")
	}
	isColor := set(themeColors...)
	fontRole := map[string]string{"--font": "body", "--font-mono": "mono", "--font-label": "label"}

	for _, rule := range cssRules(css) {
		list, plain := declarations(rule.body)
		switch {
		case rule.selector == "@font-face" && plain:
			face := themeFace{Weight: 400, Style: "normal"}
			for _, d := range list {
				switch d[0] {
				case "font-family":
					face.Family = strings.Trim(d[1], `"' `)
				case "font-weight":
					switch d[1] {
					case "normal":
						face.Weight = 400
					case "bold":
						face.Weight = 700
					default:
						face.Weight, _ = strconv.Atoi(d[1])
					}
				case "font-style":
					face.Style = d[1]
				case "src":
					face.File = ownFile(d[1])
				}
			}
			try := themeSettings{Faces: []themeFace{face}}
			if try.check() == "" {
				settings.Faces = append(settings.Faces, try.Faces[0])
			} else {
				keep(rule)
				notes = append(notes, "kept as CSS, a font the builder cannot show: "+face.Family)
			}

		case rule.selector == ":root" && plain:
			var rest []string
			for _, d := range list {
				name, value := d[0], d[1]
				switch {
				case name == "color-scheme" && (value == "dark" || value == "light"):
					settings.Scheme = value
				case fontRole[name] != "" && themeFontsShape.MatchString(value):
					settings.Fonts[fontRole[name]] = value
				case strings.HasPrefix(name, "--") && isColor[name[2:]] && themeColorShape.MatchString(value):
					settings.Colors[name[2:]] = value
				case name == "--background" && ownFile(value) != "":
					fit := "tile"
					if strings.Contains(value, "cover") {
						fit = "cover"
					} else if strings.Contains(value, "no-repeat") {
						fit = "centre"
					}
					settings.Backdrop = themeBackdrop{Kind: "image", File: ownFile(value), Fit: fit}
				case name == "--radius" && cssPixels.MatchString(value):
					settings.Corners, _ = strconv.Atoi(cssPixels.FindStringSubmatch(value)[1])
				default:
					rest = append(rest, "    "+name+": "+value+";")
				}
			}
			if len(rest) > 0 {
				own = append(own, ":root {\n"+strings.Join(rest, "\n")+"\n}")
				notes = append(notes, fmt.Sprintf("kept as CSS, %d of the variables that the builder has no setting for", len(rest)))
			}

		case rule.selector == ".site-logo" && plain:
			logo := settings.Logo
			understood := true
			for _, d := range list {
				switch {
				case d[0] == "background" && ownFile(d[1]) != "":
					logo.Kind, logo.File = "image", ownFile(d[1])
				case d[0] == "width" && cssPixels.MatchString(d[1]):
					logo.Width, _ = strconv.Atoi(cssPixels.FindStringSubmatch(d[1])[1])
				case d[0] == "height" && cssPixels.MatchString(d[1]):
					logo.Height, _ = strconv.Atoi(cssPixels.FindStringSubmatch(d[1])[1])
				case d[0] == "font-size" || d[0] == "line-height":
					// A picture's rule hides the words with these.
				default:
					understood = false
				}
			}
			try := themeSettings{Logo: logo}
			if understood && logo.Kind == "image" && try.check() == "" {
				settings.Logo = logo
			} else {
				keep(rule)
				notes = append(notes, "kept as CSS: the logo's rule")
			}

		default:
			keep(rule)
		}
	}
	settings.CSS = strings.Join(own, "\n\n")
	return settings, notes
}

// importTheme keeps a theme that was read from a folder as a new theme, and answers its key.
func importTheme(ctx context.Context, db *pgxpool.Pool, name string, settings themeSettings, files map[string][]byte) (string, error) {
	tx, err := db.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	key := newKey()
	if _, err := tx.Exec(ctx, `insert into themes (key, name, settings, created, updated) values ($1, $2, $3, $4, $4)`,
		key, name, must1(json.Marshal(settings)), now()); err != nil {
		return "", err
	}
	for _, file := range sortedKeys(files) {
		if err := putThemeFile(ctx, tx, key, file, files[file]); err != nil {
			return "", err
		}
	}
	return key, tx.Commit(ctx)
}

// exportTheme writes a theme to a folder: theme.json and its files. Answers how many files it has.
func exportTheme(ctx context.Context, db *pgxpool.Pool, key, folder string) (int, error) {
	var name string
	var raw []byte
	if err := db.QueryRow(ctx, `select name, settings from themes where key = $1`, key).Scan(&name, &raw); err != nil {
		return 0, err
	}
	var settings themeSettings
	json.Unmarshal(raw, &settings)
	out, _ := json.MarshalIndent(map[string]any{"name": name, "settings": settings}, "", "    ")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return 0, err
	}
	if err := os.WriteFile(filepath.Join(folder, "theme.json"), append(out, '\n'), 0o644); err != nil {
		return 0, err
	}
	rows, err := db.Query(ctx, `select name, data from theme_files where theme = $1 order by name`, key)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	count := 0
	for rows.Next() {
		var file string
		var data []byte
		if err := rows.Scan(&file, &data); err != nil {
			return count, err
		}
		if themeFileKind(file) == "" {
			continue
		}
		full := filepath.Join(folder, filepath.FromSlash(path.Clean("/" + file)[1:]))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			return count, err
		}
		if err := os.WriteFile(full, data, 0o644); err != nil {
			return count, err
		}
		count++
	}
	return count, rows.Err()
}
