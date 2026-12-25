package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// What the server does when it is given a word after its name, in place of serving:
//
//	user-password <email address> ["Full Name"]    set a user's password, making the user if there is none
//	user-add <email address> ["Full Name"]         make a user who logs in by an emailed link, with no password
//	mail-test <email address>                      send a message, to show that the mail settings work
//	user-role <email address> <role> [--remove]    give a user a role, or take it away
//	user-otp-off <email address>                   take a user's second login step away, when they have lost it
//	publish [--library DIR] [--remove] [track ...] publish tracks of the music-from-code project
//	presets-import <folder>                        add the visuals' presets that are missing, from a folder
//	site-export <file>                             write the site's settings to a file
//	site-import <file>                             make the site's settings those of a file
//	themes                                         list the site's themes
//	theme-import <folder> [--name NAME] [--use]    bring a theme in from a folder
//	theme-export <key or name> [folder]            write a theme to a folder
//	theme-export --all [folder]                    write every theme, each to a folder of its own
//	backup [folder]                                write the database, settings and themes to a folder
//	restore <folder> --replace                     make the database what a backup holds
//	import-sqlite <folder> [--replace]             bring in what the earlier server kept in its two files

const usage = `usage: playnode-server                                    serve the site
       playnode-server user-password <email> ["Full Name"]
       playnode-server user-add <email> ["Full Name"]
       playnode-server mail-test <email>
       playnode-server user-role <email> publisher|moderator|admin|uploader [--remove]
       playnode-server user-otp-off <email>
       playnode-server publish [--library DIR] [--remove] [track ...]
       playnode-server presets-import <folder>
       playnode-server site-export <file>
       playnode-server site-import <file>
       playnode-server themes
       playnode-server theme-import <folder> [--name NAME] [--use]
       playnode-server theme-export <key or name> [folder]
       playnode-server theme-export --all [folder]
       playnode-server backup [folder]
       playnode-server restore <folder> --replace
       playnode-server import-sqlite <folder> [--replace]`

func runCommand(ctx context.Context, cfg config, name string, args []string) error {
	commands := map[string]func(context.Context, config, *pgxpool.Pool, []string) error{
		"user-password":  commandUserPassword,
		"user-add":       commandUserAdd,
		"mail-test":      commandMailTest,
		"user-role":      commandUserRole,
		"user-otp-off":   commandUserOtpOff,
		"publish":        commandPublish,
		"presets-import": commandPresetsImport,
		"import-sqlite":  commandImportSqlite,
		"site-export":    commandSiteExport,
		"site-import":    commandSiteImport,
		"themes":         commandThemes,
		"theme-import":   commandThemeImport,
		"theme-export":   commandThemeExport,
		"backup":         commandBackup,
		"restore":        commandRestore,
	}
	command := commands[name]
	if command == nil {
		return errors.New(usage)
	}
	db, err := openDatabase(ctx, cfg.database)
	if err != nil {
		return err
	}
	defer db.Close()
	return command(ctx, cfg, db, args)
}

// commandUserPassword sets the password for a user, making the user if needed. Any logins they have are ended.
func commandUserPassword(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	if len(args) != 1 && len(args) != 2 {
		return errors.New(usage)
	}
	username := args[0]
	var id int64
	err := db.QueryRow(ctx, `select id from users where username = $1`, username).Scan(&id)
	exists := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if !exists && len(args) < 2 {
		return fmt.Errorf("There is no user %s. Give a full name as well to make one.", username)
	}

	// What is typed is not shown, where this is run at a terminal.
	reader := bufio.NewReader(os.Stdin)
	ask := func(words string) (string, error) {
		fmt.Fprint(os.Stderr, words)
		hide := exec.Command("stty", "-echo")
		hide.Stdin = os.Stdin
		if hide.Run() == nil {
			defer func() {
				show := exec.Command("stty", "echo")
				show.Stdin = os.Stdin
				show.Run()
				fmt.Fprintln(os.Stderr)
			}()
		}
		line, err := reader.ReadString('\n')
		return strings.TrimRight(line, "\r\n"), err
	}
	password, err := ask("New password: ")
	if err != nil {
		return err
	}
	if len([]rune(password)) < 8 {
		return errors.New("The password must have at least 8 characters.")
	}
	if again, err := ask("Repeat password: "); err != nil || again != password {
		return errors.New("The passwords do not match.")
	}
	hashed, err := hashPassword(password)
	if err != nil {
		return err
	}

	if !exists {
		_, err = db.Exec(ctx, `insert into users (username, password, full_name, date_created) values ($1, $2, $3, $4)`, username, hashed, args[1], now())
		fmt.Println("Made the user", username)
		return err
	}
	if _, err := db.Exec(ctx, `update users set password = $2 where id = $1`, id, hashed); err != nil {
		return err
	}
	_, err = db.Exec(ctx, `delete from sessions where user_id = $1`, id)
	fmt.Println("Changed the password of", username)
	return err
}

// commandUserAdd makes a user who logs in by a link sent to their address, and has no password. It is how
// a site that is closed to new users (SIGNUP=closed) lets someone in.
func commandUserAdd(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	if len(args) != 1 && len(args) != 2 {
		return errors.New(usage)
	}
	email := emailOf(args[0])
	if email == "" {
		return fmt.Errorf("%s is not an email address.", args[0])
	}
	var exists bool
	if err := db.QueryRow(ctx, `select exists (select 1 from users where lower(username) = $1)`, email).Scan(&exists); err != nil {
		return err
	}
	if exists {
		return fmt.Errorf("There is already a user %s.", email)
	}
	name := ""
	if len(args) == 2 {
		name = args[1]
	}
	_, err := db.Exec(ctx, `insert into users (username, password, full_name, date_created) values ($1, '', $2, $3)`, email, name, now())
	if err == nil {
		fmt.Println("Made the user", email)
	}
	return err
}

// commandMailTest sends a message to an address, to show that the mail settings work.
func commandMailTest(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	if len(args) != 1 || emailOf(args[0]) == "" {
		return errors.New(usage)
	}
	if !cfg.mail.set() {
		return errors.New("Mail is not set up: SMTP_HOST is not set.")
	}
	text := "This message was sent by playnode-server mail-test, to show that the site can send mail.\n\n" +
		"Login links will start with " + cfg.siteURL + "/login/verify\n"
	if err := cfg.mail.send(emailOf(args[0]), "A test message", text); err != nil {
		return err
	}
	fmt.Println("Sent to", emailOf(args[0]), "through", cfg.mail.host)
	return nil
}

// commandUserRole gives a user a role, or takes it away. A role says what a user may do beyond what any
// user may:
//
//	publisher   may make a remix the site's own track, which every visitor then starts from
//	moderator   may accept or refuse the images that users send as pictures
//	admin       may change what the site calls itself and how it looks, from the site (see admin.go)
func commandUserRole(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	remove := false
	var rest []string
	for _, arg := range args {
		if arg == "--remove" {
			remove = true
		} else {
			rest = append(rest, arg)
		}
	}
	if len(rest) != 2 || !set("publisher", "moderator", "admin", "uploader")[rest[1]] {
		return errors.New(usage)
	}
	var id int64
	var has string
	if err := db.QueryRow(ctx, `select id, roles from users where username = $1`, rest[0]).Scan(&id, &has); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("There is no user %s.", rest[0])
		}
		return err
	}
	roles := []string{}
	for _, role := range splitRoles(has) {
		if role != rest[1] {
			roles = append(roles, role)
		}
	}
	if !remove {
		roles = append(roles, rest[1])
	}
	if _, err := db.Exec(ctx, `update users set roles = $2 where id = $1`, id, strings.Join(roles, ",")); err != nil {
		return err
	}
	if len(roles) == 0 {
		fmt.Println(rest[0], "has no roles")
	} else {
		fmt.Println(rest[0], "has the roles:", strings.Join(roles, ", "))
	}
	return nil
}

// user-otp-off takes a user's second login step away (see otp.go): for someone who has lost both their
// authenticator app and their recovery codes, and has shown whoever runs the site that the account is
// theirs. They log in by their link or password alone from then on, and may set a new one up.
func commandUserOtpOff(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	if len(args) != 1 {
		return errors.New(usage)
	}
	var id int64
	var on bool
	err := db.QueryRow(ctx,
		`select id, exists (select 1 from user_otp where user_id = users.id and enabled is not null)
		 from users where lower(username) = lower($1) order by id limit 1`, args[0]).Scan(&id, &on)
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("There is no user %s.", args[0])
	}
	if err != nil {
		return err
	}
	if !on {
		fmt.Println(args[0], "has no second login step")
	}
	if err := newAuth(db).otpOff(ctx, id); err != nil {
		return err
	}
	if on {
		fmt.Println(args[0], "now logs in without a code")
	}
	return nil
}

// sqliteRows reads rows of an SQLite file with the sqlite3 program, which must be installed.
func sqliteRows(file, query string) ([]map[string]any, error) {
	out, err := exec.Command("sqlite3", "-readonly", "-json", file, query).Output()
	if err != nil {
		var failed *exec.ExitError
		if errors.As(err, &failed) {
			return nil, fmt.Errorf("sqlite3 %s: %s", file, strings.TrimSpace(string(failed.Stderr)))
		}
		return nil, fmt.Errorf("reading %s needs the sqlite3 program: %w", file, err)
	}
	if len(bytes.TrimSpace(out)) == 0 {
		return nil, nil
	}
	decoder := json.NewDecoder(bytes.NewReader(out))
	decoder.UseNumber()
	var rows []map[string]any
	return rows, decoder.Decode(&rows)
}

// commandPublish publishes tracks of the music-from-code project on the site, to be played in the page.
// Name the tracks to publish; with no names, the tracks already on the site are published again. With
// --remove, the named tracks are taken off the site instead; their files are kept, for remixes of them.
//
// For each track it takes the version pinned in that project's library, or else the latest, and has that
// project export it (tools/web-export): the compiled synths and every note of every section. A dials.json
// in the track's folder there, which says what the page's dials do, is added to the export.
//
// Every version published is kept, in the database (see pieces.go). A version is named from what its
// files hold, so publishing the same thing twice makes nothing new. The track plays the version last
// published; a remix made from an earlier one goes on playing that.
//
// Needs that project's SuperCollider container, and the sqlite3 program to read its library.
func commandPublish(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	flags := flag.NewFlagSet("publish", flag.ContinueOnError)
	library := flags.String("library", filepath.Join(cfg.playerDir, "..", "music-from-code"), "the music-from-code project")
	remove := flags.Bool("remove", false, "take the named tracks off the site")
	as := flags.String("as", "", "publish as this user's own tracks (their handle), not as the site's")
	if err := flags.Parse(args); err != nil {
		return err
	}
	slugs := flags.Args()
	a := &app{cfg: cfg, db: db}

	// Whose tracks they are to be, if not the site's.
	var owner int64
	if *as != "" {
		if *remove {
			return errors.New("A user's own track is removed on its page on the site, by that user.")
		}
		if err := db.QueryRow(ctx, `select id from users where handle = $1`, *as).Scan(&owner); err != nil {
			return fmt.Errorf("No user has the handle: %s", *as)
		}
	}

	if *remove {
		for _, slug := range slugs {
			// Its files stay: remixes made from it go on playing them.
			if _, err := db.Exec(ctx, `delete from tracks where slug = $1`, slug); err != nil {
				return err
			}
			fmt.Printf("%s: removed (its pieces are kept)\n", slug)
		}
		return nil
	}

	libraryDir, err := filepath.Abs(*library)
	if err != nil {
		return err
	}
	// For each track in the library: its details, and the folder of the version to publish.
	// The pinned version first, or else the latest.
	rows, err := sqliteRows(filepath.Join(libraryDir, "library.db"),
		`select t.folder, coalesce(t.title, t.folder) as title, coalesce(t.about, '') as about, v.folder as version
		 from tracks t join versions v on v.track_id = t.id
		 where t.gone = 0 and v.gone = 0
		 order by t.folder, (v.id = coalesce(t.pinned_version, -1)) desc, v.folder desc`)
	if err != nil {
		return err
	}
	type libraryTrack struct{ title, about, trackDir, versionDir, version string }
	inLibrary := map[string]libraryTrack{}
	for _, row := range rows {
		folder, _ := row["folder"].(string)
		if _, has := inLibrary[folder]; has {
			continue
		}
		version, _ := row["version"].(string)
		title, _ := row["title"].(string)
		about, _ := row["about"].(string)
		trackDir := filepath.Join(libraryDir, "projects", folder)
		inLibrary[folder] = libraryTrack{title, about, trackDir, filepath.Join(trackDir, version), version}
	}

	if len(slugs) == 0 {
		query, args := `select slug from tracks order by sort_order`, []any{}
		if owner != 0 {
			query, args = `select slug from remixes where user_id = $1 and source_kind = 'none' and slug is not null order by id`, []any{owner}
		}
		found, err := db.Query(ctx, query, args...)
		if err != nil {
			return err
		}
		if slugs, err = pgx.CollectRows(found, pgx.RowTo[string]); err != nil {
			return err
		}
	}

	// A track and a user's profile are both reached by a name at the top of the site (see names.go).
	for _, slug := range slugs {
		if _, has := inLibrary[slug]; !has {
			return fmt.Errorf("Not in the library: %s", slug)
		}
		if owner != 0 {
			// A user's own track is at /<handle>/<name>, among their remixes.
			if !remixSlugPattern.MatchString(slug) || reservedRemixNames[slug] {
				return fmt.Errorf("The name '%s' cannot be the address of a user's track.", slug)
			}
			var remixThere bool
			if err := db.QueryRow(ctx, `select exists (select 1 from remixes where user_id = $1 and slug = $2 and source_kind <> 'none')`,
				owner, slug).Scan(&remixThere); err != nil {
				return err
			}
			if remixThere {
				return fmt.Errorf("%s has a remix at /%s/%s already.", *as, *as, slug)
			}
			continue
		}
		if reserved[slug] {
			return fmt.Errorf("The track name '%s' is used by the site for something else.", slug)
		}
		var taken bool
		if err := db.QueryRow(ctx, `select exists (select 1 from users where handle = $1) and not exists (select 1 from tracks where slug = $1)`,
			slug).Scan(&taken); err != nil {
			return err
		}
		if taken {
			return fmt.Errorf("The track name '%s' is the handle of one of the site's users.", slug)
		}
	}

	for _, slug := range slugs {
		track := inLibrary[slug]
		folder, err := os.MkdirTemp("", "playnode-publish-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(folder)

		// Have the music project write the track's synths and notes, then add the dials.
		export := exec.CommandContext(ctx, filepath.Join(libraryDir, "tools", "web-export"), track.versionDir, folder)
		// With what the track loads into buffers (tables that its sounds read), which the page sends before it plays.
		export.Env = append(os.Environ(), "BUFFERS=1")
		export.Stdout, export.Stderr = os.Stderr, os.Stderr
		if err := export.Run(); err != nil {
			return fmt.Errorf("%s: the export failed: %w", slug, err)
		}
		bundleFile := filepath.Join(folder, "bundle.json")
		data, err := os.ReadFile(bundleFile)
		if err != nil {
			return err
		}
		// Kept as it was written, part by part, so that the same export always makes the same file.
		var bundle map[string]json.RawMessage
		if err := json.Unmarshal(data, &bundle); err != nil {
			return err
		}
		var dials struct {
			Dials json.RawMessage `json:"dials"`
			Pitch json.RawMessage `json:"pitch"`
		}
		if text, err := os.ReadFile(filepath.Join(track.trackDir, "dials.json")); err == nil {
			if err := json.Unmarshal(text, &dials); err != nil {
				return fmt.Errorf("%s: dials.json: %w", slug, err)
			}
		}
		bundle["dials"], bundle["pitch"] = json.RawMessage("[]"), json.RawMessage("{}")
		if dials.Dials != nil {
			bundle["dials"] = dials.Dials
		}
		if dials.Pitch != nil {
			bundle["pitch"] = dials.Pitch
		}
		bundle["title"], _ = json.Marshal(track.title)
		var compact bytes.Buffer
		written, _ := json.Marshal(bundle)
		json.Compact(&compact, written)
		compact.WriteByte('\n')
		if err := os.WriteFile(bundleFile, compact.Bytes(), 0o644); err != nil {
			return err
		}

		var shape struct {
			BPM      float64 `json:"bpm"`
			Sections []struct {
				Bars float64 `json:"bars"`
			} `json:"sections"`
		}
		if err := json.Unmarshal(written, &shape); err != nil || shape.BPM <= 0 {
			return fmt.Errorf("%s: the export has no tempo", slug)
		}
		bars := 0.0
		for _, section := range shape.Sections {
			bars += section.Bars
		}
		length := bars * 240 / shape.BPM

		files, err := readPieceFolder(folder)
		if err != nil {
			return err
		}
		piece := slug + "/" + versionOf(files)
		if owner != 0 {
			// Apart from the pieces of the site's tracks, whatever those are named.
			piece = fmt.Sprintf("u%d-%s/%s", owner, slug, versionOf(files))
		}
		if err := a.keepPiece(ctx, piece, files); err != nil {
			return err
		}

		stamp := now()
		if owner != 0 {
			// The user's own track: new, it is private with all rights reserved until they say otherwise on
			// its page. Published again, it plays the new piece; what they changed about it is kept.
			tag, err := db.Exec(ctx, `update remixes set title = $3, about = $4, bpm = $5, length = $6, piece = $7, updated = $8
				where user_id = $1 and slug = $2 and source_kind = 'none'`, owner, slug, track.title, track.about, shape.BPM, length, piece, stamp)
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				if _, err := db.Exec(ctx,
					`insert into remixes (key, slug, user_id, title, about, settings, licence, licence_bound, created, updated,
					     piece, bpm, length, source_kind, source_ref, source_title, origin_slug, origin_title)
					 values ($1, $2, $3, $4, $5, '{}', $6, '', $7, $7, $8, $9, $10, 'none', '', '', '', '')`,
					newRemixKey(), slug, owner, track.title, track.about, allRightsReserved, stamp, piece, shape.BPM, length); err != nil {
					return err
				}
			}
			fmt.Printf("%s: published %s as %s, at /%s/%s\n", slug, track.version, piece, *as, slug)
			continue
		}
		if _, err := db.Exec(ctx,
			`insert into tracks (slug, title, about, bpm, length, piece, sort_order, created, updated)
			 values ($1, $2, $3, $4, $5, $6, (select coalesce(max(sort_order), 0) + 1 from tracks), $7, $7)
			 on conflict (slug) do update set title = excluded.title, about = excluded.about, bpm = excluded.bpm,
			     length = excluded.length, piece = excluded.piece, enabled = true, updated = excluded.updated`,
			slug, track.title, track.about, shape.BPM, length, piece, stamp); err != nil {
			return err
		}
		fmt.Printf("%s: published %s as %s\n", slug, track.version, piece)
	}
	return nil
}

// commandPresetsImport adds any presets missing from the database, from a folder of preset JSON files (for
// one, the "converted" folder of the butterchurn-presets package). Those already there are not changed.
// A preset is a program that runs in the browser: import only from a source that is trusted.
func commandPresetsImport(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	if len(args) != 1 {
		return errors.New(usage)
	}
	names, err := filepath.Glob(filepath.Join(args[0], "*.json"))
	if err != nil || len(names) == 0 {
		return fmt.Errorf("No preset files found in: %s", args[0])
	}
	sort.Strings(names)
	added, skipped := 0, 0
	for _, name := range names {
		stem := strings.TrimSuffix(filepath.Base(name), ".json")
		if presetsThatDoNotWork[stem] {
			skipped++
			continue
		}
		data, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		if !json.Valid(data) {
			return fmt.Errorf("%s is not JSON", name)
		}
		tag, err := db.Exec(ctx, `insert into presets (name, json) values ($1, $2) on conflict (name) do nothing`, stem, string(data))
		if err != nil {
			return err
		}
		added += int(tag.RowsAffected())
	}
	fmt.Printf("Added %d of %d presets (%d skipped)\n", added, len(names), skipped)
	return nil
}

// Presets of the butterchurn-presets package that do not work with butterchurn 2.6.7: the shader does not
// compile, or (the last two) only a black screen is drawn.
var presetsThatDoNotWork = set(
	"Adam Fx 2 Zylot - Age of Science Fierceness 16 - mash0000 - gerber full heaving baby",
	"Adam Fx 2 Zylot - Age of Science Fierceness BEAST2 - mash0000 - ethics is for weiner dogs",
	"Adam Fx 2 Zylot - Age of Science Fierceness Starburst 5 - mash0000",
	"Cope - Keanu Reeves Is A Bad Actor",
	"Geiss - Drop Shadow 1",
	"Geiss - Drop Shadow 2",
	"Martin+Anandamide - Mandelbox_Explorer Quantum_Timepiece_remix",
	"Zylot - Age of Science (seeking truth mix)",
	"Zylot - Heaven Bloom nz+",
	"amandio c - fume",
	"cope - matrixcode7",
	"flexi - can′t think of mosaic cages",
	"lit claw (explorers grid) - i don′t have either a belfry or bats bitch",
	"martin + stahlregen - martin in da mash 16",
	"martin - adrift on a dead planet - lard mix",
	"martin - adrift on a dead planet - lite",
	"martin - dune racer",
	"martin - elusive impressions mix1",
	"martin - organic light",
	"martin - test",
	"yin + Geiss - 240 - Electric universe (Bkg Mix)",
	"flexi + stahlregen - julian tiles 3 [mirror-mode=eo.s] (spiral chaos)",
	"flexi + stahlregen - julian tiles [mirror-mode=eo.s]",
)

// commandImportSqlite brings in what the earlier server kept: music.sqlite3 and users.sqlite3 in a folder. Everything keeps its number, so that what points at a user (a mix, a room, a picture's file)
// still does, and everyone's password and login go on working. It refuses if there are users or tracks
// here already, unless told to --replace them, which removes those that are here.
// Needs the sqlite3 program.
func commandImportSqlite(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	replace := len(args) == 2 && args[1] == "--replace"
	if len(args) < 1 || len(args) > 2 || (len(args) == 2 && !replace) {
		return errors.New(usage)
	}
	music := filepath.Join(args[0], "music.sqlite3")
	users := env("USERS_DB", filepath.Join(args[0], "users.sqlite3"))

	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var have int
	if err := tx.QueryRow(ctx, `select (select count(*) from users) + (select count(*) from tracks) + (select count(*) from presets)`).Scan(&have); err != nil {
		return err
	}
	if have > 0 && !replace {
		return errors.New("There are users, tracks or presets here already. To remove them and bring in the earlier server's, add --replace.")
	}
	if _, err := tx.Exec(ctx, `truncate remixes, follows, users_tracks, users_presets, sessions, users, presets, tracks restart identity`); err != nil {
		return err
	}

	integer := func(value any) *int64 {
		if number, ok := value.(json.Number); ok {
			if whole, err := number.Int64(); err == nil {
				return &whole
			}
			if real, err := number.Float64(); err == nil {
				whole := int64(real)
				return &whole
			}
		}
		return nil
	}
	real := func(value any) *float64 {
		if number, ok := value.(json.Number); ok {
			if real, err := number.Float64(); err == nil {
				return &real
			}
		}
		return nil
	}
	text := func(value any) *string {
		if value == nil {
			return nil
		}
		if number, ok := value.(json.Number); ok {
			words := string(number)
			return &words
		}
		words, _ := value.(string)
		return &words
	}
	words := func(value any) string {
		if got := text(value); got != nil {
			return *got
		}
		return ""
	}
	truth := func(value any) bool {
		got := integer(value)
		return got != nil && *got != 0
	}
	zero := func(value any) int64 {
		if got := integer(value); got != nil {
			return *got
		}
		return 0
	}
	settings := func(value any) string {
		if got := words(value); got != "" {
			return got
		}
		return "{}"
	}

	counts := map[string]int{}
	each := func(file, table string, insert func(row map[string]any) error) error {
		rows, err := sqliteRows(file, `select * from "`+table+`"`)
		if err != nil {
			return err
		}
		for _, row := range rows {
			if err := insert(row); err != nil {
				return fmt.Errorf("%s: %w", table, err)
			}
		}
		counts[table] = len(rows)
		return nil
	}
	put := func(query string, args ...any) error {
		_, err := tx.Exec(ctx, query, args...)
		return err
	}

	steps := []func() error{
		func() error {
			return each(music, "tracks", func(row map[string]any) error {
				return put(`insert into tracks (id, slug, title, about, bpm, length, piece, settings, licence, cover, sort_order, enabled, created, updated)
					values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
					integer(row["id"]), words(row["slug"]), words(row["title"]), words(row["about"]), real(row["bpm"]),
					zero64(real(row["length"])), text(row["piece"]), settings(row["settings"]), text(row["licence"]), text(row["cover"]),
					integer(row["sort_order"]), truth(row["enabled"]), zero(row["created"]), zero(row["updated"]))
			})
		},
		func() error {
			return each(music, "presets", func(row map[string]any) error {
				return put(`insert into presets (id, name, enabled, favourite, json) values ($1, $2, $3, $4, $5)`,
					integer(row["id"]), words(row["name"]), truth(row["enabled"]), truth(row["favourite"]), text(row["json"]))
			})
		},
		func() error {
			return each(users, "users", func(row map[string]any) error {
				crate := words(row["crate"])
				if crate == "" {
					crate = "[]"
				}
				followsPublic := row["follows_public"] == nil || truth(row["follows_public"])
				return put(`insert into users (id, username, password, full_name, display_name, birth_year, decade_public, enabled, roles,
					handle, public, bio, link, follows_public, crate, avatar, avatar_pending, avatar_refused, date_created)
					values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
					integer(row["id"]), words(row["username"]), words(row["password"]), words(row["full_name"]), words(row["display_name"]),
					integer(row["birth_year"]), truth(row["decade_public"]), truth(row["enabled"]), words(row["roles"]),
					text(row["handle"]), truth(row["public"]), words(row["bio"]), words(row["link"]), followsPublic, crate,
					text(row["avatar"]), zero(row["avatar_pending"]), truth(row["avatar_refused"]), zero(row["date_created"]))
			})
		},
		func() error {
			// Only the hash of what the browser holds is kept from here on.
			return each(users, "sessions", func(row map[string]any) error {
				return put(`insert into sessions (token_hash, user_id, created, last_used) values ($1, $2, $3, $4) on conflict do nothing`,
					tokenHash(words(row["auth_token"])), integer(row["user_id"]), zero(row["created"]), now())
			})
		},
		func() error {
			return each(users, "users_presets", func(row map[string]any) error {
				return put(`insert into users_presets (user_id, preset_id) values ($1, $2)`, integer(row["user_id"]), integer(row["preset_id"]))
			})
		},
		func() error {
			return each(users, "users_tracks", func(row map[string]any) error {
				return put(`insert into users_tracks (user_id, track_slug, settings, updated) values ($1, $2, $3, $4)`,
					integer(row["user_id"]), words(row["track_slug"]), settings(row["settings"]), zero(row["updated"]))
			})
		},
		func() error {
			return each(users, "follows", func(row map[string]any) error {
				return put(`insert into follows (follower_id, followed_id, created) values ($1, $2, $3)`,
					integer(row["follower_id"]), integer(row["followed_id"]), zero(row["created"]))
			})
		},
		func() error {
			return each(users, "remixes", func(row map[string]any) error {
				return put(`insert into remixes (id, key, slug, user_id, title, piece, settings, bpm, length, source_kind, source_ref,
					source_title, origin_slug, origin_title, public, published, cover, cover_pending, cover_refused, licence,
					licence_bound, created, updated)
					values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)`,
					integer(row["id"]), words(row["key"]), text(row["slug"]), integer(row["user_id"]), words(row["title"]),
					words(row["piece"]), settings(row["settings"]), real(row["bpm"]), zero64(real(row["length"])),
					words(row["source_kind"]), words(row["source_ref"]), words(row["source_title"]), words(row["origin_slug"]),
					words(row["origin_title"]), truth(row["public"]), integer(row["published"]), text(row["cover"]),
					zero(row["cover_pending"]), truth(row["cover_refused"]), text(row["licence"]), words(row["licence_bound"]),
					zero(row["created"]), zero(row["updated"]))
			})
		},
	}
	for _, step := range steps {
		if err := step(); err != nil {
			return err
		}
	}

	// New rows are numbered on from the last.
	for _, table := range []string{"tracks", "presets", "users", "remixes"} {
		if _, err := tx.Exec(ctx, `select setval(pg_get_serial_sequence('`+table+`', 'id'), (select coalesce(max(id), 0) + 1 from `+table+`), false)`); err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}

	for _, table := range []string{"tracks", "presets", "users", "sessions", "users_presets", "users_tracks", "follows", "remixes"} {
		fmt.Printf("%-14s %d\n", table, counts[table])
	}
	return nil
}

func zero64(value *float64) float64 {
	if value == nil {
		return 0
	}
	return *value
}

// commandSiteExport writes the site's settings to a file, as JSON: its name, its line, the HTML it adds to
// every page, and the key of the theme it wears.
func commandSiteExport(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	if len(args) != 1 {
		return errors.New(usage)
	}
	site := (&app{cfg: cfg, db: db}).site(ctx)
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	encoder.SetIndent("", "    ")
	if err := encoder.Encode(map[string]string{
		"name": site.ownName, "intro": site.Intro, "headHtml": string(site.HeadHTML), "bodyHtml": string(site.BodyHTML), "theme": site.Theme,
	}); err != nil {
		return err
	}
	if err := os.WriteFile(args[0], out.Bytes(), 0o644); err != nil {
		return err
	}
	fmt.Printf("Wrote the site's settings to %s\n", args[0])
	return nil
}

// commandSiteImport makes the site's settings those of a file that site-export wrote. What the file does
// not say stays as it is; a theme that this site does not have is left out.
func commandSiteImport(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	if len(args) != 1 {
		return errors.New(usage)
	}
	data, err := os.ReadFile(args[0])
	if err != nil {
		return err
	}
	var sent map[string]string
	if err := json.Unmarshal(data, &sent); err != nil {
		return fmt.Errorf("%s: %w", args[0], err)
	}
	for key, column := range map[string]string{"name": "name", "intro": "intro", "headHtml": "head_html", "bodyHtml": "body_html"} {
		if text, has := sent[key]; has {
			if _, err := db.Exec(ctx, `update site_settings set `+column+` = $1, updated = $2`, text, now()); err != nil {
				return err
			}
		}
	}
	if key, has := sent["theme"]; has {
		var known bool
		if err := db.QueryRow(ctx, `select $1 = 'default' or exists (select 1 from themes where key = $1)`, key).Scan(&known); err != nil {
			return err
		}
		if !known {
			fmt.Printf("note: there is no theme %s here, so the theme is left as it is\n", key)
		} else if err := setSiteTheme(ctx, db, key); err != nil {
			return err
		}
	}
	fmt.Printf("The site's settings are now those of %s\n", args[0])
	return nil
}

// commandThemes lists the site's themes.
func commandThemes(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	a := &app{cfg: cfg, db: db}
	inUse := a.site(ctx).Theme
	rows, err := db.Query(ctx, `select key, name from themes order by lower(name), key`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var key, name, mark string
		if err := rows.Scan(&key, &name); err != nil {
			return err
		}
		if key == inUse {
			mark = "  (in use)"
		}
		fmt.Printf("%s  %s%s\n", key, name, mark)
	}
	if inUse == "default" {
		fmt.Println("The site wears the player's default theme.")
	}
	return rows.Err()
}

// commandThemeImport brings a theme in from a folder, as a new theme: one that theme-export wrote, or a
// theme.css made by hand with its files beside it. With --use the site then wears it.
func commandThemeImport(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	flags := flag.NewFlagSet("theme-import", flag.ContinueOnError)
	name := flags.String("name", "", "what to call the theme")
	use := flags.Bool("use", false, "make it the theme the site wears")
	// The folder may come before the options.
	var folders []string
	for len(args) > 0 {
		if err := flags.Parse(args); err != nil {
			return err
		}
		if args = flags.Args(); len(args) > 0 {
			folders, args = append(folders, args[0]), args[1:]
		}
	}
	if len(folders) != 1 {
		return errors.New(usage)
	}
	given, settings, files, notes, err := readThemeFolder(folders[0])
	if err != nil {
		return err
	}
	for _, note := range notes {
		fmt.Println("note:", note)
	}
	called := *name
	if called == "" {
		called = given
	}
	a := &app{cfg: cfg, db: db}
	if called == "" {
		called = a.site(ctx).Name
	}
	called, ok := cleanThemeName(called)
	if !ok {
		return errors.New("a theme's name is up to 60 characters")
	}
	key, err := importTheme(ctx, db, called, settings, files)
	if err != nil {
		return err
	}
	fmt.Printf("Theme %q is %s, with %d files\n", called, key, len(files))
	if *use {
		if err := setSiteTheme(ctx, db, key); err != nil {
			return err
		}
		fmt.Println("The site now wears it.")
	}
	return nil
}

// commandThemeExport writes a theme to a folder: theme.json and its files, which theme-import reads.
func commandThemeExport(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	// With no folder given, themes go to backups/themes/ at the top of the player, each in a folder of its name.
	if len(args) < 1 || len(args) > 2 {
		return errors.New(usage)
	}
	if args[0] == "--all" {
		folder := filepath.Join(backupsDir(cfg), "themes")
		if len(args) == 2 {
			folder = args[1]
		}
		count, err := exportThemes(ctx, db, folder)
		if err == nil {
			fmt.Printf("Wrote %d themes to %s\n", count, folder)
		}
		return err
	}
	var key string
	// By its key, or by its name if only one theme has it.
	rows, err := db.Query(ctx, `select key from themes where key = $1 or lower(name) = lower($1)`, args[0])
	if err != nil {
		return err
	}
	keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	if len(keys) != 1 {
		return fmt.Errorf("%d themes are called %q: give a key (see the themes command)", len(keys), args[0])
	}
	key = keys[0]
	var folder string
	if len(args) == 2 {
		folder = args[1]
	} else {
		var name string
		if err := db.QueryRow(ctx, `select name from themes where key = $1`, key).Scan(&name); err != nil {
			return err
		}
		if name = folderName(name); name == "" {
			name = key
		}
		folder = filepath.Join(backupsDir(cfg), "themes", name)
	}
	count, err := exportTheme(ctx, db, key, folder)
	if err == nil {
		fmt.Printf("Wrote theme.json and %d files to %s\n", count, folder)
	}
	return err
}
