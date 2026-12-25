// The Playnode server. It serves the player's page and files, keeps the site's tracks and its users with
// what is theirs in PostgreSQL, and passes on what happens in a listening room. See README.md.
package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"
)

func newServer(ctx context.Context, cfg config) (http.Handler, func(), error) {
	return newServerWith(ctx, cfg, nil)
}

// newServerWith is newServer, with something done to what the handlers share before any request: for tests.
func newServerWith(ctx context.Context, cfg config, prepare func(*app)) (http.Handler, func(), error) {
	db, err := openDatabase(ctx, cfg.database)
	if err != nil {
		return nil, nil, err
	}

	a := &app{cfg: cfg, db: db, auth: newAuth(db), pages: loadPages()}
	if prepare != nil {
		prepare(a)
	}
	mixes := &mixHandlers{db: db, auth: a.auth, app: a}
	rooms := &roomHandlers{db: db, auth: a.auth, hub: newHub(), app: a}
	mux := http.NewServeMux()

	// The site's tracks.
	mux.HandleFunc("GET /api/tracks", a.handleTracks)
	mux.HandleFunc("GET /api/tracks/{slug}", a.handleTrack)
	mux.HandleFunc("PUT /api/tracks/{slug}/licence", a.handleTrackLicence)
	mux.HandleFunc("PUT /api/tracks/{slug}/cover", a.handleTrackCover)
	mux.HandleFunc("GET /api/tracks/{slug}/remixes", a.handleTrackRemixes)

	// The logged-in user.
	mux.HandleFunc("POST /login", a.handleLogin)
	mux.HandleFunc("POST /login/email", a.handleLoginEmail)
	mux.HandleFunc("POST /login/verify", a.handleLoginVerify)
	mux.HandleFunc("POST /login/otp", a.handleLoginOtp)
	mux.HandleFunc("POST /logout", a.handleLogout)
	mux.HandleFunc("GET /api/me", a.handleMe)
	mux.HandleFunc("PUT /api/me/profile", a.handleMyProfile)
	mux.HandleFunc("GET /api/me/otp", a.handleMyOtp)
	mux.HandleFunc("POST /api/me/otp/setup", a.handleMyOtpSetup)
	mux.HandleFunc("POST /api/me/otp/enable", a.handleMyOtpEnable)
	mux.HandleFunc("POST /api/me/otp/disable", a.handleMyOtpDisable)
	mux.HandleFunc("GET /api/themes", a.handleThemes)
	mux.HandleFunc("PUT /api/me/avatar", a.handleMyAvatar)
	mux.HandleFunc("PUT /api/me/follows/{handle}", a.handleFollow)
	mux.HandleFunc("DELETE /api/me/follows/{handle}", a.handleFollow)
	mux.HandleFunc("GET /api/me/favourites", a.handleFavourites)
	mux.HandleFunc("PUT /api/me/favourites/{id}", a.handleFavourite)
	mux.HandleFunc("DELETE /api/me/favourites/{id}", a.handleFavourite)
	mux.HandleFunc("GET /api/me/crate", a.handleCrate)
	mux.HandleFunc("PUT /api/me/crate", a.handleCrate)
	mux.HandleFunc("GET /api/me/tracks/{slug}", a.handleMyTrack)
	mux.HandleFunc("PUT /api/me/tracks/{slug}", a.handleMyTrack)
	mux.HandleFunc("DELETE /api/me/tracks/{slug}", a.handleMyTrack)
	mux.HandleFunc("GET /api/me/feed", a.handleMyFeed)

	// Remixes.
	mux.HandleFunc("GET /api/me/tracks", a.handleMyTracks)
	mux.HandleFunc("PUT /api/me/tracks/order", a.handleMyOrder(onlyOriginals))
	mux.HandleFunc("PUT /api/me/remixes/order", a.handleMyOrder(onlyRemixes))
	mux.HandleFunc("PUT /api/me/mixes/order", func(w http.ResponseWriter, r *http.Request) {
		a.putOrder(w, r, `select key from mixes where owner = $1 order by sort_order, created desc`,
			`update mixes set sort_order = $3 where owner = $1 and key = $2`)
	})
	mux.HandleFunc("PUT /api/me/starred/{kind}/order", a.handleStarOrder)
	mux.HandleFunc("GET /api/me/remixes", a.handleMyRemixes)
	mux.HandleFunc("POST /api/me/remixes", a.handleNewRemix)
	mux.HandleFunc("PUT /api/me/remixes/{key}", a.handleMyRemix)
	mux.HandleFunc("DELETE /api/me/remixes/{key}", a.handleMyRemix)
	mux.HandleFunc("PUT /api/me/remixes/{key}/cover", a.handleMyRemixCover)
	mux.HandleFunc("GET /api/remixes/{key}", a.handleRemix)
	mux.HandleFunc("GET /api/remixes/{key}/remixes", a.handleRemixRemixes)
	mux.HandleFunc("POST /api/remixes/{key}/publish", a.handlePublishRemix)
	mux.HandleFunc("GET /remixes/{key}/piece/{path...}", a.handleRemixPiece)

	// Other users.
	mux.HandleFunc("GET /api/users/{handle}", a.handleUser)
	mux.HandleFunc("GET /api/users/{handle}/{which}", a.handleUserList)
	mux.HandleFunc("GET /api/users/{handle}/remixes/{slug}", a.handleUserRemix)

	// The visuals' presets.
	mux.HandleFunc("POST /api/presets", a.handlePresets)
	mux.HandleFunc("GET /api/presets/random", a.handleRandomPreset)
	mux.HandleFunc("GET /api/presets/{id}", a.handlePreset)

	// Moderators.
	mux.HandleFunc("GET /api/moderation/images", a.handleModeration)
	mux.HandleFunc("PUT /api/moderation/images", a.handleModeration)

	// The site's admin.
	mux.HandleFunc("GET /api/admin/site", a.handleAdminSite)
	mux.HandleFunc("PUT /api/admin/site", a.handleAdminSite)
	mux.HandleFunc("GET /api/admin/themes", a.handleAdminThemes)
	mux.HandleFunc("POST /api/admin/themes", a.handleAdminThemes)
	mux.HandleFunc("GET /api/admin/themes/{key}", a.handleAdminTheme)
	mux.HandleFunc("PUT /api/admin/themes/{key}", a.handleAdminTheme)
	mux.HandleFunc("DELETE /api/admin/themes/{key}", a.handleAdminTheme)
	mux.HandleFunc("POST /api/admin/themes/{key}/css", a.handleAdminThemeCSS)
	mux.HandleFunc("PUT /api/admin/themes/{key}/files/{name...}", a.handleAdminThemeFile)
	mux.HandleFunc("DELETE /api/admin/themes/{key}/files/{name...}", a.handleAdminThemeFile)

	// Recorded mixes, and listening rooms.
	mux.HandleFunc("GET /api/me/mixes", mixes.listMine)
	mux.HandleFunc("POST /api/me/mixes", mixes.create)
	mux.HandleFunc("PUT /api/me/mixes/{key}", mixes.update)
	mux.HandleFunc("DELETE /api/me/mixes/{key}", mixes.remove)
	mux.HandleFunc("PUT /api/me/mixes/{key}/cover", a.handleOwnCover("mixes", "mix"))
	mux.HandleFunc("GET /api/mixes/{key}", mixes.get)
	mux.HandleFunc("GET /api/users/{handle}/mixes", mixes.listOf)
	mux.HandleFunc("GET /api/me/starred", a.handleStarred)
	mux.HandleFunc("GET /api/users/{handle}/starred", a.handleUserStarred(mixes, rooms))
	mux.HandleFunc("GET /api/me/starred/rooms", rooms.listStarred)
	mux.HandleFunc("PUT /api/me/starred/{kind}/{key}", a.handleStar)
	mux.HandleFunc("DELETE /api/me/starred/{kind}/{key}", a.handleStar)
	mux.HandleFunc("GET /api/me/rooms", rooms.listMine)
	mux.HandleFunc("POST /api/me/rooms", rooms.create)
	mux.HandleFunc("PUT /api/me/rooms/{key}", rooms.update)
	mux.HandleFunc("DELETE /api/me/rooms/{key}", rooms.remove)
	mux.HandleFunc("PUT /api/me/rooms/{key}/cover", a.handleOwnCover("rooms", "room"))
	mux.HandleFunc("GET /api/rooms", rooms.listPublic)
	mux.HandleFunc("GET /api/rooms/{key}", rooms.get)
	mux.HandleFunc("GET /api/rooms/{key}/live", rooms.live)

	// The player's own files, and the site's.
	mux.Handle("/static/", files("/static/", filepath.Join(cfg.playerDir, "static"), true))
	mux.HandleFunc("GET /pieces/{name...}", a.handlePieceFile)

	// Sounds that users have uploaded.
	mux.HandleFunc("GET /api/me/sounds", a.handleMySounds)
	mux.HandleFunc("POST /api/me/sounds", a.handleMySounds)
	mux.HandleFunc("PUT /api/me/sounds/{key}", a.handleMySound)
	mux.HandleFunc("DELETE /api/me/sounds/{key}", a.handleMySound)
	mux.HandleFunc("GET /sounds/{key}/synthdefs/{file}", a.handleSoundFile)
	mux.HandleFunc("GET /theme/{name...}", a.handleThemeFile)
	mux.HandleFunc("GET /themes/{key}/{name...}", a.handleThemesFile)
	mux.HandleFunc("GET /covers/{name}", a.handleCover)
	mux.HandleFunc("GET /source", a.handleSource)

	// Anything under /api that is none of the above is nothing; everything else may be a page.
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNotFound) })
	mux.HandleFunc("/", a.handleOther)

	return a.recovering(mux), db.Close, nil
}

func main() {
	log.SetFlags(log.LstdFlags)
	cfg, err := readConfig()
	if err != nil {
		log.Fatal(err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// With a word after its name it does one thing and ends (see commands.go).
	if len(os.Args) > 1 {
		if err := runCommand(ctx, cfg, os.Args[1], os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}

	handler, closeAll, err := newServer(ctx, cfg)
	if err != nil {
		log.Fatal(err)
	}
	defer closeAll()

	server := &http.Server{
		Addr:              cfg.listen,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		// Nobody holds a connection for ever by sending or reading slowly. A live room's connection is
		// taken out of these when it is made (the websocket library clears them).
		ReadTimeout:    60 * time.Second,
		WriteTimeout:   120 * time.Second,
		IdleTimeout:    120 * time.Second,
		MaxHeaderBytes: 64 << 10,
	}

	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		server.Shutdown(shutdown)
	}()

	log.Printf("listening on %s", cfg.listen)
	if err := server.ListenAndServe(); err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
