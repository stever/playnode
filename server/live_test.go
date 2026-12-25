package main

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
)

func join(t *testing.T, address, first string) *websocket.Conn {
	t.Helper()
	conn, _, err := websocket.DefaultDialer.Dial(address, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := conn.WriteMessage(websocket.TextMessage, []byte(first)); err != nil {
		t.Fatal(err)
	}
	return conn
}

func next(t *testing.T, conn *websocket.Conn) map[string]json.RawMessage {
	t.Helper()
	conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, data, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("reading: %v", err)
	}
	var message map[string]json.RawMessage
	json.Unmarshal(data, &message)
	return message
}

// The next message that has the part named, passing over others (counts of listeners, the time).
func nextWith(t *testing.T, conn *websocket.Conn, part string) map[string]json.RawMessage {
	t.Helper()
	for i := 0; i < 20; i++ {
		message := next(t, conn)
		if _, ok := message[part]; ok {
			return message
		}
	}
	t.Fatalf("no message with %q", part)
	return nil
}

func TestRoomsAndLive(t *testing.T) {
	server := testServer(t)
	db, _ := pgxpool.New(context.Background(), os.Getenv("TEST_DATABASE_URL"))
	defer db.Close()
	db.Exec(context.Background(), `delete from rooms`)

	// A room needs a login and a name.
	if status, _ := call(t, server, "POST", "/api/me/rooms", "", `{"name": "Basement"}`); status != 403 {
		t.Fatalf("a room without a login: %d", status)
	}
	if status, _ := call(t, server, "POST", "/api/me/rooms", "one", `{"name": "  "}`); status != 400 {
		t.Fatalf("a room without a name: %d", status)
	}
	status, body := call(t, server, "POST", "/api/me/rooms", "one", `{"name": "Basement", "public": true}`)
	var made room
	json.Unmarshal([]byte(body), &made)
	if status != 201 || len(made.Key) != 12 || !made.Public || !made.Mine || made.Live {
		t.Fatalf("making a room: %d %s", status, body)
	}
	status, body = call(t, server, "POST", "/api/me/rooms", "two", `{"name": "Attic"}`)
	var private room
	json.Unmarshal([]byte(body), &private)

	// What a room says about itself: its owner's to write, tidied and kept short, and sent with the room.
	status, body = call(t, server, "PUT", "/api/me/rooms/"+made.Key, "one", `{"about": "  Slow\nand low.  `+strings.Repeat("z", 600)+`"}`)
	var told room
	json.Unmarshal([]byte(body), &told)
	if status != 200 || !strings.HasPrefix(told.About, "Slow and low. z") || len([]rune(told.About)) != maxAboutLength || told.Name != "Basement" {
		t.Fatalf("a room's description: %d %s", status, body)
	}
	if status, _ := call(t, server, "PUT", "/api/me/rooms/"+made.Key, "two", `{"about": "Mine now"}`); status != 404 {
		t.Fatalf("describing someone else's room: %d", status)
	}
	call(t, server, "PUT", "/api/me/rooms/"+made.Key, "one", `{"about": "Slow and low."}`)
	if _, body := call(t, server, "GET", "/api/rooms/"+made.Key, "", ""); !strings.Contains(body, `"about":"Slow and low."`) {
		t.Fatalf("a room with its description: %s", body)
	}
	if _, body := call(t, server, "PUT", "/api/me/rooms/"+made.Key, "one", `{"public": true}`); !strings.Contains(body, `"about":"Slow and low."`) {
		t.Fatalf("a description kept through another change: %s", body)
	}

	// A room's picture is its owner's to choose, and is sent with the room.
	if status, _ := call(t, server, "PUT", "/api/me/rooms/"+made.Key+"/cover", "two", `{"cover": {"kind": "art", "style": "rings", "seed": 3}}`); status != 404 {
		t.Fatalf("the picture of someone else's room: %d", status)
	}
	if status, body := call(t, server, "PUT", "/api/me/rooms/"+made.Key+"/cover", "one", `{"cover": {"kind": "art", "style": "rings", "seed": 3}}`); status != 200 || !strings.Contains(body, `"rings"`) {
		t.Fatalf("a room's picture: %d %s", status, body)
	}
	if _, body := call(t, server, "GET", "/api/rooms/"+made.Key, "", ""); !strings.Contains(body, `"rings"`) {
		t.Fatalf("a room with its picture: %s", body)
	}

	// The public one is listed for everyone; the private one only for its owner, but opens by its address.
	_, body = call(t, server, "GET", "/api/rooms", "", "")
	if !strings.Contains(body, made.Key) || strings.Contains(body, private.Key) {
		t.Fatalf("the public rooms: %s", body)
	}
	if status, _ := call(t, server, "GET", "/api/rooms/"+private.Key, "", ""); status != 200 {
		t.Fatalf("a private room by its address: %d", status)
	}
	if status, _ := call(t, server, "PUT", "/api/me/rooms/"+made.Key, "two", `{"name": "Mine now"}`); status != 404 {
		t.Fatalf("changing someone else's room: %d", status)
	}

	address := "ws" + strings.TrimPrefix(server.URL, "http") + "/api/rooms/" + made.Key + "/live"

	// Only the owner can be the DJ.
	wrong := join(t, address, `{"login": "two", "dj": true}`)
	wrong.SetReadDeadline(time.Now().Add(3 * time.Second))
	if _, _, err := wrong.ReadMessage(); err == nil {
		t.Fatal("someone else was let in as the DJ")
	}

	dj := join(t, address, `{"login": "one", "dj": true}`)
	nextWith(t, dj, "hello")
	early := join(t, address, `{"login": ""}`)
	var hello liveHello
	json.Unmarshal(nextWith(t, early, "hello")["hello"], &hello)
	if hello.Live || len(hello.Events) != 0 {
		t.Fatalf("a room that is not live: %+v", hello)
	}

	// The DJ starts, and what the decks do reaches a listener who is there.
	send := func(message string) {
		if err := dj.WriteMessage(websocket.TextMessage, []byte(message)); err != nil {
			t.Fatal(err)
		}
	}
	send(`{"start": true, "now": 0}`)
	nextWith(t, early, "live")
	send(`{"e": {"t": 0.1, "d": "a", "k": "track", "n": 0}, "track": {"url": "/pieces/x/"}, "now": 0.1}`)
	send(`{"e": {"t": 0.1, "d": "a", "k": "start", "at": 0.25}, "now": 0.1}`)
	got := nextWith(t, early, "track")
	if string(got["track"]) != `{"url": "/pieces/x/"}` && string(got["track"]) != `{"url":"/pieces/x/"}` {
		t.Fatalf("the track passed on: %s", got["track"])
	}
	if !strings.Contains(string(nextWith(t, early, "e")["e"]), `"start"`) {
		t.Fatal("the start was not passed on")
	}

	// A change of visual belongs to no deck, and is passed on too.
	send(`{"e": {"t": 0.2, "k": "visual", "id": 7}, "now": 0.2}`)
	if !strings.Contains(string(nextWith(t, early, "e")["e"]), `"visual"`) {
		t.Fatal("the visual was not passed on")
	}

	// The room now says that it is live, with one listener.
	_, body = call(t, server, "GET", "/api/rooms/"+made.Key, "", "")
	json.Unmarshal([]byte(body), &made)
	if !made.Live || made.Listeners != 1 {
		t.Fatalf("the room while live: %s", body)
	}

	// Someone who comes in later is sent what there has been, and the DJ's time.
	late := join(t, address, `{"login": ""}`)
	json.Unmarshal(nextWith(t, late, "hello")["hello"], &hello)
	if !hello.Live || len(hello.Events) != 3 || len(hello.Tracks) != 1 || hello.Now == nil || *hello.Now < 0.1 || hello.Listeners != 2 {
		t.Fatalf("coming in late: %+v", hello)
	}

	// The three of them are on the floor, and a reaction from one reaches the others, saying whose it is.
	if len(hello.Floor) != 3 || hello.You == 0 {
		t.Fatalf("the floor: %+v", hello)
	}
	djs := 0
	for _, person := range hello.Floor {
		if person.DJ && person.Handle != nil && *person.Handle == "one" {
			djs++
		}
	}
	if djs != 1 {
		t.Fatalf("the DJ on the floor: %+v", hello.Floor)
	}
	late.WriteMessage(websocket.TextMessage, []byte(`{"r": "spam"}`))
	late.WriteMessage(websocket.TextMessage, []byte(`{"r": "tune"}`))
	var reacts [][2]any
	json.Unmarshal(nextWith(t, early, "reacts")["reacts"], &reacts)
	if len(reacts) != 1 || reacts[0][0] != float64(hello.You) || reacts[0][1] != "tune" {
		t.Fatalf("the reaction: %v", reacts)
	}

	// What is not as it should be ends the DJ's connection, and with it the session.
	send(`{"e": {"t": 1, "d": "c", "k": "start"}}`)
	end := nextWith(t, late, "live")
	if string(end["live"]) != "false" || !strings.Contains(string(end["e"]), `"end"`) {
		t.Fatalf("the end of the session: %v", end)
	}

	// A listener cannot say anything that is passed on.
	late.WriteMessage(websocket.TextMessage, []byte(`{"start": true}`))
	time.Sleep(100 * time.Millisecond)
	_, body = call(t, server, "GET", "/api/rooms/"+made.Key, "", "")
	json.Unmarshal([]byte(body), &made)
	if made.Live {
		t.Fatal("a listener started a session")
	}

	if status, _ := call(t, server, "DELETE", "/api/me/rooms/"+made.Key, "one", ""); status != 204 {
		t.Fatalf("removing the room: %d", status)
	}
}
