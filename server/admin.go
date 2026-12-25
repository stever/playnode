package main

import (
	"context"
	"net/http"
	"strings"
	"unicode/utf8"
)

// What a site's admin may change from the site itself: what the site calls itself and says about itself,
// and which of its themes it wears (see themes.go). For users with the role "admin" only;
// to anyone else there is nothing here.
//
// These are the site's settings (site_settings). The two pieces of HTML are put on every page as they are, so
// whoever may change them may run anything in every visitor's browser: the role is for the site's owner.

const (
	siteNameMax  = 60
	siteIntroMax = 300
	siteHTMLMax  = 20000
)

func (a *app) handleAdminSite(w http.ResponseWriter, r *http.Request) {
	if !a.adminOnly(w, r) {
		return
	}
	ctx := r.Context()

	if r.Method == http.MethodPut {
		sent, ok := readObject(w, r, 1<<17)
		if !ok {
			return
		}
		// What is not sent stays as it is.
		for key, column := range map[string]string{"name": "name", "intro": "intro", "headHtml": "head_html", "bodyHtml": "body_html"} {
			given, has := sent[key]
			if !has {
				continue
			}
			most := map[string]int{"name": siteNameMax, "intro": siteIntroMax}[key]
			if most == 0 {
				most = siteHTMLMax
			}
			text, isText := given.(string)
			if key == "name" || key == "intro" {
				text = strings.Join(strings.Fields(text), " ")
			}
			if !isText || utf8.RuneCountInString(text) > most || (key == "name" && text == "") {
				problem(w, key)
				return
			}
			must1(a.db.Exec(ctx, `update site_settings set `+column+` = $1, updated = $2`, text, now()))
		}
		if given, has := sent["offerDefault"]; has {
			// Whether users may choose the player's default look for themselves.
			offered, isBool := given.(bool)
			if !isBool {
				problem(w, "offerDefault")
				return
			}
			must1(a.db.Exec(ctx, `update site_settings set offer_default = $1, updated = $2`, offered, now()))
		}
		if given, has := sent["theme"]; has {
			// The player's own look, or one of the site's themes.
			key, _ := given.(string)
			if key != "default" && a.readTheme(ctx, key) == nil {
				problem(w, "theme")
				return
			}
			must(setSiteTheme(ctx, a.db, key))
		}
		a.forgetSite()
	}

	site := a.site(ctx)
	themeName := ""
	if found := a.readTheme(ctx, site.Theme); found != nil {
		themeName = found.Name
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"name":         site.ownName,
		"intro":        site.Intro,
		"headHtml":     string(site.HeadHTML),
		"bodyHtml":     string(site.BodyHTML),
		"theme":        site.Theme,    // The key of the theme the site wears, or "default".
		"themeName":    themeName,     // What that theme is called; "" for the default.
		"themeCss":     site.ThemeCSS, // Its stylesheet; "" for the default.
		"playerName":   playerName,
		"offerDefault": site.OfferDefault,
	})
}

// setSiteTheme makes the theme the site wears the one of that key, or the player's own for "default".
func setSiteTheme(ctx context.Context, db execer, key string) error {
	var theme *string
	if key != "default" {
		theme = &key
	}
	_, err := db.Exec(ctx, `update site_settings set theme = $1, updated = $2`, theme, now())
	return err
}
