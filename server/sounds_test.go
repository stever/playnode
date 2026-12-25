package main

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

// The synths in testdata were compiled by SuperCollider from small definitions: "pluck" (out, freq, amp,
// gate, cut, res, decay) and "tick" (out, amp, len, tone) are as a user might send; "nowhere" has no control
// called out; "loopy" has feedback through LocalIn and LocalOut.
func testSynth(t *testing.T, name string) string {
	t.Helper()
	data, err := os.ReadFile("testdata/" + name + ".scsyndef")
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestReadSynthFile(t *testing.T) {
	file, err := readSynthFile([]byte(testSynth(t, "pluck")))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, control := range file.Controls {
		names = append(names, control.Name)
	}
	if file.Name != "pluck" || strings.Join(names, " ") != "out freq amp gate cut res decay" {
		t.Errorf("pluck read as %q with %v", file.Name, names)
	}
	if file.Controls[1].Value != 110 || file.Controls[4].Value != 1800 || file.Controls[1].Size != 1 {
		t.Errorf("pluck's values: %+v", file.Controls)
	}
	if !file.UGens["Out"] || !file.UGens["RLPF"] || file.playable() != nil {
		t.Errorf("pluck's units: %v, %v", file.UGens, file.playable())
	}

	// Cut short anywhere, or with something after it, it is not a synth; and nothing makes the reading fail.
	whole := testSynth(t, "pluck")
	for length := 0; length < len(whole); length++ {
		if _, err := readSynthFile([]byte(whole[:length])); err == nil {
			t.Fatalf("the first %d bytes were read as a synth", length)
		}
	}
	if _, err := readSynthFile([]byte(whole + "x")); err == nil {
		t.Error("a synth with a byte after it was read as one")
	}
	for at := 0; at < len(whole); at++ {
		for _, value := range []byte{0, 0x7f, 0xff} {
			changed := []byte(whole)
			changed[at] = value
			readSynthFile(changed)
		}
	}
}

func TestSounds(t *testing.T) {
	server := testServer(t)
	send := func(login, name, query string) (int, map[string]any) {
		status, body := call(t, server, "POST", "/api/me/sounds"+query, login, testSynth(t, name))
		var out map[string]any
		json.Unmarshal([]byte(body), &out)
		return status, out
	}
	list := func(login string) []map[string]any {
		status, body := call(t, server, "GET", "/api/me/sounds", login, "")
		var out []map[string]any
		if status != 200 || json.Unmarshal([]byte(body), &out) != nil {
			t.Fatalf("the sounds of %q: %d %s", login, status, body)
		}
		return out
	}

	// Only someone with the role may send one, or has a list. Two has no roles.
	if status, _ := send("", "pluck", ""); status != 403 {
		t.Errorf("a sound sent without a login: %d", status)
	}
	if status, _ := send("two", "pluck", ""); status != 403 {
		t.Errorf("a sound sent without the role: %d", status)
	}
	if status, _ := call(t, server, "GET", "/api/me/sounds", "two", ""); status != 403 {
		t.Errorf("the list without the role: %d", status)
	}

	// What is not a synth, or could not play on a track, is refused with the reason.
	for body, reason := range map[string]string{
		"not a synth":               "not a compiled",
		testSynth(t, "nowhere"):     "no control called",
		testSynth(t, "loopy"):       "LocalIn",
		testSynth(t, "pluck")[:300]: "not a compiled",
	} {
		status, answer := call(t, server, "POST", "/api/me/sounds", "one", body)
		if status != 400 || !strings.Contains(answer, reason) {
			t.Errorf("a bad file (%q...): %d %s", body[:8], status, answer)
		}
	}
	if status, _ := call(t, server, "POST", "/api/me/sounds", "one", strings.Repeat("x", soundBytesMax+1)); status != 413 {
		t.Errorf("a file that is too large: %d", status)
	}
	if len(list("one")) != 0 {
		t.Fatal("something refused was kept")
	}

	// One that is taken says what it holds, and its file is there for anyone, as it was sent.
	status, pluck := send("one", "pluck", "?title=My+pluck")
	if status != 200 || pluck["name"] != "pluck" || pluck["title"] != "My pluck" || len(pluck["controls"].([]any)) != 7 {
		t.Fatalf("a sound sent: %d %v", status, pluck)
	}
	key := pluck["key"].(string)
	if pluck["files"] != "/sounds/"+key+"/" {
		t.Errorf("where its file is: %v", pluck["files"])
	}
	if status, body := call(t, server, "GET", "/sounds/"+key+"/synthdefs/pluck.scsyndef", "", ""); status != 200 || body != testSynth(t, "pluck") {
		t.Errorf("the file of a sound: %d, %d bytes", status, len(body))
	}
	if status, _ := call(t, server, "GET", "/sounds/"+key+"/synthdefs/other.scsyndef", "", ""); status != 404 {
		t.Errorf("another name under a sound: %d", status)
	}
	_, tick := send("one", "tick", "")
	if tick["title"] != "tick" || len(list("one")) != 2 || list("one")[0]["name"] != "tick" {
		t.Errorf("two sounds, the latest first: %v", list("one"))
	}

	// Its name and what is said about it can be changed, by its user only.
	path := "/api/me/sounds/" + key
	if status, _ := call(t, server, "PUT", path, "two", `{"title": "Theirs"}`); status != 403 {
		t.Errorf("someone else's sound changed: %d", status)
	}
	if status, body := call(t, server, "PUT", path, "one", `{"settings": {"ranges": {"cut": [200, 8000]}}}`); status != 200 ||
		!strings.Contains(body, `"My pluck"`) || !strings.Contains(body, `8000`) {
		t.Errorf("settings kept: %d %s", status, body)
	}
	if status, body := call(t, server, "PUT", path, "one", `{"title": "  Bright   pluck "}`); status != 200 ||
		!strings.Contains(body, `"Bright pluck"`) || !strings.Contains(body, `8000`) {
		t.Errorf("a new name: %d %s", status, body)
	}
	for _, body := range []string{`{"title": ""}`, `{"settings": []}`, `nothing`} {
		if status, _ := call(t, server, "PUT", path, "one", body); status != 400 {
			t.Errorf("a bad change %s: %d", body, status)
		}
	}

	// Removed, it is not listed and cannot be changed, but its file stays for the tracks that play it.
	if status, _ := call(t, server, "DELETE", path, "one", ""); status != 204 {
		t.Errorf("removing a sound: %d", status)
	}
	if status, _ := call(t, server, "DELETE", path, "one", ""); status != 404 {
		t.Errorf("removing it again: %d", status)
	}
	if status, _ := call(t, server, "PUT", path, "one", `{"title": "Back"}`); status != 404 {
		t.Errorf("changing a removed sound: %d", status)
	}
	if len(list("one")) != 1 {
		t.Errorf("the list after removing one: %v", list("one"))
	}
	if status, _ := call(t, server, "GET", "/sounds/"+key+"/synthdefs/pluck.scsyndef", "", ""); status != 200 {
		t.Errorf("the file of a removed sound: %d", status)
	}
}
