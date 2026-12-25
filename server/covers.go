package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"path"
	"strconv"
	"strings"
)

// The picture of a track, a remix or a user. It is one of
//
//	{"kind": "still", "url": "/covers/<file>", "preset": name}   a moment of one of the site's visuals,
//	                                                             which the page draws and sends as a JPEG
//	{"kind": "data", "seed": n, "sections": [{"bars": b, "levels": "0379..."}, ...]}
//	                                                             a drawing of the track itself
//	{"kind": "art", "style": "flow" | "rings" | "haze", "seed": n}   a pattern the page draws from a number
//	{"kind": "image", "url": "/covers/<file>"}                   an image of the user's own, which the page
//	                                                             has cut square and made small
//	{"kind": "letter", "seed": n}                                for a user: their first letter on colours
//
// or nothing, for which the page draws one from the name. Stills and images are kept in the database (the
// table "covers") and served at /covers/<name>. An image or a still that a user sends is seen by nobody else until a moderator has
// accepted it (see moderation.go): only the picture of one of the site's own tracks, which a publisher
// chooses, is shown at once. Whatever is sent as a JPEG is kept only if it is small, in bytes and in pixels: the
// server does not take anyone's word for that.

const (
	stillMaxBytes   = 150000
	stillPrefix     = "data:image/jpeg;base64,"
	stillMaxSide    = 320
	dataMaxSections = 200
	dataMaxSounds   = 40
	coverBodyMax    = 260000
)

var (
	artStyles  = set("flow", "rings", "haze")
	trackKinds = set("still", "data", "art", "image")
	userKinds  = set("still", "art", "letter", "image")
)

var errNotAPicture = errors.New("not a picture")

// coverOf reads a picture that is kept: its kind and, for a still or an image, where its file is served.
func coverOf(text *string) (kind, url string) {
	if text == nil {
		return "", ""
	}
	var cover struct {
		Kind string `json:"kind"`
		URL  string `json:"url"`
	}
	json.Unmarshal([]byte(*text), &cover)
	return cover.Kind, cover.URL
}

// jpegSize is the width and height that a JPEG says it has.
func jpegSize(data []byte) (width, height int, ok bool) {
	at := 2
	for at+9 < len(data) {
		if data[at] != 0xFF {
			return 0, 0, false
		}
		marker := data[at+1]
		if marker == 0xFF {
			at++
			continue
		}
		if (marker >= 0xD0 && marker <= 0xD9) || marker == 0x01 {
			at += 2
			continue
		}
		length := int(data[at+2])<<8 | int(data[at+3])
		// A start of frame, which is where the size is written.
		if marker >= 0xC0 && marker <= 0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC {
			return int(data[at+7])<<8 | int(data[at+8]), int(data[at+5])<<8 | int(data[at+6]), true
		}
		if marker == 0xDA || length < 2 {
			return 0, 0, false
		}
		at += 2 + length
	}
	return 0, 0, false
}

func marshal(value any) string {
	data, err := json.Marshal(value)
	must(err)
	return string(data)
}

// makeCover is what to keep for a picture that the page has sent, as text, or nil for no picture.
// `name` is what a file is called after, and `kinds` the kinds of picture that it may be.
func (a *app) makeCover(ctx context.Context, sent any, name string, kinds map[string]bool) (*string, error) {
	if sent == nil {
		return nil, nil
	}
	cover, ok := sent.(map[string]any)
	if !ok {
		return nil, errNotAPicture
	}
	kind, _ := cover["kind"].(string)
	if !kinds[kind] {
		return nil, errNotAPicture
	}
	seed, hasSeed := whole(cover["seed"], 0, 1<<32-1)
	keep := func(value any) (*string, error) {
		text := marshal(value)
		return &text, nil
	}

	switch kind {
	case "letter":
		if !hasSeed {
			return nil, errNotAPicture
		}
		return keep(map[string]any{"kind": "letter", "seed": seed})

	case "art":
		style, _ := cover["style"].(string)
		if !hasSeed || !artStyles[style] {
			return nil, errNotAPicture
		}
		return keep(map[string]any{"kind": "art", "style": style, "seed": seed})

	case "data":
		sections, _ := cover["sections"].([]any)
		if !hasSeed || len(sections) == 0 || len(sections) > dataMaxSections {
			return nil, errNotAPicture
		}
		kept := []map[string]any{}
		for _, each := range sections {
			section, _ := each.(map[string]any)
			bars, _ := section["bars"].(json.Number)
			levels, isText := section["levels"].(string)
			length, err := strconv.ParseFloat(string(bars), 64)
			if err != nil || !(length > 0 && length <= 1000) || !isText || len(levels) > dataMaxSounds ||
				strings.Trim(levels, "0123456789") != "" {
				return nil, errNotAPicture
			}
			kept = append(kept, map[string]any{"bars": bars, "levels": levels})
		}
		return keep(map[string]any{"kind": "data", "seed": seed, "sections": kept})

	case "still", "image":
		image, _ := cover["image"].(string)
		if !strings.HasPrefix(image, stillPrefix) {
			return nil, errNotAPicture
		}
		data, err := base64.StdEncoding.Strict().DecodeString(image[len(stillPrefix):])
		// A JPEG, by how it starts and ends, and not a large one.
		if err != nil || len(data) > stillMaxBytes || !bytes.HasPrefix(data, []byte{0xFF, 0xD8, 0xFF}) || !bytes.HasSuffix(data, []byte{0xFF, 0xD9}) {
			return nil, errNotAPicture
		}
		// And not large to look at either: no wider or taller than the page makes them.
		width, height, ok := jpegSize(data)
		if !ok || width < 1 || width > stillMaxSide || height < 1 || height > stillMaxSide {
			return nil, errNotAPicture
		}
		var preset *string
		if given, has := cover["preset"]; has && given != nil {
			text, isText := given.(string)
			if !isText || len([]rune(text)) > 200 {
				return nil, errNotAPicture
			}
			preset = &text
		}

		// The file's name changes with what it holds, so that a browser does not show an old one.
		sum := sha256.Sum256(data)
		filename := name + "-" + hex.EncodeToString(sum[:])[:12] + ".jpg"
		if _, err := a.db.Exec(ctx, `insert into covers (name, data, created) values ($1, $2, $3) on conflict (name) do nothing`,
			filename, data, now()); err != nil {
			return nil, err
		}
		if kind == "image" {
			return keep(map[string]any{"kind": "image", "url": "/covers/" + filename})
		}
		return keep(map[string]any{"kind": "still", "url": "/covers/" + filename, "preset": preset})
	}
	return nil, errNotAPicture
}

// readCover is the picture sent with a request, as {"cover": {...} or null}, as the text to keep for it.
// If it is not one, it answers 400 (or 413) and false.
func (a *app) readCover(w http.ResponseWriter, r *http.Request, name string, kinds map[string]bool) (*string, bool) {
	sent, ok := readObject(w, r, coverBodyMax)
	if !ok {
		return nil, false
	}
	given, has := sent["cover"]
	if !has {
		w.WriteHeader(http.StatusBadRequest)
		return nil, false
	}
	text, err := a.makeCover(r.Context(), given, name, kinds)
	if errors.Is(err, errNotAPicture) {
		w.WriteHeader(http.StatusBadRequest)
		return nil, false
	}
	must(err)
	return text, true
}

// removeCoverFile takes away the file of a still or an image that is no longer anything's picture: that of
// the picture there was, unless the picture there is now has the same file.
func (a *app) removeCoverFile(was, is *string) {
	kind, url := coverOf(was)
	if kind != "still" && kind != "image" {
		return
	}
	if _, now := coverOf(is); now == url {
		return
	}
	a.db.Exec(context.Background(), `delete from covers where name = $1`, path.Base(url))
	a.files.forget("covers " + path.Base(url))
}

// handleCover serves a picture. Its name changes with what it holds, so a browser may keep it for good.
func (a *app) handleCover(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	a.serveStored(w, r, a.stored(r.Context(), "covers", name, 0), name, "public, max-age=31536000, immutable")
}

// waits says whether a picture, as it is kept, is one that nobody else sees until a moderator has accepted
// it: an image of the user's own, and a still too. A still is meant to be a moment of one of the site's
// visuals, but it arrives as a JPEG like any other, and the server cannot tell that it is what it says.
func waits(text *string) bool {
	kind, _ := coverOf(text)
	return kind == "image" || kind == "still"
}

// samePicture says whether two pictures, as they are kept, are the same picture.
func samePicture(one, other *string) bool {
	if one == nil || other == nil {
		return one == other
	}
	var a, b any
	if json.Unmarshal([]byte(*one), &a) != nil || json.Unmarshal([]byte(*other), &b) != nil {
		return *one == *other
	}
	return marshal(a) == marshal(b)
}
