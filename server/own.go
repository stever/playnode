package main

import (
	"encoding/json"
	"regexp"
)

// What a remix, a recorded mix and a room's DJ say is passed on to other people's players, which load the
// synths and tracks that it names. So it may name only this site's own: the files of a piece, of a remix's
// piece, or of a sound that an uploader has put here, each of which the site has checked. Anything else would
// have a listener's player fetch whatever someone liked from wherever they liked. The player checks the
// same (ownFiles in src/engine.js), since what is already kept was not checked when it was saved.

var (
	ownFiles      = regexp.MustCompile(`^/(pieces|remixes|sounds)/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*/$`)
	ownSynthName  = regexp.MustCompile(`^[A-Za-z0-9_-]{1,100}$`)
	ownAddedSynth = regexp.MustCompile(`^x[0-9]{1,3}_[A-Za-z0-9_-]{1,100}$`)
)

// settingsAreOwn says whether a track's settings name only this site's files for the sounds added to it.
// Settings that are not an object, or whose sounds are not a list, add no sounds: the player takes none
// from them.
func settingsAreOwn(settings json.RawMessage) bool {
	var has struct {
		Sounds json.RawMessage `json:"sounds"`
	}
	if len(settings) == 0 || json.Unmarshal(settings, &has) != nil || has.Sounds == nil {
		return true
	}
	var sounds []json.RawMessage
	if json.Unmarshal(has.Sounds, &sounds) != nil {
		return true
	}
	for _, sound := range sounds {
		var one struct {
			From any `json:"from"`
			Name any `json:"name"`
			Def  any `json:"def"`
		}
		if json.Unmarshal(sound, &one) != nil {
			continue // Not an object: the player leaves it out.
		}
		from, isFrom := one.From.(string)
		name, isName := one.Name.(string)
		def, isDef := one.Def.(string)
		if !isFrom || !isName || !isDef {
			continue // The player leaves out a sound without all three.
		}
		if !ownFiles.MatchString(from) || !ownSynthName.MatchString(name) || !ownAddedSynth.MatchString(def) {
			return false
		}
	}
	return true
}

// trackIsOwn says the same of a track as a mix or a room's DJ describes it: where its files are, and how
// it is set.
func trackIsOwn(track json.RawMessage) bool {
	var has struct {
		URL      any             `json:"url"`
		Settings json.RawMessage `json:"settings"`
	}
	if json.Unmarshal(track, &has) != nil {
		return false
	}
	url, isText := has.URL.(string)
	return isText && ownFiles.MatchString(url) && settingsAreOwn(has.Settings)
}
