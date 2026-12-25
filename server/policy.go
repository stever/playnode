package main

import (
	"crypto/rand"
	"encoding/base64"
	"html/template"
	"net/url"
	"regexp"
	"strings"
)

// The content security policy of the site's pages: what a page may load, run and connect to. It is the
// second line of defence. Nothing a user writes is put into a page as HTML or script, and if that ever went
// wrong this is what would stop the script from running or from sending anything away.
//
// A page loads from the site itself and nowhere else. Its own inline scripts carry a number made for that
// one answer (a nonce), and a script without it does not run. What stays open, because the player needs it:
//
//   - 'unsafe-eval' and 'wasm-unsafe-eval': the visuals compile their presets to functions, and the synth
//     engine is WebAssembly. Script still cannot be loaded from anywhere but the site.
//   - blob: for workers, which the player makes for its timers, and for pictures and sound it makes itself.
//   - inline styles, which the page's components write.
//
// Exceptions are the site's to make, in its settings (see .env.example):
//
//   - What the site's admin adds to every page (its head and body HTML, for icons and analytics) is the
//     site's own, and its <script> tags are given the nonce.
//   - CSP_SOURCES names other sites that pages may also load from and connect to, which a script added
//     there may need.
//   - CSP=off sends pages with no policy but the few lines every answer has.

// One source of CSP_SOURCES: a scheme and a host, which may start with "*." and may have a port. Nothing
// that could end the list or name a keyword.
var policySource = regexp.MustCompile(`^(https?|wss?)://(\*\.)?[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:[0-9]{1,5})?$`)

// Every answer has these, pages and files alike (a theme's files have a stricter policy of their own).
const policyOfEverything = "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'"

func newNonce() string {
	bytes := make([]byte, 18)
	rand.Read(bytes)
	return base64.RawURLEncoding.EncodeToString(bytes) // Letters, digits, - and _: nothing a page has to escape.
}

// pagePolicy is the policy of a page whose own scripts carry this nonce.
func (c config) pagePolicy(nonce string) string {
	if c.policyOff {
		return policyOfEverything
	}
	more := c.policySources
	// A live room's connection is to the site itself. Browsers that do not count that as 'self' are told.
	sockets := ""
	if site, err := url.Parse(c.siteURL); err == nil && site.Host != "" {
		sockets = " ws://" + site.Host + " wss://" + site.Host
	}
	return strings.Join([]string{
		"default-src 'self'" + more,
		"script-src 'self' 'nonce-" + nonce + "' 'unsafe-eval' 'wasm-unsafe-eval' blob:" + more,
		"worker-src 'self' blob:",
		"style-src 'self' 'unsafe-inline'" + more,
		"img-src 'self' data: blob:" + more,
		"font-src 'self' data:" + more,
		"media-src 'self' data: blob:" + more,
		"connect-src 'self' data: blob:" + sockets + more,
		"frame-src 'self'" + more,
		policyOfEverything,
	}, "; ")
}

var scriptTag = regexp.MustCompile(`(?i)<script\b`)

// withNonce is HTML of the site's own with the nonce on each of its scripts.
func withNonce(html template.HTML, nonce string) template.HTML {
	return template.HTML(scriptTag.ReplaceAllString(string(html), `<script nonce="`+nonce+`"`))
}
