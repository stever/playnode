package main

import (
	"encoding/json"
	"errors"
	"hash/fnv"
	"math/rand/v2"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5"
)

// A room that is live. No sound passes through here. The DJ's player sends what its decks do as they do it
// (see src/recording.js): small messages, which are stamped into a log and passed on to everyone listening,
// whose own players do the same a few seconds behind. Someone who comes in part of the way through is sent
// the log so far. The server does not read what the decks do: it is a relay and a log.
//
// Everything is in this one program's memory for now. For more than one program to serve the same room,
// what is passed on would also go through the database's notifications.

const (
	maxLiveEvent    = 4 << 10   // One thing a deck did.
	maxLiveTrack    = 200 << 10 // A track and how it is set.
	maxLiveMessage  = maxLiveTrack + maxLiveEvent + 1024
	maxLiveBytes    = 4 << 20   // A session's log: what a recorded mix may be, as sent.
	maxLiveBytesAll = 256 << 20 // The logs of every room together.
	maxLiveEvents   = 200000
	maxLiveTracks   = 2000
	maxRoomClients  = 2000 // In one room.
	maxLiveClients  = 5000 // In every room together.
	maxLivePerAddr  = 200  // From one network address, which may be a whole office or a proxy.
	sendBuffer      = 512
	pingEvery       = 30 * time.Second
	loginWithin     = 10 * time.Second
	maxFloor        = 80                      // How many are shown on the floor.
	reactEvery      = 1500 * time.Millisecond // How often one person may react.
	reactBatch      = 250 * time.Millisecond  // Reactions are passed on together, this often.
	maxNamedReacts  = 40                      // Of a batch, how many say whose they are; the rest are counted.
)

// What a listener may say: one of these, and nothing else. The player has the words for them.
var reactions = map[string]bool{"tune": true, "heavy": true, "deeper": true, "rewind": true, "what": true, "mix": true}

// Someone in the room, as the others see them: a figure on the floor.
type floorPerson struct {
	ID     int64   `json:"id"`
	Seed   uint32  `json:"seed"` // What their figure's colours are made from.
	Handle *string `json:"handle"`
	Name   *string `json:"name"`
	DJ     bool    `json:"dj"`
}

type hub struct {
	mu      sync.Mutex
	rooms   map[string]*liveRoom
	clients int            // Connections, in every room together.
	from    map[string]int // And from each network address.

	bytes atomic.Int64 // What the logs of every room come to.
}

// enter counts a connection in, or says there is no room for it; leave counts it out.
func (h *hub) enter(address string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.clients >= maxLiveClients || h.from[address] >= maxLivePerAddr {
		return false
	}
	if h.from == nil {
		h.from = map[string]int{}
	}
	h.clients++
	h.from[address]++
	return true
}

func (h *hub) leave(address string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.clients--
	if h.from[address]--; h.from[address] <= 0 {
		delete(h.from, address)
	}
}

type liveRoom struct {
	hub        *hub
	logged     int64 // Bytes of tracks and events kept.
	gone       bool  // The hub no longer has it: whoever was about to come in asks the hub again.
	mu         sync.Mutex
	clients    map[*liveClient]bool
	dj         *liveClient
	live       bool
	session    int64             // Which run of mixing this is: each time the DJ starts, a new one.
	tracks     []json.RawMessage // The tracks of the session, as the DJ's player describes them.
	events     []json.RawMessage // What the decks have done in the session.
	nextID     int64
	shownCount int
	pending    [][2]any       // Reactions waiting to be passed on: whose and which.
	more       map[string]int // And those of people who are not shown, counted.
	flushing   bool
	now        float64 // The DJ's time when last heard from, in seconds of the session, and when that was.
	nowAt      time.Time
	hasNow     bool
}

type liveClient struct {
	conn    *websocket.Conn
	send    chan []byte
	dj      bool
	person  floorPerson
	shown   bool // Whether they are a figure on the floor.
	reacted time.Time
	once    sync.Once
}

func newHub() *hub {
	return &hub{rooms: map[string]*liveRoom{}}
}

func (h *hub) room(key string, make bool) *liveRoom {
	h.mu.Lock()
	defer h.mu.Unlock()
	found := h.rooms[key]
	if found == nil && make {
		found = &liveRoom{clients: map[*liveClient]bool{}, hub: h}
		h.rooms[key] = found
	}
	return found
}

func (h *hub) state(key string) (bool, int) {
	found := h.room(key, false)
	if found == nil {
		return false, 0
	}
	found.mu.Lock()
	defer found.mu.Unlock()
	return found.live, found.listeners()
}

func (h *hub) close(key string) {
	// The room is gone: everyone in it is let go.
	h.mu.Lock()
	found := h.rooms[key]
	delete(h.rooms, key)
	h.mu.Unlock()
	if found == nil {
		return
	}
	found.mu.Lock()
	defer found.mu.Unlock()
	for client := range found.clients {
		delete(found.clients, client)
		client.close()
	}
	found.live = false
	found.gone = true
	found.dropLog()
}

func (h *hub) forget(key string, found *liveRoom) {
	// A room with nobody in it that is not live is not kept.
	h.mu.Lock()
	defer h.mu.Unlock()
	found.mu.Lock()
	defer found.mu.Unlock()
	if len(found.clients) == 0 && !found.live && h.rooms[key] == found {
		delete(h.rooms, key)
		found.gone = true
		found.dropLog()
	}
}

// dropLog forgets a session's tracks and events, and counts them out of what all rooms keep.
func (r *liveRoom) dropLog() {
	r.hub.bytes.Add(-r.logged)
	r.logged, r.tracks, r.events = 0, nil, nil
}

func (c *liveClient) close() {
	c.once.Do(func() { close(c.send) })
}

func (r *liveRoom) listeners() int {
	count := len(r.clients)
	if r.dj != nil && r.clients[r.dj] {
		count--
	}
	return count
}

// These are called with the room locked.

func (r *liveRoom) tell(message any, except *liveClient) {
	data, err := json.Marshal(message)
	if err != nil {
		return
	}
	var dropped []*liveClient
	for client := range r.clients {
		if client == except {
			continue
		}
		select {
		case client.send <- data:
		default:
			// It is not keeping up: it is let go, and may come back and be sent the log.
			dropped = append(dropped, client)
		}
	}
	for _, client := range dropped {
		r.remove(client)
		client.close()
	}
}

// remove takes someone out of the room and off the floor.
func (r *liveRoom) remove(client *liveClient) {
	if !r.clients[client] {
		return
	}
	delete(r.clients, client)
	if client.shown {
		r.shownCount--
		r.tell(map[string]any{"leave": client.person.ID, "listeners": r.listeners()}, nil)
	} else {
		r.tell(map[string]any{"listeners": r.listeners()}, nil)
	}
}

// react passes on a reaction, with others made about the same time.
func (r *liveRoom) react(from *liveClient, kind string) {
	if !reactions[kind] {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.clients[from] || time.Since(from.reacted) < reactEvery {
		return
	}
	from.reacted = time.Now()
	if from.shown && len(r.pending) < maxNamedReacts {
		r.pending = append(r.pending, [2]any{from.person.ID, kind})
	} else {
		if r.more == nil {
			r.more = map[string]int{}
		}
		r.more[kind]++
	}
	if !r.flushing {
		r.flushing = true
		time.AfterFunc(reactBatch, func() {
			r.mu.Lock()
			defer r.mu.Unlock()
			out := map[string]any{"reacts": r.pending}
			if r.pending == nil {
				out["reacts"] = [][2]any{}
			}
			if len(r.more) > 0 {
				out["more"] = r.more
			}
			r.pending, r.more, r.flushing = nil, nil, false
			r.tell(out, nil)
		})
	}
}

func (r *liveRoom) djNow() *float64 {
	// The DJ's time now, going by when they were last heard from.
	if !r.live || !r.hasNow {
		return nil
	}
	now := r.now + time.Since(r.nowAt).Seconds()
	return &now
}

func (r *liveRoom) endSession() {
	if !r.live {
		return
	}
	end := map[string]any{"k": "end", "t": 0.0}
	if now := r.djNow(); now != nil {
		end["t"] = *now
	}
	data, _ := json.Marshal(end)
	r.live = false
	r.tell(map[string]any{"e": json.RawMessage(data), "live": false, "listeners": r.listeners()}, nil)
	r.dropLog() // Nobody who comes in now is sent it.
}

type liveHello struct {
	Live      bool              `json:"live"`
	Session   int64             `json:"session"`
	Now       *float64          `json:"now"`
	Tracks    []json.RawMessage `json:"tracks"`
	Events    []json.RawMessage `json:"events"`
	Listeners int               `json:"listeners"`
	You       int64             `json:"you"`   // Which of the people on the floor is the one this is sent to.
	Floor     []floorPerson     `json:"floor"` // Who is shown on the floor.
}

func (r *liveRoom) hello(to *liveClient) map[string]any {
	hello := liveHello{Live: r.live, Session: r.session, Now: r.djNow(), Listeners: r.listeners(),
		Tracks: []json.RawMessage{}, Events: []json.RawMessage{}, You: to.person.ID, Floor: []floorPerson{}}
	for client := range r.clients {
		if client.shown {
			hello.Floor = append(hello.Floor, client.person)
		}
	}
	if r.live && r.tracks != nil {
		hello.Tracks = r.tracks
	}
	if r.live && r.events != nil {
		hello.Events = r.events
	}
	return map[string]any{"hello": hello}
}

var upgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 4096,
	// The default check stands: only pages of this site may connect.
}

// What the DJ's player sends.
type djMessage struct {
	Start bool            `json:"start"` // Begin a session.
	E     json.RawMessage `json:"e"`     // Something a deck did.
	Track json.RawMessage `json:"track"` // With a change of track: the track.
	Now   *float64        `json:"now"`   // The DJ's time, in seconds of the session.
	R     string          `json:"r"`     // A reaction, which anyone in the room may send.
	End   bool            `json:"end"`   // The session is over.
}

func (h *roomHandlers) live(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	found, err := h.find(r.Context(), key, nil)
	if errors.Is(err, pgx.ErrNoRows) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if err != nil {
		fail(w, err)
		return
	}

	// Only so many connections are held, in all and from one place.
	address := clientAddress(r)
	if !h.hub.enter(address) {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	defer h.hub.leave(address)

	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()
	conn.SetReadLimit(4096) // Until it is known to be the DJ: saying who it is takes no more.

	// The first message says who it is. The login is not put in the address, where it would be kept in logs.
	var first struct {
		Login string `json:"login"`
		DJ    bool   `json:"dj"`
	}
	conn.SetReadDeadline(time.Now().Add(loginWithin))
	if err := conn.ReadJSON(&first); err != nil {
		return
	}

	// Whoever has a login may be shown by name; only the room's owner can be its DJ.
	var who *user
	if first.Login != "" && len(first.Login) < 512 {
		who, _ = h.auth.whoByToken(r.Context(), first.Login)
	}
	isDJ := false
	if first.DJ {
		if who == nil || who.ID != found.owner {
			conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "not the room's DJ"), time.Now().Add(time.Second))
			return
		}
		isDJ = true
		conn.SetReadLimit(maxLiveMessage) // A listener has only reactions to send; the DJ sends tracks.
	}

	client := &liveClient{conn: conn, send: make(chan []byte, sendBuffer), dj: isDJ}
	client.person = floorPerson{DJ: isDJ, Seed: rand.Uint32()}
	if who != nil {
		// Someone with a public profile is who they are; they look the same each time they come.
		if handle, name := byOf(who); handle != nil {
			client.person.Handle, client.person.Name = handle, name
			hash := fnv.New32a()
			hash.Write([]byte(*handle))
			client.person.Seed = hash.Sum32()
		}
	}
	// The room as the hub has it now: one that was let go between asking and coming in is asked for again.
	live := h.hub.room(key, true)
	live.mu.Lock()
	for live.gone {
		live.mu.Unlock()
		live = h.hub.room(key, true)
		live.mu.Lock()
	}
	if !isDJ && len(live.clients) >= maxRoomClients {
		live.mu.Unlock()
		conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseTryAgainLater, "the room is full"), time.Now().Add(time.Second))
		return
	}
	if isDJ {
		// One DJ at a time: someone who takes the desk again from another window takes it over.
		if old := live.dj; old != nil && live.clients[old] {
			live.remove(old)
			old.close()
		}
		live.dj = client
	}
	live.nextID++
	client.person.ID = live.nextID
	// Only so many are shown on the floor; the rest are counted.
	client.shown = live.shownCount < maxFloor
	if client.shown {
		live.shownCount++
	}
	live.clients[client] = true
	hello, _ := json.Marshal(live.hello(client))
	client.send <- hello
	if client.shown {
		live.tell(map[string]any{"join": client.person, "listeners": live.listeners()}, client)
	} else {
		live.tell(map[string]any{"listeners": live.listeners()}, client)
	}
	live.mu.Unlock()

	// Writing is done in one place, so that messages go out whole and in order.
	done := make(chan struct{})
	go func() {
		defer close(done)
		ping := time.NewTicker(pingEvery)
		defer ping.Stop()
		for {
			select {
			case data, open := <-client.send:
				conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
				if !open {
					conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""))
					conn.Close()
					return
				}
				if err := conn.WriteMessage(websocket.TextMessage, data); err != nil {
					conn.Close()
					return
				}
			case <-ping.C:
				conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
				if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
					conn.Close()
					return
				}
			}
		}
	}()

	conn.SetReadDeadline(time.Now().Add(2*pingEvery + 10*time.Second))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(2*pingEvery + 10*time.Second))
	})

	for {
		_, data, err := conn.ReadMessage()
		if err != nil {
			break
		}
		conn.SetReadDeadline(time.Now().Add(2*pingEvery + 10*time.Second))
		var message djMessage
		if err := json.Unmarshal(data, &message); err != nil {
			break
		}
		if message.R != "" {
			live.react(client, message.R)
		}
		if !isDJ {
			continue // A listener has nothing else to say.
		}
		if !live.take(client, message) {
			break
		}
	}

	live.mu.Lock()
	live.remove(client)
	if live.dj == client {
		live.dj = nil
		live.endSession() // The DJ has gone: the session is over.
	}
	live.mu.Unlock()
	client.close()
	<-done
	h.hub.forget(key, live)
}

// take does what the DJ's player says. It answers false if what it says is not as it should be.
func (r *liveRoom) take(from *liveClient, message djMessage) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.dj != from {
		return false // The desk was taken over from another window.
	}

	if message.Start {
		r.endSession()
		r.live = true
		r.session = time.Now().UnixMilli()
		r.dropLog()
		r.hasNow = false
		r.tell(map[string]any{"live": true, "session": r.session, "listeners": r.listeners()}, nil)
	}
	if !r.live {
		return true
	}

	if message.Now != nil {
		if *message.Now < 0 || *message.Now > 7*24*3600 {
			return false
		}
		r.now, r.nowAt, r.hasNow = *message.Now, time.Now(), true
	}

	if message.E != nil {
		// Only its shape is looked at: what happened, on which deck and when.
		var event struct {
			K string   `json:"k"`
			D string   `json:"d"`
			T *float64 `json:"t"`
			N *int     `json:"n"`
		}
		// And its size: one message, the session's whole log, and the logs of every room together. All of
		// it is kept in memory and sent to whoever comes in.
		size := int64(len(message.E))
		if event.K == "track" {
			size += int64(len(message.Track))
		}
		if len(message.E) > maxLiveEvent || len(message.Track) > maxLiveTrack {
			return false
		}
		if err := json.Unmarshal(message.E, &event); err != nil || event.K == "" || len(event.K) > 16 || event.T == nil ||
			len(r.events) >= maxLiveEvents || r.logged+size > maxLiveBytes || r.hub.bytes.Load()+size > maxLiveBytesAll {
			return false
		}
		// Everything is on one deck or the other, but a change of visual, which belongs to neither.
		if onDeck := event.D == "a" || event.D == "b"; onDeck == (event.K == "visual") {
			return false
		}

		out := map[string]any{"e": message.E}
		if event.K == "track" {
			if event.N == nil || *event.N != len(r.tracks) || message.Track == nil || len(r.tracks) >= maxLiveTracks ||
				!trackIsOwn(message.Track) { // Listeners' players load it: only this site's (see own.go).
				return false
			}
			r.tracks = append(r.tracks, message.Track)
			out["track"] = message.Track
		}
		r.events = append(r.events, message.E)
		r.logged += size
		r.hub.bytes.Add(size)
		if now := r.djNow(); now != nil {
			out["now"] = *now
		}
		r.tell(out, from)
	} else if message.Now != nil {
		r.tell(map[string]any{"now": *message.Now, "listeners": r.listeners()}, from)
	}

	if message.End {
		r.endSession()
	}
	return true
}
