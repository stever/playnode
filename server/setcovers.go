package main

import (
	"encoding/json"
	"net/http"
)

// The picture of a recorded mix or of a room, chosen by its owner. There is no one track for it to be a
// drawing of, so it is a still from the visuals, a pattern, or an image of the owner's own, which waits for
// a moderator as a remix's does.

var setKinds = set("still", "art", "image")

// picture is what is kept of one, and what of it is sent to the one who asks.
type picture struct {
	Cover        json.RawMessage `json:"cover"`
	CoverPending bool            `json:"coverPending,omitempty"` // For its owner only: an image of theirs is waiting.
	CoverRefused bool            `json:"coverRefused,omitempty"` // For its owner only: their image was not accepted.
}

// pictureFor is a picture as it is sent to the one who asks. An image that no moderator has accepted yet
// is sent only to its owner: everyone else gets nothing, and sees a pattern.
func pictureFor(cover *string, pending int64, refused, mine bool) picture {
	if !mine {
		if pending > 0 {
			cover = nil
		}
		return picture{Cover: rawOr(cover, "null")}
	}
	return picture{Cover: rawOr(cover, "null"), CoverPending: pending > 0, CoverRefused: refused}
}

// handleOwnCover chooses the picture of one of the logged-in user's mixes or rooms: {"cover": {...}}, or
// {"cover": null} for the pattern that comes from its name.
func (a *app) handleOwnCover(table, called string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		who, ok := a.need(w, r)
		if !ok {
			return
		}
		ctx := r.Context()
		key := r.PathValue("key")
		var was *string
		var pending int64
		if !found(a.db.QueryRow(ctx, `select cover, cover_pending from `+table+` where key = $1 and owner = $2`, key, who.ID).Scan(&was, &pending)) {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		text, ok := a.readCover(w, r, called+"-"+key, setKinds)
		if !ok {
			return
		}
		if samePicture(was, text) {
			writeJSON(w, http.StatusOK, pictureFor(text, pending, false, true))
			return
		}

		pending = 0
		if kind, _ := coverOf(text); kind == "image" {
			pending = now()
		}
		must1(a.db.Exec(ctx, `update `+table+` set cover = $3, cover_pending = $4, cover_refused = false where key = $1 and owner = $2`,
			key, who.ID, text, pending))
		a.removeCoverFile(was, text)
		writeJSON(w, http.StatusOK, pictureFor(text, pending, false, true))
	}
}
