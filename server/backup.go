package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// A backup is a folder: database.dump (the whole database, as pg_dump's custom format), and beside it, for
// reading and for taking to another site, site.json (what site-export writes) and themes/ (a folder for each
// theme, as theme-export writes). They are kept in backups/ at the top of the player unless a folder is
// given, which Git is told to leave alone.
//
// The dump is made by PostgreSQL's own pg_dump and put back by its pg_restore. Where those are not on this
// machine (the database is in a container), PG_DUMP and PG_RESTORE say how they are run, with how to reach
// the database, for example PG_DUMP=podman exec playnode-pg pg_dump -U playnode -d playnode

const backupDump = "database.dump"

func backupsDir(cfg config) string { return filepath.Join(cfg.playerDir, "backups") }

var notForFolders = regexp.MustCompile(`[^a-z0-9]+`)

// folderName is a theme's name as a folder's: small letters, digits and hyphens.
func folderName(name string) string {
	return strings.Trim(notForFolders.ReplaceAllString(strings.ToLower(name), "-"), "-")
}

// postgresTool is one of PostgreSQL's programs ready to run: as the setting of that name says, or else the
// program itself, told where the database is through the environment so that no password is on show.
func postgresTool(cfg config, setting, program string, args ...string) (*exec.Cmd, error) {
	if words := strings.Fields(os.Getenv(setting)); len(words) > 0 {
		return exec.Command(words[0], append(words[1:], args...)...), nil
	}
	if _, err := exec.LookPath(program); err != nil {
		return nil, fmt.Errorf("%s is not on this machine: install PostgreSQL's client programs, or set %s to how it is run (see the README)", program, setting)
	}
	where, err := pgconn.ParseConfig(cfg.database)
	if err != nil {
		return nil, err
	}
	command := exec.Command(program, args...)
	command.Env = append(os.Environ(), "PGHOST="+where.Host, "PGPORT="+strconv.Itoa(int(where.Port)),
		"PGUSER="+where.User, "PGPASSWORD="+where.Password, "PGDATABASE="+where.Database)
	return command, nil
}

// exportThemes writes every theme to a folder of its own in a folder, named after the theme.
func exportThemes(ctx context.Context, db *pgxpool.Pool, folder string) (int, error) {
	rows, err := db.Query(ctx, `select key, name from themes order by lower(name), key`)
	if err != nil {
		return 0, err
	}
	type theme struct{ key, name string }
	themes, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (theme, error) {
		var t theme
		return t, row.Scan(&t.key, &t.name)
	})
	if err != nil {
		return 0, err
	}
	taken := map[string]bool{}
	for _, t := range themes {
		name := folderName(t.name)
		if name == "" || taken[name] {
			name = strings.Trim(name+"-"+t.key, "-")
		}
		taken[name] = true
		if _, err := exportTheme(ctx, db, t.key, filepath.Join(folder, name)); err != nil {
			return 0, err
		}
	}
	return len(themes), nil
}

// commandBackup writes a backup of the site to a folder: one named for the time, in backups/, unless given.
func commandBackup(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	if len(args) > 1 {
		return errors.New(usage)
	}
	folder := filepath.Join(backupsDir(cfg), time.Now().Format("2006-01-02-150405"))
	if len(args) == 1 {
		folder = args[0]
	}
	if entries, err := os.ReadDir(folder); err == nil && len(entries) > 0 {
		return fmt.Errorf("%s is not empty: a backup is written to a folder of its own", folder)
	}
	dump, err := postgresTool(cfg, "PG_DUMP", "pg_dump", "--format=custom", "--no-owner", "--no-privileges")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return err
	}
	// The dump can hold password hashes and private details, so only the user who made it may read it.
	file, err := os.OpenFile(filepath.Join(folder, backupDump), os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	dump.Stdout, dump.Stderr = file, os.Stderr
	err = dump.Run()
	if closing := file.Close(); err == nil {
		err = closing
	}
	if err != nil {
		os.Remove(file.Name())
		return fmt.Errorf("pg_dump: %w", err)
	}
	info, err := os.Stat(file.Name())
	if err != nil || info.Size() == 0 {
		os.Remove(file.Name())
		return errors.New("pg_dump wrote nothing")
	}

	if err := commandSiteExport(ctx, cfg, db, []string{filepath.Join(folder, "site.json")}); err != nil {
		return err
	}
	themes, err := exportThemes(ctx, db, filepath.Join(folder, "themes"))
	if err != nil {
		return err
	}
	fmt.Printf("Backed up to %s: the database (%.1f MB) and %d themes\n", folder, float64(info.Size())/1e6, themes)
	return nil
}

// commandRestore makes the database what a backup's dump holds. Everything in it now is lost, so it must be
// asked for with --replace, and the server should not be running meanwhile.
func commandRestore(ctx context.Context, cfg config, db *pgxpool.Pool, args []string) error {
	flags := flag.NewFlagSet("restore", flag.ContinueOnError)
	replace := flags.Bool("replace", false, "lose what the database holds now")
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
	file, err := os.Open(filepath.Join(folders[0], backupDump))
	if err != nil {
		return err
	}
	defer file.Close()
	if !*replace {
		return errors.New("This replaces everything in the database with the backup. Stop the server, then run it again with --replace.")
	}
	// Told where the database is by the environment, or by PG_RESTORE's own words.
	more := []string{"--clean", "--if-exists", "--no-owner", "--no-privileges", "--single-transaction", "--exit-on-error"}
	if os.Getenv("PG_RESTORE") == "" {
		where, err := pgconn.ParseConfig(cfg.database)
		if err != nil {
			return err
		}
		more = append(more, "--dbname="+where.Database)
	}
	restore, err := postgresTool(cfg, "PG_RESTORE", "pg_restore", more...)
	if err != nil {
		return err
	}
	db.Close() // Nothing of this program's holds the tables while they are replaced.

	// What the database holds now is set aside whole, and the backup is put into an empty place. So the
	// database ends as the backup alone: a table that the backup does not have (one that a later version of
	// this program made) is not left behind, to be in the way when that version makes it again. If the
	// backup cannot be put back, what was set aside is put back instead.
	aside := "replaced_" + time.Now().Format("20060102150405")
	schemas := func(statements ...string) error {
		conn, err := pgx.Connect(ctx, cfg.database)
		if err != nil {
			return err
		}
		defer conn.Close(ctx)
		for _, statement := range statements {
			if _, err := conn.Exec(ctx, statement); err != nil {
				return err
			}
		}
		return nil
	}
	if err := schemas(`alter schema public rename to `+aside, `create schema public`); err != nil {
		return fmt.Errorf("setting aside what the database holds: %w", err)
	}
	restore.Stdin, restore.Stdout, restore.Stderr = file, os.Stdout, os.Stderr
	if err := restore.Run(); err != nil {
		if back := schemas(`drop schema public cascade`, `alter schema `+aside+` rename to public`); back != nil {
			return fmt.Errorf("pg_restore: %w; and what the database held could not be put back (%v): it is in the schema %s", err, back, aside)
		}
		return fmt.Errorf("pg_restore: %w (nothing was changed)", err)
	}
	if err := schemas(`drop schema ` + aside + ` cascade`); err != nil {
		return fmt.Errorf("the backup is in place, but what the database held before could not be removed (it is in the schema %s): %w", aside, err)
	}
	fmt.Printf("The database is as %s has it. Start the server again.\n", folders[0])
	return nil
}
