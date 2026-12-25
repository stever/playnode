package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Remixes: tracks that users have made from others, kept under their accounts. A remix plays the version of
// the piece that its source had when it was made, with its maker's changes as its settings, so a later
// change to the source does not touch it. It is private to its maker until they make it public.
//
// A user's own tracks are kept here too: a track that starts with them has no source (source_kind "none")
// and a piece of its own, put there by the publish command (see commands.go). The site never calls one a
// remix. Remixes are made from it as from any other, and name it as where they come from.

// sourceNone is the source_kind of a track that was not made from another.
const sourceNone = "none"

// original says whether it is a user's own track, not a remix of anything.
func (x *remix) original() bool { return x.SourceKind == sourceNone }

// Conditions for lists: remixes only, or users' own tracks only.
const (
	onlyRemixes   = `r.source_kind <> 'none'`
	onlyOriginals = `r.source_kind = 'none'`
)

const (
	trackSettingsMax = 100000
	remixesEach      = 1000 // How many remixes one user may keep.
	remixTitleMax    = 80
	remixKeyLength   = 10
)

type remix struct {
	ID                      int64
	Key                     string
	Slug                    *string
	UserID                  int64
	Title, Piece, Settings  string
	BPM                     *float64
	Length                  float64
	SourceKind, SourceRef   string
	SourceTitle             string
	OriginSlug, OriginTitle string
	Public                  bool
	Published               *int64
	Cover                   *string
	CoverPending            int64
	CoverRefused            bool
	Licence                 *string
	LicenceBound            string
	Created, Updated        int64
	About                   string // What it says about itself: a user's own track.
}

const remixColumns = `r.id, r.key, r.slug, r.user_id, r.title, r.piece, r.settings, r.bpm, r.length, r.source_kind, r.source_ref,
	r.source_title, r.origin_slug, r.origin_title, r.public, r.published, r.cover, r.cover_pending, r.cover_refused,
	r.licence, r.licence_bound, r.created, r.updated, r.about`

func scanRemix(row pgx.Row, more ...any) (remix, error) {
	var x remix
	err := row.Scan(append([]any{&x.ID, &x.Key, &x.Slug, &x.UserID, &x.Title, &x.Piece, &x.Settings, &x.BPM, &x.Length,
		&x.SourceKind, &x.SourceRef, &x.SourceTitle, &x.OriginSlug, &x.OriginTitle, &x.Public, &x.Published, &x.Cover,
		&x.CoverPending, &x.CoverRefused, &x.Licence, &x.LicenceBound, &x.Created, &x.Updated, &x.About}, more...)...)
	return x, err
}

// remixByKey is a remix, if this user may see it: it is theirs, or it is public.
func (a *app) remixByKey(ctx context.Context, key string, asker int64) *remix {
	x, err := scanRemix(a.db.QueryRow(ctx, `select `+remixColumns+` from remixes r where r.key = $1`, key))
	if !found(err) || (x.UserID != asker && !x.Public) {
		return nil
	}
	return &x
}

// remixByPath is the remix at /<handle>/<slug>, if this user may see it.
func (a *app) remixByPath(ctx context.Context, handle, slug string, asker int64) *remix {
	x, err := scanRemix(a.db.QueryRow(ctx,
		`select `+remixColumns+` from remixes r join users u on u.id = r.user_id where u.handle = $1 and r.slug = $2`, handle, slug))
	if !found(err) || (x.UserID != asker && !x.Public) {
		return nil
	}
	return &x
}

// remixPath is the address of a remix's page, without the stroke at its start: under its user's handle, by
// its own name. A remix of a user who has no handle is reached by its key.
func (a *app) remixPath(ctx context.Context, x *remix) string {
	if handle := a.handleOf(ctx, x.UserID); handle != nil && x.Slug != nil && *x.Slug != "" {
		return *handle + "/" + *x.Slug
	}
	return "remix/" + x.Key
}

// remixSlugs are the names that a user's remixes have in their addresses, leaving out one remix.
func (a *app) remixSlugs(ctx context.Context, user int64, but string) map[string]bool {
	rows := must1(a.db.Query(ctx, `select slug from remixes where user_id = $1 and key <> $2 and slug is not null`, user, but))
	taken := map[string]bool{}
	for rows.Next() {
		var slug string
		must(rows.Scan(&slug))
		taken[slug] = true
	}
	must(rows.Err())
	return taken
}

// remixJSON is a remix in the form the page takes a track in, with what makes it a remix. Its files are
// served under an address of its own, so that the page keeps what is changed about it apart from what is
// changed about its source, which plays the same piece. "slug" is the address of its page, as for a track.
func (a *app) remixJSON(ctx context.Context, x *remix, asker int64, withSettings bool) map[string]any {
	mine := x.UserID == asker

	sourcePath := "/" + x.SourceRef
	if x.SourceKind == "remix" {
		sourcePath = "/remix/" + x.SourceRef
		source, err := scanRemix(a.db.QueryRow(ctx, `select `+remixColumns+` from remixes r where r.key = $1`, x.SourceRef))
		if found(err) {
			sourcePath = "/" + a.remixPath(ctx, &source)
		}
	}

	// Where it comes from in the end: one of the site's tracks ("site"), or a user's own track. "there" and
	// "sameVersion" say whether that still plays the version of the piece that the remix plays. If not, it
	// has been published again since, or is no longer there to be seen.
	origin := map[string]any{"title": x.OriginTitle, "path": "/" + x.OriginSlug, "slug": x.OriginSlug, "site": true, "there": false, "sameVersion": false}
	if key, own := strings.CutPrefix(x.OriginSlug, "~"); own {
		origin["site"], origin["slug"], origin["path"] = false, "", "/remix/"+key
		if first := a.remixByKey(ctx, key, asker); first != nil {
			origin["there"] = true
			origin["sameVersion"] = first.Piece == x.Piece
			origin["path"] = "/" + a.remixPath(ctx, first)
		}
	} else if t := a.trackBySlug(ctx, x.OriginSlug); t != nil {
		origin["there"] = true
		origin["sameVersion"] = t.pieceOf() == x.Piece
	}

	about := map[string]any{
		"key":       x.Key,
		"name":      x.Slug,
		"mine":      mine,
		"public":    x.Public,
		"source":    map[string]any{"title": x.SourceTitle, "path": sourcePath},
		"origin":    origin,
		"updated":   x.Updated,
		"published": x.Published,
	}
	if x.original() {
		// A user's own track: made from nothing, and so not a remix.
		about["original"], about["source"], about["origin"] = true, nil, nil
	}
	if mine {
		about["coverPending"] = x.CoverPending > 0
		about["coverRefused"] = x.CoverRefused
	}
	// Who made it, if they let themselves be known.
	if by := a.publicPerson(ctx, x.UserID); by != nil {
		about["by"] = by
	}

	// An image of its user's own that no moderator has accepted yet is sent only to that user.
	var cover any
	if x.CoverPending == 0 || mine {
		cover = rawOr(x.Cover, "null")
	}

	out := map[string]any{
		"slug":  a.remixPath(ctx, x),
		"title": x.Title,
		"about": x.About,
		"bpm":   x.BPM,
		"piece": "/remixes/" + x.Key + "/piece/",
		// The same files under the piece's own address, which stays when the remix is renamed or removed:
		// a sound taken from it into another track is fetched from there.
		"files":   "/pieces/" + x.Piece + "/",
		"time":    x.Length,
		"cover":   cover,
		"remix":   about,
		"licence": licenceFor(x.Licence, x.LicenceBound, mine, mine),
	}
	if withSettings {
		out["settings"] = objectOr(x.Settings)
	}
	return out
}

// remixList is a part of a list of remixes: {"items": [...], "total": how many in all}. Only public ones
// that meet a condition, as anyone sees them; or, with a viewer, all of that user's that meet a condition
// which takes no values (see onlyRemixes), as they see them.
// Which part is ?offset=..&limit=.., and the order ?sort=..&order=asc or desc, where sort is "published"
// (when it was made public, which is the order if none is given, the latest first), "title", "by" (its
// maker's handle, where their profile is public), "time" (its length) or "remixes" (how many public remixes
// have been made from it). Each item says how many those are, so that a list can be shown as a tree.
func (a *app) remixList(r *http.Request, viewer int64, condition string, args ...any) map[string]any {
	ctx := r.Context()
	where := `r.public and ` + condition
	if viewer != 0 {
		args = []any{viewer}
		where = `r.user_id = $1`
		if condition != "" {
			where += ` and ` + condition
		}
	}

	const children = `(select count(*) from remixes c where c.source_kind = 'remix' and c.source_ref = r.key and c.public)`
	// One that is not public has not been released: it goes by when it was last changed.
	const published = `coalesce(r.published, r.updated)`
	columns := map[string]string{
		"published": published,
		// Letter by letter, as the earlier server put them in order, whatever the database's language is.
		"title":   `lower(r.title) collate "C"`,
		"by":      `coalesce((select u.handle from users u where u.id = r.user_id and u.public), '') collate "C"`,
		"time":    `r.length`,
		"remixes": children,
		// The order their user has put them in (a user's own tracks, on their profile).
		"own": `r.sort_order`,
	}
	query := r.URL.Query()
	sort := query.Get("sort")
	if columns[sort] == "" {
		sort = "published"
	}
	direction := query.Get("order")
	if direction == "" && sort == "published" {
		direction = "desc"
	}
	if direction != "desc" || sort == "own" {
		direction = "asc"
	}

	var total int
	must(a.db.QueryRow(ctx, `select count(*) from remixes r where `+where, args...).Scan(&total))

	offset, limit := paging(r)
	rows := must1(a.db.Query(ctx, `select `+remixColumns+`, `+children+` from remixes r where `+where+
		` order by `+columns[sort]+` `+direction+`, `+published+` desc, r.id desc offset `+strconv.Itoa(offset)+` limit `+strconv.Itoa(limit), args...))
	type listed struct {
		remix    remix
		children int
	}
	list := must1(pgx.CollectRows(rows, func(row pgx.CollectableRow) (listed, error) {
		var each listed
		var err error
		each.remix, err = scanRemix(row, &each.children)
		return each, err
	}))

	items := []map[string]any{}
	for i := range list {
		item := a.remixJSON(ctx, &list[i].remix, viewer, false)
		item["remix"].(map[string]any)["remixes"] = list[i].children
		items = append(items, item)
	}
	return map[string]any{"items": items, "total": total}
}

func newRemixKey() string {
	const letters = "abcdefghijklmnopqrstuvwxyz0123456789"
	bytes := make([]byte, remixKeyLength)
	rand.Read(bytes)
	for i, b := range bytes {
		// 252 is the most that 36 goes into evenly: above it, draw again, so that no letter is likelier.
		for b >= 252 {
			one := make([]byte, 1)
			rand.Read(one)
			b = one[0]
		}
		bytes[i] = letters[int(b)%len(letters)]
	}
	return string(bytes)
}

func (a *app) handleMyRemixes(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, a.remixList(r, who.ID, onlyRemixes))
}

// handleMyOrder puts the logged-in user's own tracks, or their remixes (which of the two is the condition),
// in the order sent: see putOrder.
func (a *app) handleMyOrder(condition string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		a.putOrder(w, r,
			`select r.key from remixes r where r.user_id = $1 and `+condition+` order by r.sort_order, coalesce(r.published, r.updated) desc, r.id desc`,
			`update remixes set sort_order = $3 where user_id = $1 and key = $2`)
	}
}

// putOrder puts things of the logged-in user's in the order sent, {"keys": [...]}: those first, as sent, and
// any that were not sent after them, as they were. "list" gives the keys of what is theirs, in the order they
// are in now, for the user $1; "place" puts the one of key $2 at place $3.
func (a *app) putOrder(w http.ResponseWriter, r *http.Request, list, place string) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	data, ok := readBody(w, r, 1<<16)
	if !ok {
		return
	}
	var sent struct {
		Keys []string `json:"keys"`
	}
	if json.Unmarshal(data, &sent) != nil || sent.Keys == nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	rows := must1(a.db.Query(ctx, list, who.ID))
	have := must1(pgx.CollectRows(rows, pgx.RowTo[string]))
	theirs := map[string]bool{}
	for _, key := range have {
		theirs[key] = true
	}
	order := []string{}
	placed := map[string]bool{}
	for _, key := range sent.Keys {
		if theirs[key] && !placed[key] {
			placed[key] = true
			order = append(order, key)
		}
	}
	for _, key := range have {
		if !placed[key] {
			order = append(order, key)
		}
	}
	tx := must1(a.db.Begin(ctx))
	defer tx.Rollback(ctx)
	for i, key := range order {
		must1(tx.Exec(ctx, place, who.ID, key, i+1))
	}
	must(tx.Commit(ctx))
	writeJSON(w, http.StatusOK, map[string]any{"keys": order})
}

// handleMyTracks lists the logged-in user's own tracks: those that were not made from another.
func (a *app) handleMyTracks(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, a.remixList(r, who.ID, onlyOriginals))
}

// handleNewRemix makes a remix from a track or from a remix that the user may see. It is sent as
// {"source": {"track": slug} or {"remix": key}, "title": ..., "settings": {...}}: the settings are the
// track as the page has it, with what the user has changed. "slug", if sent, is its name in its address;
// otherwise one is made from its title. The user must have chosen a handle, which is the first part of
// that address.
func (a *app) handleNewRemix(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	data, ok := readBody(w, r, trackSettingsMax+10000)
	if !ok {
		return
	}
	var sent struct {
		Source   map[string]any  `json:"source"`
		Title    any             `json:"title"`
		Settings json.RawMessage `json:"settings"`
		Slug     any             `json:"slug"`
		Licence  any             `json:"licence"`
	}
	if json.Unmarshal(data, &sent) != nil || sent.Source == nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	title, _ := sent.Title.(string)
	title = strings.TrimSpace(title)
	if title == "" || utf8.RuneCountInString(title) > remixTitleMax {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	settings := "{}"
	if sent.Settings != nil {
		var object map[string]json.RawMessage
		if json.Unmarshal(sent.Settings, &object) != nil || object == nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if len(sent.Settings) > trackSettingsMax {
			w.WriteHeader(http.StatusRequestEntityTooLarge)
			return
		}
		if !settingsAreOwn(sent.Settings) {
			problem(w, "sounds")
			return
		}
		settings = string(sent.Settings)
	}

	handle := a.handleOf(ctx, who.ID)
	if handle == nil {
		problem(w, "handle")
		return
	}

	taken := a.remixSlugs(ctx, who.ID, "")
	if len(taken) >= remixesEach {
		w.WriteHeader(http.StatusConflict)
		return
	}
	var slug string
	if sent.Slug == nil {
		slug = remixSlug(title, taken)
	} else {
		text, isText := sent.Slug.(string)
		if !isText || !remixSlugPattern.MatchString(text) {
			problem(w, "slug")
			return
		}
		if taken[text] || reservedRemixNames[text] {
			w.WriteHeader(http.StatusConflict)
			return
		}
		slug = text
	}

	// What it is made from. It plays the version of the piece that the source plays now. The source's
	// licence says whether it may be made at all, and what licence it may take.
	var from remix // Only what a new remix takes from its source.
	var sourceLicence *string
	var sourceBound string
	var own bool
	if name, isText := sent.Source["track"].(string); isText {
		t := a.trackBySlug(ctx, name)
		if t == nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		own, sourceLicence = who.has("publisher"), t.Licence
		from = remix{Piece: t.pieceOf(), BPM: t.BPM, Length: t.Length, SourceKind: "track", SourceRef: t.Slug,
			SourceTitle: t.Title, OriginSlug: t.Slug, OriginTitle: t.Title}
	} else if key, isText := sent.Source["remix"].(string); isText {
		source := a.remixByKey(ctx, key, who.ID)
		if source == nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		own, sourceLicence, sourceBound = source.UserID == who.ID, source.Licence, source.LicenceBound
		from = remix{Piece: source.Piece, BPM: source.BPM, Length: source.Length, SourceKind: "remix", SourceRef: source.Key,
			SourceTitle: source.Title, OriginSlug: source.OriginSlug, OriginTitle: source.OriginTitle}
		if source.original() {
			// Made from a user's own track: that is where it comes from.
			from.OriginSlug, from.OriginTitle = "~"+source.Key, source.Title
		}
	} else {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	if !mayRemix(sourceLicence, own) {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	bound := boundOfRemix(sourceLicence, sourceBound, own)
	chosen := defaultLicence(bound)
	if sent.Licence != nil {
		chosen, _ = sent.Licence.(string)
	}
	if !allows(optionsFor(bound), chosen) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	key := newRemixKey()
	must1(a.db.Exec(ctx,
		`insert into remixes (key, slug, user_id, title, settings, licence, licence_bound, created, updated,
		     piece, bpm, length, source_kind, source_ref, source_title, origin_slug, origin_title)
		 values ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
		key, slug, who.ID, title, settings, chosen, bound, now(),
		from.Piece, from.BPM, from.Length, from.SourceKind, from.SourceRef, from.SourceTitle, from.OriginSlug, from.OriginTitle))
	writeJSON(w, http.StatusCreated, map[string]any{"key": key, "slug": *handle + "/" + slug})
}

func (a *app) handleRemix(w http.ResponseWriter, r *http.Request) {
	asker := idOf(a.who(r))
	x := a.remixByKey(r.Context(), r.PathValue("key"), asker)
	if x == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	writeJSON(w, http.StatusOK, a.remixJSON(r.Context(), x, asker, true))
}

func (a *app) handleUserRemix(w http.ResponseWriter, r *http.Request) {
	asker := idOf(a.who(r))
	x := a.remixByPath(r.Context(), r.PathValue("handle"), r.PathValue("slug"), asker)
	if x == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	writeJSON(w, http.StatusOK, a.remixJSON(r.Context(), x, asker, true))
}

// handleTrackRemixes lists the public remixes made from one of the site's tracks. Those made from a remix
// of it are under that remix.
func (a *app) handleTrackRemixes(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	if !a.hasTrack(r.Context(), slug) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	writeJSON(w, http.StatusOK, a.remixList(r, 0, `r.source_kind = 'track' and r.source_ref = $1`, slug))
}

// handleRemixRemixes lists the public remixes that were made from a remix, for anyone who may see it.
func (a *app) handleRemixRemixes(w http.ResponseWriter, r *http.Request) {
	x := a.remixByKey(r.Context(), r.PathValue("key"), idOf(a.who(r)))
	if x == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	writeJSON(w, http.StatusOK, a.remixList(r, 0, `r.source_kind = 'remix' and r.source_ref = $1`, x.Key))
}

// handleMyFeed is what is new from those the logged-in user follows: their public remixes, the latest made
// public first. Nothing from one who has since made their profile private.
func (a *app) handleMyFeed(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, a.remixList(r, 0,
		`r.user_id in (select f.followed_id from follows f join users u on u.id = f.followed_id
		               where f.follower_id = $1 and u.public and u.handle is not null)`, who.ID))
}

// handleMyRemix changes one of the logged-in user's remixes (its title, its settings, its licence, whether
// it is public, its name in its address as "slug"), or removes it. A change answers with the address of
// its page.
func (a *app) handleMyRemix(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	key := r.PathValue("key")
	x := a.remixByKey(ctx, key, who.ID)
	if x == nil || x.UserID != who.ID {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	if r.Method == http.MethodDelete {
		must1(a.db.Exec(ctx, `delete from remixes where id = $1`, x.ID))
		a.removeCoverFile(x.Cover, nil)
		w.WriteHeader(http.StatusNoContent)
		return
	}

	data, ok := readBody(w, r, trackSettingsMax)
	if !ok {
		return
	}
	var sent map[string]json.RawMessage
	if json.Unmarshal(data, &sent) != nil || sent == nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	bad := func() { w.WriteHeader(http.StatusBadRequest) }
	stamp := now()
	sets := []string{"updated = $2"}
	args := []any{x.ID, stamp}
	set := func(column string, value any) {
		args = append(args, value)
		sets = append(sets, fmt.Sprintf("%s = $%d", column, len(args)))
	}

	if raw, has := sent["title"]; has {
		var title string
		if json.Unmarshal(raw, &title) != nil || strings.TrimSpace(title) == "" || utf8.RuneCountInString(strings.TrimSpace(title)) > remixTitleMax {
			bad()
			return
		}
		set("title", strings.TrimSpace(title))
	}
	if raw, has := sent["settings"]; has {
		var object map[string]json.RawMessage
		if json.Unmarshal(raw, &object) != nil || object == nil || !settingsAreOwn(raw) {
			bad()
			return
		}
		set("settings", string(raw))
	}
	if raw, has := sent["public"]; has {
		var public *bool
		if json.Unmarshal(raw, &public) != nil || public == nil {
			bad()
			return
		}
		set("public", *public)
		// When it was made public, which lists of new remixes go by.
		if *public && !x.Public {
			set("published", stamp)
		}
	}
	if raw, has := sent["licence"]; has {
		// Only a licence that what it was made from allows.
		var id string
		if json.Unmarshal(raw, &id) != nil || !allows(optionsFor(x.LicenceBound), id) {
			bad()
			return
		}
		set("licence", id)
	}
	if raw, has := sent["slug"]; has {
		var slug string
		if json.Unmarshal(raw, &slug) != nil || !remixSlugPattern.MatchString(slug) {
			bad()
			return
		}
		if reservedRemixNames[slug] || a.remixSlugs(ctx, who.ID, key)[slug] {
			w.WriteHeader(http.StatusConflict)
			return
		}
		set("slug", slug)
	}

	must1(a.db.Exec(ctx, `update remixes set `+strings.Join(sets, ", ")+` where id = $1`, args...))
	writeJSON(w, http.StatusOK, map[string]any{"slug": a.remixPath(ctx, a.remixByKey(ctx, key, who.ID))})
}

// handleMyRemixCover chooses the picture of one of the logged-in user's remixes.
func (a *app) handleMyRemixCover(w http.ResponseWriter, r *http.Request) {
	who, ok := a.need(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	key := r.PathValue("key")
	x := a.remixByKey(ctx, key, who.ID)
	if x == nil || x.UserID != who.ID {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	text, ok := a.readCover(w, r, "remix-"+key, trackKinds)
	if !ok {
		return
	}
	if samePicture(x.Cover, text) {
		writeJSON(w, http.StatusOK, map[string]any{"cover": rawOr(text, "null"), "coverPending": x.CoverPending > 0})
		return
	}

	// An image of the user's own waits for a moderator; anything else is the site's own drawing.
	var pending int64
	if kind, _ := coverOf(text); kind == "image" {
		pending = now()
	}
	must1(a.db.Exec(ctx, `update remixes set cover = $2, cover_pending = $3, cover_refused = false where id = $1`, x.ID, text, pending))
	a.removeCoverFile(x.Cover, text)
	writeJSON(w, http.StatusOK, map[string]any{"cover": rawOr(text, "null"), "coverPending": pending > 0})
}

// handlePublishRemix makes a remix the site's own track: the track it comes from plays what the remix
// plays from then on, the same version of the piece with the remix's settings. Every visitor starts from
// that, but for those who have saved changes of their own to the track. Only for a publisher, and a remix
// that they may see. Their own saved changes to the track are cleared, so that they see it as visitors do.
// The remix itself stays as it is.
func (a *app) handlePublishRemix(w http.ResponseWriter, r *http.Request) {
	who := a.who(r)
	if !who.has("publisher") {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	ctx := r.Context()
	x := a.remixByKey(ctx, r.PathValue("key"), who.ID)
	if x == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if !a.hasTrack(ctx, x.OriginSlug) {
		w.WriteHeader(http.StatusConflict)
		return
	}
	// Someone else's remix only if its licence lets others build on it.
	if !mayRemix(x.Licence, x.UserID == who.ID) {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	// Which sounds were open on the remix's page is not part of the track.
	settings := map[string]json.RawMessage{}
	json.Unmarshal([]byte(x.Settings), &settings)
	delete(settings, "open")

	tx := must1(a.db.Begin(ctx))
	defer tx.Rollback(ctx)
	must1(tx.Exec(ctx, `update tracks set piece = $2, settings = $3, updated = $4 where slug = $1`, x.OriginSlug, x.Piece, marshal(settings), now()))
	must1(tx.Exec(ctx, `delete from users_tracks where user_id = $1 and track_slug = $2`, who.ID, x.OriginSlug))
	must(tx.Commit(ctx))
	writeJSON(w, http.StatusOK, map[string]any{"slug": x.OriginSlug})
}

// handleRemixPiece serves the files of the piece that a remix plays, under an address of the remix's own.
// They are the same files that its source is played from, which anyone may fetch, so this asks for no
// login: what is private about a remix is its settings.
func (a *app) handleRemixPiece(w http.ResponseWriter, r *http.Request) {
	var piece string
	if !found(a.db.QueryRow(r.Context(), `select piece from remixes where key = $1`, r.PathValue("key")).Scan(&piece)) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	a.servePieceFile(w, r, piece+"/"+r.PathValue("path"))
}
