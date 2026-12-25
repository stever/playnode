# Playnode

Website: [playnode.net](https://playnode.net)

A web application that plays music in the page instead of playing back recordings. A track is a set of compiled
SuperCollider synths and the notes of each of its sections. The page plays them through
[SuperSonic](https://github.com/samaaron/supersonic), which is SuperCollider's scsynth compiled to WebAssembly.
Left alone a track plays through its sections as it was arranged. A listener can choose a section, loop it, and
turn dials that change the sound while it plays.

Playnode® is free software under the GNU Affero General Public License, version 3 or later (see `LICENSE`).
A site that runs it must offer the source code of what it runs to the people who use it. Every page has a
"source code" link for that. It goes to this repository, which is right for a site that runs Playnode as it is
published. A site that runs changed code sets `SOURCE_URL` to where that code is published, or to `/source`,
a download that the site puts together from the files it runs from.

The music a site plays, its theme and its name are not part of Playnode. They are kept in the site's database,
outside this source code, and their owners decide their terms.

"Playnode" is a registered trade mark of Steven Robertson. The licence covers the code, not the name or the
logo: a changed version that is passed on takes a name and an icon of its own, and may say that it is based on
Playnode. What may be done with the name without asking, and what needs another name, is in
[`TRADEMARKS.md`](TRADEMARKS.md).

## Running it

It needs Go, Node and a PostgreSQL database.

```bash
npm ci --legacy-peer-deps
npm run build
echo "DATABASE_URL=postgres://user:password@127.0.0.1:5432/playnode" > .env
cd server && go build -o playnode-server . && ./playnode-server
```

The database can be a container, for example:

```bash
podman run -d --name playnode-pg -e POSTGRES_USER=playnode -e POSTGRES_PASSWORD=password -e POSTGRES_DB=playnode \
    -p 127.0.0.1:5432:5432 -v playnode-pg:/var/lib/postgresql/data docker.io/library/postgres:17
```

The first user is made from the command line, and given the roles that let them run the site from the site:

```bash
cd server
./playnode-server user-add user@example.com "Full Name"
./playnode-server user-role user@example.com admin        # also: publisher, moderator, uploader (may upload synths)
```

They then log in on the site with their address (see "User accounts" below).

### In a container

The `Dockerfile` builds an image of Playnode alone, and `docker-compose.yaml` runs it with a PostgreSQL
database beside it. Everything that is kept is in folders beside the compose file, on the machine itself:
`data/postgres/` (the database's own files) and `data/backups/` (what `backup` writes and `restore` reads).

The server does not run as root. In the image it is the user 10001, and the compose file runs it as that user
(or as `RUN_AS`, a `uid:gid` of your choosing) with no privileges and nothing of the image to write to. The one
place it writes is `data/backups/`, which has to belong to that user before a `backup` can be taken.

```bash
cp .env.example .env          # set POSTGRES_PASSWORD and SITE_URL at least
mkdir -p data/backups && sudo chown -R 10001:10001 data/backups
docker compose up -d          # add --build to build the image here instead of pulling it
docker compose exec playnode playnode-server user-add user@example.com "Full Name"
docker compose exec playnode playnode-server user-role user@example.com admin
```

The site listens on `127.0.0.1:8080` of the machine (`PUBLISH` in `.env` changes that). Put a web server that
does HTTPS in front of it, for example Caddy:

    music.example {
        reverse_proxy 127.0.0.1:8080
    }

To move a site to it, take a `backup` where the site is now, copy that folder into `data/backups/`, and put it
back with the server stopped:

```bash
docker compose stop playnode
docker compose run --rm playnode playnode-server restore backups/2026-01-31-120000 --replace
docker compose up -d
```

To use a PostgreSQL that the machine already runs in place of the one in the compose file, set `DATABASE_URL`
in `.env` (the machine is `host.docker.internal` there) and start only the server:
`docker compose up -d --no-deps playnode`.

It starts with an empty library and its own plain theme, at `http://127.0.0.1:8080`. `npm run build` also copies
the synth engine from `node_modules` to `static/dist`. Settings are described in `.env.example`, and the server
in `server/README.md`.

### Versions

The image `ghcr.io/stever/playnode:latest` is the newest code, and changes with every change to it. A release
has a number, and its images do not change: `:0.1.0` is that release, and `:0.1` is the newest `0.1.x`. A site
that people rely on should name a release (`PLAYNODE_IMAGE` in `.env`), and move to a newer one when it chooses:

```bash
docker compose exec playnode playnode-server backup
# change PLAYNODE_IMAGE in .env
docker compose pull && docker compose up -d
```

The server brings the database up to date when it starts, and cannot take it back. To return to an earlier
release after one that changed the database, restore the backup taken before. A release's notes say when it
changes the database.

Every change to the code is also built under a name of its own that stays, made of the last release, how many
changes since, and the change: `:0.1.0-3-g1a2b3c4`. The page's "source code" link says which build a site runs.

`./release` makes a release: it numbers it (the next patch number, or `./release minor`), commits the number,
tags it and pushes, and the tag builds the images and makes the release on GitHub. `./release --dry` says what
it would release.

## A site's own things

Nothing of a site is in Playnode. A site's name and themes, its tracks, the presets of its visuals and its users
are all in its PostgreSQL database (`server/migrations/`).

What a site says about itself is its settings (the table `site_settings`): its name, a line above the track
list, HTML added to every page (for icons and analytics) and the theme it wears. A user with the role `admin`
changes all of it from the site, at `/admin`. `playnode-server site-export <file>` writes the settings to a file
as JSON and `site-import <file>` takes them from one, to keep a copy or to move them to another site.

### Backups

`playnode-server backup` writes everything a site has to a new folder in `backups/` at the top of the player,
named for the time (or to a folder you give). Git leaves `backups/` alone. In it are:

- `database.dump`: the whole database, in `pg_dump`'s custom format. It holds password hashes and whatever
  users have said about themselves, so keep it as you would the database.
- `site.json` and `themes/`: the site's settings and each theme, as `site-export` and `theme-export` write
  them. They are in the dump too; these copies can be read, and taken to another site by themselves.

`playnode-server restore <folder> --replace` makes the database what that backup's dump holds. Everything in the
database is replaced, so stop the server first and start it afterwards. What the database held is set aside
while the backup is put in, and comes back if the backup cannot be: a restore that fails changes nothing. A
backup from an earlier version of Playnode is brought up to date when the server next starts.

Both use PostgreSQL's own `pg_dump` and `pg_restore`. Where those are not on the machine, because the database
runs in a container, say in `server/.env` how they are run, with how to reach the database:

    PG_DUMP=podman exec playnode-pg pg_dump -U playnode -d playnode
    PG_RESTORE=podman exec -i playnode-pg pg_restore -U playnode -d playnode

### Themes

How a site looks is a theme. A site may have many, and wears one, or the player's default look
(`static/theme/theme.css`, in which every colour and font the player uses is a variable). The default look is
light or dark: it follows the visitor's machine until they choose with the switch in the player's bar. A site's
theme is one look, and the switch is not shown with it. Themes are kept in the
database (`themes`, `theme_files`) and are made and changed in the site's own theme builder, at `/admin/themes`:

- every colour, each with how solid it is; or a whole set worked out from two (the page's and the one that
  stands out), for a dark page or a light one;
- the three fonts (text, track names, small headings), from fonts every device has or from font files of the
  theme's own, each used for whatever weight the theme says;
- a picture behind the page, tiled, stretched or centred;
- a logo: the site's name in words with an icon before it (the player's own, one of the theme's, or none), or a
  picture in place of both;
- how round the corners are;
- CSS of its own, for anything the settings do not reach;
- its files: pictures, fonts and icons. Those of the theme in use are also served at `/theme/<name>`, which is
  how a site's `headHtml` calls its icons.

While the builder is open the whole site is shown in the theme as it is being changed; visitors see nothing of
it until it is saved, and then only if it is the theme in use. The stylesheet a browser gets
(`/themes/<key>/theme.css`) is written by the server from the theme's settings (`server/themes.go`), and the
builder asks the server for it too, so what is shown while building is what visitors will get.

A theme can also be offered to users: the tick "Offer to users" on `/admin/themes`. Anyone who is logged in can
then choose it on their account page, to wear in place of the site's while they are logged in; nobody else sees a
difference. A choice lasts only while its theme is offered. The browser remembers the choice, so that the page
wears it from the first paint.

`playnode-server theme-export <key or name> [folder]` writes a theme to a folder (`theme.json` and its files) and
`theme-import <folder>` brings one in, so a theme can be kept in a repository or moved to another site. With no
folder it is written to `backups/themes/<its name>/`, and `theme-export --all` writes every theme there.
`theme-import` also reads a theme that was made by hand: a folder with a `theme.css` that sets the default
theme's variables. What the builder has a setting for becomes settings, and every other rule is kept as the
theme's own CSS.

The server keeps in memory what it has read of the files that the database holds (themes, pieces, pictures),
so the database is not read each time one is asked for.

## Tracks

`bundle.json` holds the mixer messages, the name and length of each section, and for each section every message
that scsynth would be sent, with its time in seconds from the start of the section. `src/engine.js` sends them to
the engine a little ahead of time and does the looping, the changes of section and the dials.

`playnode-server publish` publishes tracks made with the music-from-code project (not yet public), whose
`tools/web-export` writes this format from a SuperCollider song. Any other source of the same files would do.

A track need not be the site's. `playnode-server publish <track> --as <handle>` publishes it as that user's own
track, at `/<handle>/<track>`: private, with all rights reserved, until they make it public and choose a licence on
its page. It is listed on their profile under "Tracks", apart from their remixes, and others may make remixes of it
where its licence allows. Published again, it plays the new piece and keeps what its user changed about it.

## The visuals

The visuals are [butterchurn](https://github.com/jberg/butterchurn). Their presets are kept in the database,
and none come with Playnode: `playnode-server presets-import <folder>` imports a pack.

## User accounts

An account keeps a user's favourite presets, and what they change about each track: its dials, tempo, muted
parts and the visuals chosen for its sections. Without one, changes to a track last until the page is closed.

People log in with their email address alone. They are sent a link, which logs in whoever follows it: it works
once, and for 15 minutes, and asking for another stops the earlier ones. An address that has no account gets
one by following its link. With `SIGNUP=closed` it does not, and only the users that
`playnode-server user-add <email>` makes can log in. The answer to asking for a link is the same whether or not
the address has an account. Only a hash of a link is kept, as with logins.

Sending the links needs an SMTP account, given as `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD` and
`SMTP_FROM` (see `.env.example`), and the site's own address as `SITE_URL`, which the links start with.
`playnode-server mail-test <email>` sends a message to show that the settings work. Until `SMTP_HOST` is set
nothing is sent, and each link is written to the server's log instead, which is enough on your own machine.

Links asked for are counted: 3 for one address and 20 from one network address in a quarter of an hour, and
300 an hour for the whole site. Behind a web server on the same machine, the network address is the one that
web server passes on (`X-Forwarded-For`); if that web server is itself behind another service, tell it which
proxies to trust, or everyone will be counted together. Or name the header in which that service gives the
visitor's own address, as `CLIENT_ADDRESS_HEADER` (behind Cloudflare, `CF-Connecting-IP`): only do this where
the server cannot be reached except through that service, since anyone who can reach it another way can put
what they like in the header. A password login is counted too: 10 wrong passwords for one address and 30
tries from one network address in a quarter of an hour.

A user may also have a password, which the login form takes under "Use a password instead":

```bash
server/playnode-server user-password user@example.com
```

### A second step

A user can add a second step to their login on their account page: a code from an authenticator app (TOTP, as
RFC 6238 gives it: any such app reads it). They scan a QR code or type a key into the app, and give a first
code to turn it on. From then on a link or a password answers a challenge in place of a login, and the login
is given for the challenge and a code. A code is taken once. Turning it on shows ten recovery codes, once: each
stands in for the app one time. Turning it off takes a code too.

Five codes may be tried for a user in a quarter of an hour, and the count is kept in the database. The key
that the codes are made from has to be kept as it is (in `user_otp`), so a backup holds it; recovery codes and
challenges are kept only as hashes. For someone who has lost both the app and the recovery codes, and has
shown you that the account is theirs:

```bash
server/playnode-server user-otp-off user@example.com
```

## Configuration and logging

Settings are read from the environment or from `.env` (see `.env.example`). The server writes its log to
standard error.

### What a page may load

Every page is sent with a content security policy: it loads its code, styles, pictures and sounds from the
site itself and connects only to the site, and only the scripts the server put in it run. This is a second
line of defence. Nothing a user writes is put into a page as HTML, and if that ever went wrong, the policy is
what would stop a script from running or from sending anything away. Two things stay open because the player
needs them: its visuals compile their presets as they are shown, and its synth engine is WebAssembly.

Exceptions are the site's to make:

- What the site's admin adds to every page (the head and body HTML in the site's settings) is the site's own:
  its `<script>` tags run.
- `CSP_SOURCES` names other sites that pages may also load from and connect to, with spaces between them,
  such as `https://stats.example https://*.cdn.example`. A script added to the pages that sends what it counts
  to its own server needs that server named here.
- `CSP=off` sends pages with no such policy.

Whatever the settings, no page of the site is shown inside another site's page.

### Pictures

A picture that a user sends (an image of their own, or a still from the visuals) for themselves, a remix, a
recorded mix or a room is seen by nobody else until a user with the `moderator` role has accepted it at
`/moderation`. The patterns and drawings that the page makes from a number are shown at once, and so is the
picture a publisher chooses for one of the site's own tracks.
