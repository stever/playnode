package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strings"
)

// Sounds that users upload. A track's sounds are synths compiled by SuperCollider, and a user who has the
// role "uploader" may send one of their own making: a .scsyndef file that holds one synth. It is kept on
// their account, and they add it to their tracks as they would a sound of another track (the page keeps
// what a track needs of it in the track's settings, and fetches the file from here when the track plays).
//
// The file is read through before it is kept, so that what is kept is a synth and nothing else, and it is
// refused, with the reason, if it could not play on a track: it must play into the bus that its control
// "out" names, as the tracks' own synths do. Nothing here can tell how much of a listener's processor a synth
// will take, which is why uploading is a role and not for everyone.

const (
	soundBytesMax = 200_000
	soundsMax     = 100 // For one user, not counting those removed.
	soundTitleMax = 60
)

type synthControl struct {
	Name  string  `json:"name"`
	Value float64 `json:"value"`
	Size  int     `json:"size"` // More than 1 for a control that is a list of values.
}

type synthFile struct {
	Name     string
	Controls []synthControl
	UGens    map[string]bool // The kinds of unit it is built from.
}

// Units that do not work in the browser's engine, with why.
var unitsRefused = map[string]string{
	"LocalIn":  "feedback through LocalIn and LocalOut does not go round in the browser's engine; use InFeedback and a bus",
	"LocalOut": "feedback through LocalIn and LocalOut does not go round in the browser's engine; use InFeedback and a bus",
	"DiskIn":   "it reads a file from disk",
	"VDiskIn":  "it reads a file from disk",
	"DiskOut":  "it writes a file to disk",
}

// readSynthFile reads a compiled synth file through, and answers what it holds or why it is not one.
func readSynthFile(data []byte) (*synthFile, error) {
	notOne := errors.New("This is not a compiled SuperCollider synth (a .scsyndef file).")
	at := 0
	short := false
	// The next so many bytes; if there are not so many, the file is short and what is answered is zeros.
	take := func(n int) []byte {
		if n < 0 || n > len(data)-at {
			short = true
			at = len(data)
			return make([]byte, min(max(n, 0), 255))
		}
		at += n
		return data[at-n : at]
	}
	if len(data) < 10 || string(data[:4]) != "SCgf" {
		return nil, notOne
	}
	at = 4
	version := int(binary.BigEndian.Uint32(take(4)))
	if version != 1 && version != 2 {
		return nil, notOne
	}
	i16 := func() int { return int(binary.BigEndian.Uint16(take(2))) }
	count := func() int {
		if version == 1 {
			return i16()
		}
		return int(int32(binary.BigEndian.Uint32(take(4))))
	}
	word := func() string {
		return string(take(int(take(1)[0])))
	}
	number := func() float64 {
		return float64(math.Float32frombits(binary.BigEndian.Uint32(take(4))))
	}
	// A count that the rest of the file could not hold, each thing taking at least `each` bytes.
	sane := func(n, each int) bool { return !short && n >= 0 && n*each <= len(data)-at }

	if synths := i16(); synths != 1 {
		return nil, fmt.Errorf("This file holds %d synths. Send a file that holds one.", synths)
	}
	out := &synthFile{Name: word(), UGens: map[string]bool{}}

	constants := count()
	if !sane(constants, 4) {
		return nil, notOne
	}
	take(constants * 4)

	values := make([]float64, 0)
	params := count()
	if !sane(params, 4) {
		return nil, notOne
	}
	for i := 0; i < params; i++ {
		values = append(values, number())
	}

	names := count()
	if !sane(names, 2) {
		return nil, notOne
	}
	type named struct {
		name  string
		index int
	}
	var all []named
	for i := 0; i < names; i++ {
		name, index := word(), count()
		if index < 0 || index >= params {
			return nil, notOne
		}
		all = append(all, named{name, index})
	}
	// A control's values run from its place to the next control's.
	sort.SliceStable(all, func(i, j int) bool { return all[i].index < all[j].index })
	for i, each := range all {
		end := params
		if i+1 < len(all) {
			end = all[i+1].index
		}
		value := values[each.index]
		if math.IsNaN(value) || math.IsInf(value, 0) {
			value = 0
		}
		out.Controls = append(out.Controls, synthControl{each.name, value, max(end-each.index, 1)})
	}

	units := count()
	if !sane(units, 6) {
		return nil, notOne
	}
	for i := 0; i < units; i++ {
		kind := word()
		take(1) // Its rate.
		inputs, outputs := count(), count()
		take(2) // Which of its kind.
		width := 4
		if version == 2 {
			width = 8
		}
		if !sane(inputs, width) {
			return nil, notOne
		}
		take(inputs * width)
		if !sane(outputs, 1) {
			return nil, notOne
		}
		take(outputs)
		out.UGens[kind] = true
	}

	variants := i16()
	if !sane(variants, 1) {
		return nil, notOne
	}
	for i := 0; i < variants; i++ {
		word()
		take(params * 4)
	}
	if short || at != len(data) {
		return nil, notOne
	}

	// A name the engine and the page can use.
	if out.Name == "" || len(out.Name) > 60 || strings.ContainsFunc(out.Name, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-')
	}) {
		return nil, errors.New("The synth's name must be letters, digits, - and _ only, and no more than 60 of them.")
	}
	return out, nil
}

// playable says why a synth could not play on a track, or nil.
func (s *synthFile) playable() error {
	hasOut := false
	for _, control := range s.Controls {
		hasOut = hasOut || control.Name == "out"
	}
	if !hasOut {
		return errors.New(`The synth has no control called "out". A track tells each synth which bus to play into through that control: write it as |out = 0| and play with Out.ar(out, ...).`)
	}
	if !s.UGens["Out"] && !s.UGens["OffsetOut"] && !s.UGens["ReplaceOut"] && !s.UGens["XOut"] {
		return errors.New("The synth plays nothing: it has no Out.")
	}
	kinds := make([]string, 0, len(s.UGens))
	for kind := range s.UGens {
		kinds = append(kinds, kind)
	}
	sort.Strings(kinds)
	for _, kind := range kinds {
		if why, refused := unitsRefused[kind]; refused {
			return fmt.Errorf("The synth uses %s, which cannot be used here: %s.", kind, why)
		}
	}
	return nil
}

type sound struct {
	Key, Name, Title   string
	Controls, Settings string
	Created            int64
}

func (x *sound) json() map[string]any {
	return map[string]any{
		"key":      x.Key,
		"name":     x.Name,
		"title":    x.Title,
		"controls": rawOr(&x.Controls, "[]"),
		"settings": objectOr(x.Settings),
		"files":    "/sounds/" + x.Key + "/", // The synth is at synthdefs/<name>.scsyndef under this, as in a piece.
		"created":  x.Created,
	}
}

const soundColumns = `key, name, title, controls::text, settings::text, created`

func scanSound(row interface{ Scan(...any) error }) (sound, error) {
	var x sound
	err := row.Scan(&x.Key, &x.Name, &x.Title, &x.Controls, &x.Settings, &x.Created)
	return x, err
}

// needUploader is the logged-in user if they may upload sounds; otherwise it answers 403.
func (a *app) needUploader(w http.ResponseWriter, r *http.Request) (*user, bool) {
	who, ok := a.need(w, r)
	if ok && !who.has("uploader") {
		w.WriteHeader(http.StatusForbidden)
		return nil, false
	}
	return who, ok
}

// handleMySounds lists the sounds a user has uploaded, the latest first (GET), or takes a new one (POST):
// the file itself is what is sent, and ?title= is what to call it (otherwise the synth's name).
func (a *app) handleMySounds(w http.ResponseWriter, r *http.Request) {
	who, ok := a.needUploader(w, r)
	if !ok {
		return
	}
	ctx := r.Context()

	if r.Method == http.MethodPost {
		data, ok := readBody(w, r, soundBytesMax)
		if !ok {
			return
		}
		file, err := readSynthFile(data)
		if err == nil {
			err = file.playable()
		}
		if err != nil {
			problem(w, err.Error())
			return
		}
		var have int
		must(a.db.QueryRow(ctx, `select count(*) from sounds where user_id = $1 and not removed`, who.ID).Scan(&have))
		if have >= soundsMax {
			problem(w, fmt.Sprintf("You have %d uploaded sounds, which is the most there can be. Remove one first.", have))
			return
		}
		title := strings.Join(strings.Fields(r.URL.Query().Get("title")), " ")
		if title == "" {
			title = file.Name
		}
		if len([]rune(title)) > soundTitleMax {
			title = string([]rune(title)[:soundTitleMax])
		}
		x, err := scanSound(a.db.QueryRow(ctx,
			`insert into sounds (key, user_id, name, title, data, controls, created) values ($1, $2, $3, $4, $5, $6, $7) returning `+soundColumns,
			newKey(), who.ID, file.Name, title, data, marshal(file.Controls), now()))
		must(err)
		writeJSON(w, http.StatusOK, x.json())
		return
	}

	rows := must1(a.db.Query(ctx, `select `+soundColumns+` from sounds where user_id = $1 and not removed order by created desc, id desc`, who.ID))
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		x, err := scanSound(rows)
		must(err)
		out = append(out, x.json())
	}
	writeJSON(w, http.StatusOK, out)
}

// handleMySound changes what an uploaded sound is called and what its user has said about it (PUT:
// {"title": ..., "settings": {...}}, either or both), or removes it from their list (DELETE). The file of
// one that is removed stays where it was, since tracks may play it.
func (a *app) handleMySound(w http.ResponseWriter, r *http.Request) {
	who, ok := a.needUploader(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	key := r.PathValue("key")

	if r.Method == http.MethodDelete {
		tag := must1(a.db.Exec(ctx, `update sounds set removed = true where key = $1 and user_id = $2 and not removed`, key, who.ID))
		if tag.RowsAffected() == 0 {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}

	data, ok := readBody(w, r, 20_000)
	if !ok {
		return
	}
	var sent struct {
		Title    *string
		Settings *json.RawMessage
	}
	if json.Unmarshal(data, &sent) != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if sent.Title != nil {
		title := strings.Join(strings.Fields(*sent.Title), " ")
		if title == "" || len([]rune(title)) > soundTitleMax {
			problem(w, fmt.Sprintf("A sound's name is 1 to %d letters.", soundTitleMax))
			return
		}
		sent.Title = &title
	}
	if sent.Settings != nil {
		var object map[string]json.RawMessage
		if json.Unmarshal(*sent.Settings, &object) != nil || object == nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
	}
	var settings *string
	if sent.Settings != nil {
		text := string(*sent.Settings)
		settings = &text
	}
	x, err := scanSound(a.db.QueryRow(ctx,
		`update sounds set title = coalesce($3, title), settings = coalesce($4::jsonb, settings)
		 where key = $1 and user_id = $2 and not removed returning `+soundColumns,
		key, who.ID, sent.Title, settings))
	if !found(err) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	writeJSON(w, http.StatusOK, x.json())
}

// handleSoundFile sends an uploaded synth, to anyone: a track that has it among its sounds may be played
// by anyone who can open the track. The address ends as a piece's synth does, synthdefs/<name>.scsyndef.
// A sound never changes, so it may be kept by whoever fetches it.
func (a *app) handleSoundFile(w http.ResponseWriter, r *http.Request) {
	var data []byte
	if !found(a.db.QueryRow(r.Context(), `select data from sounds where key = $1 and name || '.scsyndef' = $2`,
		r.PathValue("key"), r.PathValue("file")).Scan(&data)) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(data)
}
