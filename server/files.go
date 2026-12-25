package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"mime"
	"net/http"
	"path"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
)

// The files that the database holds: what tracks are played from, pictures, and the site's themes. The database is where they are kept; what is asked for often is not read from it
// each time. A file that was read is remembered here, in the server's memory:
//
//   - a piece or a picture never changes under its name, so it is remembered until room is needed;
//   - a theme may be changed, so it is asked after again once a few seconds old.
//
// More than one server may run on one database: each remembers for itself, and none is ever wrong for
// longer than those few seconds.

const (
	filesRemembered = 256 << 20       // Bytes of files kept in memory, at most.
	fileEntryCost   = 512             // What remembering anything costs, even that there is no such file.
	siteGoodFor     = 5 * time.Second // How long the site's settings and themes are believed without asking.
)

type file struct {
	data []byte
	etag string
	read time.Time
}

type fileCache struct {
	mu    sync.Mutex
	files map[string]*file
	bytes int
}

func (c *fileCache) get(key string, goodFor time.Duration) *file {
	c.mu.Lock()
	defer c.mu.Unlock()
	found := c.files[key]
	if found == nil || (goodFor > 0 && time.Since(found.read) > goodFor) {
		return nil
	}
	return found
}

func (c *fileCache) put(key string, found *file) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.files == nil || c.bytes+len(found.data)+fileEntryCost > filesRemembered {
		// Out of room: everything is forgotten, and what is wanted is read again as it is asked for.
		c.files, c.bytes = map[string]*file{}, 0
	}
	if old := c.files[key]; old != nil {
		c.bytes -= len(old.data) + fileEntryCost
	}
	c.files[key] = found
	c.bytes += len(found.data) + fileEntryCost
}

func (c *fileCache) forget(key string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if old := c.files[key]; old != nil {
		c.bytes -= len(old.data) + fileEntryCost
		delete(c.files, key)
	}
}

// stored is a file from one of the tables that hold them, or nil if there is none of that name.
// `goodFor` is how long it may be believed without asking again; 0 is for good.
func (a *app) stored(ctx context.Context, table, name string, goodFor time.Duration) *file {
	key := table + " " + name
	if found := a.files.get(key, goodFor); found != nil {
		if found.etag == "" && found.data == nil {
			return nil
		}
		return found
	}

	found := &file{read: time.Now()}
	var err error
	if table == "covers" {
		err = a.db.QueryRow(ctx, `select data from covers where name = $1`, name).Scan(&found.data)
	} else {
		err = a.db.QueryRow(ctx, `select data, etag from `+table+` where name = $1`, name).Scan(&found.data, &found.etag)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		// Only for the site's files is a miss remembered: they are asked for on every page.
		if goodFor > 0 {
			a.files.put(key, &file{read: time.Now()})
		}
		return nil
	}
	must(err)
	if found.etag == "" {
		sum := sha256.Sum256(found.data)
		found.etag = hex.EncodeToString(sum[:])[:20]
	}
	a.files.put(key, found)
	return found
}

// serveStored sends a file that the database holds. The browser is told how long it may keep it
// (`cacheControl`), and when it asks whether what it has is still current it is told so without the file
// being sent again.
func (a *app) serveStored(w http.ResponseWriter, r *http.Request, found *file, name, cacheControl string) {
	if found == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	etag := `"` + found.etag + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", cacheControl)
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	kind := mime.TypeByExtension(path.Ext(name))
	switch path.Ext(name) {
	case ".scsyndef":
		kind = "application/octet-stream"
	case ".webmanifest":
		kind = "application/manifest+json"
	case ".woff2":
		kind = "font/woff2"
	}
	if kind == "" {
		kind = "application/octet-stream"
	}
	w.Header().Set("Content-Type", kind)
	w.Write(found.data)
}
