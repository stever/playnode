package main

import (
	"fmt"
	"regexp"
	"strings"

	"golang.org/x/text/unicode/norm"
)

// The names that things are reached by, which share the top of the site's addresses:
//
//	/<track>            a track of the site
//	/<handle>           a user's profile
//	/<handle>/<remix>   a remix of that user's
//
// Each of these is the page about the thing. Under a track or a remix is the page where it is played and
// changed (/<track>/project), and under a handle the pages of who follows whom (/<handle>/followers), so a
// remix cannot take one of those names. So a handle cannot be a name the player uses itself, or the name of
// a track, and a track cannot be published under a name that a user has taken as their handle.

// First parts of addresses that the player uses itself.
var reserved = set("login", "logout", "account", "settings", "api", "static", "plausible", "remix", "remixes",
	"pieces", "sounds", "theme", "source", "u", "covers", "mix", "mixes", "rooms", "moderation", "admin", "themes")

// Names under a handle that the player uses itself.
var reservedRemixNames = set("about", "project", "followers", "following", "favourites", "remixes", "feed")

// A handle: 2 to 30 small letters, digits and hyphens.
var handlePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,29}$`)

// The name of a remix in its address: 1 to 60 of the same.
const remixSlugMax = 60

var remixSlugPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,59}$`)

func set(names ...string) map[string]bool {
	out := map[string]bool{}
	for _, name := range names {
		out[name] = true
	}
	return out
}

var (
	notWordChars = regexp.MustCompile(`[^A-Za-z0-9_\s-]`)
	runsOfSpaces = regexp.MustCompile(`[-\s]+`)
)

// slugify makes small letters, digits and hyphens of a title: accents are dropped, as is anything else
// that is not a letter, a digit or a space, and spaces become hyphens.
func slugify(value string) string {
	ascii := make([]byte, 0, len(value))
	for _, r := range norm.NFKD.String(value) {
		if r < 128 {
			ascii = append(ascii, byte(r))
		}
	}
	cleaned := strings.ToLower(strings.TrimSpace(notWordChars.ReplaceAllString(string(ascii), "")))
	return runsOfSpaces.ReplaceAllString(cleaned, "-")
}

// remixSlug is a name for a remix's address, made from its title, that is not among those its user has.
func remixSlug(title string, taken map[string]bool) string {
	cut := func(text string, length int) string {
		if len(text) > length {
			text = text[:length]
		}
		return strings.Trim(text, "-")
	}
	base := cut(strings.Trim(strings.ReplaceAll(slugify(title), "_", "-"), "-"), remixSlugMax)
	if base == "" {
		base = "remix"
	}
	slug := base
	for number := 2; taken[slug] || reservedRemixNames[slug]; number++ {
		ending := fmt.Sprintf("-%d", number)
		slug = cut(base, remixSlugMax-len(ending)) + ending
	}
	return slug
}
