package main

import (
	"context"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Users: what an account holds, how a user is seen by others, and who follows whom.

const (
	bioMax         = 300
	displayNameMax = 50
	fullNameMax    = 100
	birthYearMin   = 1900
	linkMax        = 200
)

// Only an address of the web: it is put on the profile as a link.
var linkPattern = regexp.MustCompile(`^https?://[^\s<>"']+$`)

// A user as others may see them.
type person struct {
	ID            int64
	Handle        *string
	DisplayName   string
	BirthYear     *int
	DecadePublic  bool
	Public        bool
	Bio, Link     string
	FollowsPublic bool
	Avatar        *string
	AvatarPending int64
	AvatarRefused bool
}

const personColumns = `id, handle, display_name, birth_year, decade_public, public, bio, link, follows_public, avatar, avatar_pending, avatar_refused`

func scanPerson(row pgx.Row) (person, error) {
	var p person
	err := row.Scan(&p.ID, &p.Handle, &p.DisplayName, &p.BirthYear, &p.DecadePublic, &p.Public, &p.Bio, &p.Link,
		&p.FollowsPublic, &p.Avatar, &p.AvatarPending, &p.AvatarRefused)
	return p, err
}

// shownName is the name a user is shown by: the one they gave, or else their handle.
func shownName(displayName string, handle *string) string {
	if displayName != "" || handle == nil {
		return displayName
	}
	return *handle
}

// avatarFor is a user's picture as it is sent to the one who asks. An image of their own that no moderator
// has accepted yet is sent only to the user themselves: everyone else gets nothing, and sees their letter.
func avatarFor(avatar *string, pending int64, id, asker int64) any {
	if pending > 0 && id != asker {
		return nil
	}
	return rawOr(avatar, "null")
}

// profileUser is the user with this handle, if their profile may be seen by the one who asks: it is
// public, or their own.
func (a *app) profileUser(ctx context.Context, handle string, asker int64) *person {
	p, err := scanPerson(a.db.QueryRow(ctx, `select `+personColumns+` from users where handle = $1`, handle))
	if !found(err) || (!p.Public && p.ID != asker) {
		return nil
	}
	return &p
}

func (a *app) handleOf(ctx context.Context, id int64) *string {
	var handle *string
	if !found(a.db.QueryRow(ctx, `select handle from users where id = $1`, id).Scan(&handle)) || handle == nil || *handle == "" {
		return nil
	}
	return handle
}

func (a *app) hasHandle(ctx context.Context, handle string) bool {
	var is bool
	must(a.db.QueryRow(ctx, `select exists (select 1 from users where handle = $1)`, handle).Scan(&is))
	return is
}

// publicPerson is a user whose profile is public, as {"handle", "name", "path"}, or nil: who made
// something is not said otherwise.
func (a *app) publicPerson(ctx context.Context, id int64) map[string]any {
	var handle *string
	var name string
	var public bool
	if !found(a.db.QueryRow(ctx, `select handle, display_name, public from users where id = $1`, id).Scan(&handle, &name, &public)) ||
		!public || handle == nil || *handle == "" {
		return nil
	}
	return map[string]any{"handle": *handle, "name": shownName(name, handle), "path": "/" + *handle}
}

func (a *app) handleMe(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	var username, fullName, roles string
	p, err := scanPerson(a.db.QueryRow(r.Context(), `select `+personColumns+` from users where id = $1`, who.ID))
	must(err)
	must(a.db.QueryRow(r.Context(), `select username, full_name, roles from users where id = $1`, who.ID).Scan(&username, &fullName, &roles))
	theme, themeCSS := a.ownTheme(r.Context(), who.ID)
	writeJSON(w, http.StatusOK, map[string]any{
		"theme":    theme,    // The theme they chose for themselves, or "" for the site's.
		"themeCss": themeCSS, // Its stylesheet, or "".

		"id":            who.ID,
		"username":      username,
		"fullname":      fullName,
		"name":          p.DisplayName, // The name they are shown by; their handle is shown if it is empty.
		"birthYear":     p.BirthYear,
		"decadePublic":  p.DecadePublic, // Whether their profile says the decade they were born in.
		"roles":         splitRoles(roles),
		"handle":        p.Handle,
		"public":        p.Public,
		"bio":           p.Bio,
		"link":          p.Link,
		"followsPublic": p.FollowsPublic,
		"avatar":        rawOr(p.Avatar, "null"),
		"avatarPending": p.AvatarPending > 0,
		"avatarRefused": p.AvatarRefused,
	})
}

// oneLine is a name as it is kept: one space between its words, and none at its ends. False if it is too
// long or has in it what cannot be shown.
func oneLine(value any, most int) (string, bool) {
	text, ok := value.(string)
	if !ok {
		return "", false
	}
	text = strings.Join(strings.Fields(text), " ")
	if utf8.RuneCountInString(text) > most {
		return "", false
	}
	for _, r := range text {
		if !unicode.IsPrint(r) {
			return "", false
		}
	}
	return text, true
}

// handleMyProfile changes how the logged-in user is seen by others, and what the site knows of them. Any of:
//
//	"handle": name or null       2 to 30 small letters, digits and hyphens; no two users have the same. It is
//	                             the first part of the address of their profile and remixes, so it cannot be
//	                             a name that the player uses or the name of a track.
//	"public": true or false      A profile cannot be public without a handle, and is public from when a
//	                             handle is first chosen unless the user says otherwise.
//	"bio", "link"                A few words, and a web address or "".
//	"followsPublic"              Whether the profile shows who they follow and who follows them.
//	"name"                       The name they are shown by, or "" for their handle.
//	"fullname", "birthYear"      For the site only, never shown to others.
//	"decadePublic"               Whether the profile says which decade they were born in.
//	"theme"                      The key of a theme that is offered, to wear it in place of the site's; "" or
//	                             null for the site's.
func (a *app) handleMyProfile(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	sent, ok := readObject(w, r, 1<<16)
	if !ok {
		return
	}
	ctx := r.Context()
	bad := func() { w.WriteHeader(http.StatusBadRequest) }

	var handle *string
	var public bool
	must(a.db.QueryRow(ctx, `select handle, public from users where id = $1`, who.ID).Scan(&handle, &public))
	hadHandle := handle != nil

	if given, has := sent["handle"]; has {
		handle = nil
		if text, isText := given.(string); isText && text != "" {
			if !handlePattern.MatchString(text) {
				bad()
				return
			}
			var taken bool
			must(a.db.QueryRow(ctx,
				`select exists (select 1 from users where handle = $1 and id <> $2) or exists (select 1 from tracks where slug = $1)`,
				text, who.ID).Scan(&taken))
			if taken || reserved[text] {
				w.WriteHeader(http.StatusConflict)
				return
			}
			handle = &text
		} else if given != nil && !isText {
			bad()
			return
		}
	}

	if given, has := sent["public"]; has {
		value, isBool := given.(bool)
		if !isBool {
			bad()
			return
		}
		public = value
	} else if handle != nil && !hadHandle {
		public = true
	}
	if public && handle == nil {
		bad()
		return
	}

	sets := []string{"handle = $2", "public = $3"}
	args := []any{who.ID, handle, public}
	set := func(column string, value any) {
		args = append(args, value)
		sets = append(sets, fmt.Sprintf("%s = $%d", column, len(args)))
	}

	if given, has := sent["bio"]; has {
		text, isText := given.(string)
		text = strings.TrimSpace(text)
		if !isText || utf8.RuneCountInString(text) > bioMax {
			problem(w, "bio")
			return
		}
		set("bio", text)
	}
	if given, has := sent["link"]; has {
		text, isText := given.(string)
		text = strings.TrimSpace(text)
		if !isText || utf8.RuneCountInString(text) > linkMax || (text != "" && !linkPattern.MatchString(text)) {
			problem(w, "link")
			return
		}
		set("link", text)
	}
	for key, column := range map[string]string{"followsPublic": "follows_public", "decadePublic": "decade_public"} {
		if given, has := sent[key]; has {
			value, isBool := given.(bool)
			if !isBool {
				bad()
				return
			}
			set(column, value)
		}
	}
	if given, has := sent["name"]; has {
		text, ok := oneLine(given, displayNameMax)
		if !ok {
			problem(w, "name")
			return
		}
		set("display_name", text)
	}
	if given, has := sent["fullname"]; has {
		text, ok := oneLine(given, fullNameMax)
		if !ok {
			problem(w, "fullname")
			return
		}
		set("full_name", text)
	}
	if given, has := sent["birthYear"]; has {
		var year *int64
		if given != nil {
			value, ok := whole(given, birthYearMin, int64(time.Now().Year()))
			if !ok {
				problem(w, "birthYear")
				return
			}
			year = &value
		}
		set("birth_year", year)
	}

	if given, has := sent["theme"]; has {
		var theme *string
		plain := false
		if key, isText := given.(string); isText && key == "default" {
			if !a.site(ctx).OfferDefault {
				problem(w, "theme")
				return
			}
			plain = true
		} else if isText && key != "" {
			if chosen := a.readTheme(ctx, key); chosen == nil || !chosen.Offered {
				problem(w, "theme")
				return
			}
			theme = &key
		} else if given != nil && !isText {
			problem(w, "theme")
			return
		}
		set("theme", theme)
		set("theme_default", plain)
	}

	must1(a.db.Exec(ctx, `update users set `+strings.Join(sets, ", ")+` where id = $1`, args...))
	writeJSON(w, http.StatusOK, map[string]any{"handle": handle, "public": public})
}

// handleUser is a user's profile: who they are. For anyone if the profile is public; otherwise only for
// the user themselves.
func (a *app) handleUser(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	asker := idOf(a.who(r))
	p := a.profileUser(ctx, r.PathValue("handle"), asker)
	if p == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	mine := p.ID == asker
	var followed bool
	must(a.db.QueryRow(ctx, `select exists (select 1 from follows where follower_id = $1 and followed_id = $2)`, asker, p.ID).Scan(&followed))
	out := map[string]any{
		"handle": p.Handle,
		"name":   shownName(p.DisplayName, p.Handle),
		// The decade they were born in (1980 for the 1980s), if they have given a year and chosen to show it.
		"decade":        nil,
		"public":        p.Public,
		"mine":          mine,
		"bio":           p.Bio,
		"link":          p.Link,
		"avatar":        avatarFor(p.Avatar, p.AvatarPending, p.ID, asker),
		"followsPublic": p.FollowsPublic,
		// Whether the one who asks follows this user. Only a public profile can be followed.
		"followed":  followed,
		"canFollow": p.Public && !mine,
	}
	if p.DecadePublic && p.BirthYear != nil && *p.BirthYear != 0 {
		out["decade"] = *p.BirthYear / 10 * 10
	}
	// Whether their own image is waiting for a moderator, or the last was refused: for the user only.
	if mine {
		out["avatarPending"] = p.AvatarPending > 0
		out["avatarRefused"] = p.AvatarRefused
	}
	// How many follow this user and how many they follow: for others only if the user shows who they are.
	if p.FollowsPublic || mine {
		var followers, following int
		must(a.db.QueryRow(ctx, `select (select count(*) from follows where followed_id = $1), (select count(*) from follows where follower_id = $1)`,
			p.ID).Scan(&followers, &following))
		out["followers"], out["following"] = followers, following
	}
	writeJSON(w, http.StatusOK, out)
}

// handleUserList is a page of one of a user's lists, as {"items": [...], "total": how many in all}:
//
//	remixes     their public remixes, the latest made public first
//	followers   who follows them, the latest first
//	following   who they follow, the latest first
//
// The remixes are for anyone who may see the profile. Who follows whom is for anyone if the profile shows
// it, and always for the user themselves; only those whose own profiles are public are named, and "others"
// is how many more there are.
func (a *app) handleUserList(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	which := r.PathValue("which")
	if which != "remixes" && which != "tracks" && which != "followers" && which != "following" {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	asker := idOf(a.who(r))
	p := a.profileUser(ctx, r.PathValue("handle"), asker)
	if p == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if which == "remixes" || which == "tracks" {
		// Their own tracks, which were made from nothing, are listed apart from their remixes.
		kind := onlyRemixes
		if which == "tracks" {
			kind = onlyOriginals
		}
		writeJSON(w, http.StatusOK, a.remixList(r, 0, `r.user_id = $1 and `+kind, p.ID))
		return
	}
	if !p.FollowsPublic && p.ID != asker {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	mine, theirs := "followed_id", "follower_id"
	if which == "following" {
		mine, theirs = theirs, mine
	}
	named := ` from follows f join users u on u.id = f.` + theirs + ` where f.` + mine + ` = $1 and u.public and u.handle is not null`
	var everyone, total int
	must(a.db.QueryRow(ctx, `select (select count(*) from follows where `+mine+` = $1), (select count(*)`+named+`)`, p.ID).Scan(&everyone, &total))

	offset, limit := paging(r)
	rows := must1(a.db.Query(ctx, `select u.id, u.handle, u.display_name, u.bio, u.avatar, u.avatar_pending`+named+
		` order by f.created desc, u.handle offset $2 limit $3`, p.ID, offset, limit))
	items := []map[string]any{}
	for rows.Next() {
		var id, pending int64
		var handle, avatar *string
		var name, bio string
		must(rows.Scan(&id, &handle, &name, &bio, &avatar, &pending))
		items = append(items, map[string]any{"handle": handle, "name": shownName(name, handle), "bio": bio,
			"avatar": avatarFor(avatar, pending, id, asker)})
	}
	must(rows.Err())

	writeJSON(w, http.StatusOK, map[string]any{
		"handle": p.Handle,
		"name":   shownName(p.DisplayName, p.Handle),
		"avatar": avatarFor(p.Avatar, p.AvatarPending, p.ID, asker),
		"items":  items,
		"total":  total,
		"others": everyone - total,
	})
}

// handleFollow follows a user, or stops following them. Only a user whose profile is public can be
// followed, and not oneself. Following twice, or stopping when not following, is not an error.
func (a *app) handleFollow(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	var id int64
	var public bool
	if !found(a.db.QueryRow(ctx, `select id, public from users where handle = $1`, r.PathValue("handle")).Scan(&id, &public)) {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	if r.Method == http.MethodPut {
		if id == who.ID {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if !public {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		must1(a.db.Exec(ctx, `insert into follows (follower_id, followed_id, created) values ($1, $2, $3) on conflict do nothing`, who.ID, id, now()))
	} else {
		must1(a.db.Exec(ctx, `delete from follows where follower_id = $1 and followed_id = $2`, who.ID, id))
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleMyAvatar chooses the logged-in user's own picture: {"cover": {...}}, or {"cover": null} for the
// one that is made from their handle.
func (a *app) handleMyAvatar(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	var was *string
	var wasPending int64
	must(a.db.QueryRow(ctx, `select avatar, avatar_pending from users where id = $1`, who.ID).Scan(&was, &wasPending))

	text, ok := a.readCover(w, r, fmt.Sprintf("user-%d", who.ID), userKinds)
	if !ok {
		return
	}
	if samePicture(was, text) {
		writeJSON(w, http.StatusOK, map[string]any{"avatar": rawOr(text, "null"), "avatarPending": wasPending > 0})
		return
	}

	// An image of the user's own waits for a moderator; anything else is the site's own drawing.
	var pending int64
	if kind, _ := coverOf(text); kind == "image" {
		pending = now()
	}
	must1(a.db.Exec(ctx, `update users set avatar = $2, avatar_pending = $3, avatar_refused = false where id = $1`, who.ID, text, pending))
	a.removeCoverFile(was, text)
	writeJSON(w, http.StatusOK, map[string]any{"avatar": rawOr(text, "null"), "avatarPending": pending > 0})
}
