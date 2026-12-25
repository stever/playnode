# The Playnode server

One program, in Go, with PostgreSQL behind it. It serves the player's page and files, keeps the site's tracks
and its users with what is theirs (remixes, crates, mixes, rooms), and passes on what happens in a listening
room that is live. It uses the standard library, `pgx` for PostgreSQL and gorilla's WebSocket.

## Running it

It needs PostgreSQL, and the page's code built (`npm run build` at the top of the player).

    cd server
    go build -o playnode-server . && ./playnode-server

Run it from here or from the top of the player. Settings are read from the environment, or from a file `.env`
here or at the top of the player (neither is kept in Git); `../.env.example` lists them. `DATABASE_URL` must be
given. The tables are made when it starts (`migrations/`, each file run once, in the order of their names).

## Doing one thing

With a word after its name the program does one thing and ends:

    ./playnode-server user-add user@example.com "Full Name"         make a user, who logs in by an emailed link
    ./playnode-server user-password user@example.com "Full Name"    set a password; with a name, make the user
    ./playnode-server mail-test user@example.com                    send a message, to try the mail settings
    ./playnode-server user-role user@example.com publisher          or moderator, admin, uploader; --remove takes it away
    ./playnode-server publish landslip                              publish tracks of the music-from-code project
    ./playnode-server publish --as somehandle jasmine               the same, as that user's own track
    ./playnode-server presets-import package/presets/converted      add the visuals' presets that are missing
    ./playnode-server site-export site.json                         write the site's settings to a file
    ./playnode-server site-import site.json                         make the site's settings those of a file
    ./playnode-server themes                                        list the site's themes
    ./playnode-server theme-import some/folder --name Mine --use    bring a theme in from a folder; --use: wear it
    ./playnode-server theme-export Mine some/folder                 write a theme (by key or name) to a folder
    ./playnode-server theme-export --all                            write every theme to backups/themes/
    ./playnode-server backup                                        the database, settings and themes, to backups/
    ./playnode-server restore backups/2026-01-31-120000 --replace   make the database what a backup holds
    ./playnode-server import-sqlite some/folder                     bring in what the earlier server kept

`backup` and `restore` run PostgreSQL's `pg_dump` and `pg_restore`, or what `PG_DUMP` and `PG_RESTORE` say (see the
README at the top).

`publish` and `import-sqlite` read SQLite files with the `sqlite3` program, which must be installed for them.

The earlier server was in Python and kept everything in two SQLite files in the site folder. `import-sqlite`
copies them into PostgreSQL from the folder they are in: everything keeps its number, and passwords and logins go
on working. It leaves the two files as they are.

## Where things are

| File | What |
|---|---|
| `main.go` | The addresses the server answers, and starting it |
| `app.go`, `config.go` | What the handlers share; the server's settings, and the site's |
| `auth.go`, `passwords.go` | Logins (only a token's hash is kept) and password hashes |
| `links.go` | Logging in by a link sent to an email address: the links, how often they may be asked for, sending mail |
| `tracks.go`, `remixes.go`, `licences.go`, `names.go` | The site's tracks, users' remixes, what may be remixed, addresses |
| `users.go`, `presets.go`, `covers.go`, `moderation.go` | Profiles and following; the visuals' presets, favourites and crates; pictures; the image queue |
| `sounds.go` | Synths that users with the role "uploader" send, to add to their tracks: the file is read through before it is kept |
| `files.go`, `pieces.go` | The files that the database holds (pieces, pictures, themes' files) and the memory in front of them |
| `themes.go`, `themeimport.go`, `admin.go` | Themes: their settings and files, the stylesheet written from them, the theme builder's addresses, bringing one in and writing one out; the site admin's settings |
| `mixes.go`, `rooms.go`, `live.go` | Recorded mixes, listening rooms, and what passes through a room that is live |
| `pages.go`, `templates/` | The page, the files it asks for, feeds, the source download, logging in |
| `commands.go` | The one-thing commands above |
| `migrations/` | The tables |

## Tests

The tests use a real database, which they empty:

    TEST_DATABASE_URL=postgres://... go test ./...
