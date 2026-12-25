// Listening rooms: where a DJ mixes for whoever is listening.
//
// No sound is sent. The DJ's player sends what its decks do, as they do it; the server passes that on; and
// each listener's player does the same a few seconds later, from the tracks' own synths (see recording.js,
// which is also how a mix is kept: a room's mix is one that is still being made). A listener who comes in
// part of the way through is sent what there has been, and is picked up from where the decks have got to.
//
// The listener does not see the DJ's decks or dials: only what is heard.
import axios from "axios";
import {decks} from "./engine";
import desk from "./desk";
import {recorder, Replay, clock, LIVE_DELAY} from "./recording";

const headers = (token) => (token ? {'Authorization': `Bearer ${token}`} : {});
const mine = (key) => `/api/me/rooms/${encodeURIComponent(key)}`;

export const publicRooms = async (token) => (await axios.get("/api/rooms", {headers: headers(token)})).data;
export const myRooms = async (token) => (await axios.get("/api/me/rooms", {headers: headers(token)})).data;
export const starredRooms = async (token) => (await axios.get("/api/me/starred/rooms", {headers: headers(token)})).data;
export const getRoom = async (key, token) => (await axios.get(`/api/rooms/${encodeURIComponent(key)}`, {headers: headers(token)})).data;
export const makeRoom = async (token, name, isPublic, about) => (await axios.post("/api/me/rooms", {name, about: about || "", public: isPublic}, {headers: headers(token)})).data;
export const changeRoom = async (token, key, changes) => (await axios.put(mine(key), changes, {headers: headers(token)})).data;
export const setRoomCover = async (token, key, cover) => (await axios.put(`${mine(key)}/cover`, {cover}, {headers: headers(token)})).data;
export const removeRoom = async (token, key) => { await axios.delete(mine(key), {headers: headers(token)}); };

function connect(key, first) {
    // Who it is goes in the first message, not in the address, where it would be kept in logs.
    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${scheme}://${window.location.host}/api/rooms/${encodeURIComponent(key)}/live`);
    socket.addEventListener("open", () => socket.send(JSON.stringify(first)));
    return socket;
}

// What someone in a room may say: one of these, shown for a few seconds in a bubble over their figure.
// There is no chat. The server knows them by their keys.
export const REACTIONS = [
    {key: "tune", words: "Tune!"},
    {key: "heavy", words: "Heavy"},
    {key: "deeper", words: "Deeper"},
    {key: "rewind", words: "Rewind"},
    {key: "mix", words: "Nice mix"},
    {key: "what", words: "What is this?"},
];
export const BUBBLE_MS = 3500;

// Who is in the room, as figures on its floor (see components/Floor.js): `people` by id, `me`, what has
// just been said (`said`: [{id, key, at}]) and how much was said by people who are not shown (`more`).
const newFloor = () => ({people: new Map(), me: null, said: [], more: []});

function takeFloor(floor, data) {
    const at = performance.now();
    if (data.hello) {
        floor.people = new Map((data.hello.floor || []).map((person) => [person.id, person]));
        floor.me = data.hello.you;
    }
    if (data.join) floor.people.set(data.join.id, data.join);
    if (data.leave != null) floor.people.delete(data.leave);
    if (data.reacts) {
        data.reacts.forEach(([id, key]) => floor.said.push({id, key, at}));
        floor.said = floor.said.filter((said) => at - said.at < BUBBLE_MS).slice(-80);
    }
    if (data.more) {
        Object.entries(data.more).forEach(([key, count]) => floor.more.push({key, count, at}));
        floor.more = floor.more.filter((more) => at - more.at < BUBBLE_MS).slice(-12);
    }
}

function react(connection, key) {
    if (connection.socket && connection.socket.readyState === WebSocket.OPEN) connection.socket.send(JSON.stringify({r: key}));
}

// What is going on in this window: mixing for a room, or listening to one. Both carry on from page to page.
const listeners = new Set();
export const current = {broadcast: null, listening: null};
export const onRooms = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
const tell = () => listeners.forEach((listener) => listener());

// ---------- mixing for a room ----------

export class Broadcast {

    constructor(key, token) {
        this.key = key;
        this.token = token;
        this.state = "connecting"; // "connecting", "live", "ended" or "failed".
        this.listeners = 0;
        this.mix = null; // The session as a mix, once it has ended.
        this.floor = newFloor();
    }

    react(key) {
        react(this, key);
    }

    start() {
        if (current.broadcast) current.broadcast.stop();
        current.broadcast = this;
        this.socket = connect(this.key, {login: this.token, dj: true});

        this.socket.addEventListener("message", (message) => {
            const data = JSON.parse(message.data);
            if (data.listeners != null) this.listeners = data.listeners;
            takeFloor(this.floor, data);
            if (data.hello && this.state === "connecting") {
                this.listeners = data.hello.listeners;
                this.begin();
            }
            tell();
        });

        this.socket.addEventListener("close", () => {
            // The connection has gone, or the desk was taken in another window: the session is over.
            const was = this.state;
            if (was === "live") this.finish();
            if (was === "connecting") this.state = "failed";
            if (current.broadcast === this && this.state !== "live") current.broadcast = null;
            tell();
        });

        tell();
    }

    send(message) {
        if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
    }

    begin() {
        // From here on, what the decks do is written down and sent as it happens. Whatever is playing
        // already is in it from where it has got to.
        this.state = "live";
        if (recorder.active) recorder.stop();
        this.send({start: true});
        recorder.sink = (event, track) => {
            if (event.k === "end") {
                // The recording was ended, here or from the mixer: so is the session.
                this.send({end: true, now: event.t});
                this.ended();
                return;
            }
            const now = recorder.now();
            this.send({e: event, ...(track ? {track} : {}), ...(now != null ? {now} : {})});
        };
        recorder.start();
        this.timer = setInterval(() => {
            const now = recorder.now();
            if (now != null) this.send({now});
        }, 1000);
    }

    ended() {
        clearInterval(this.timer);
        this.state = "ended";
        if (current.broadcast === this) current.broadcast = null;
        setTimeout(() => this.socket.close(), 200); // Once the end has been sent.
        tell();
    }

    finish() {
        // End the session. Answers it as a mix (which is also kept in the browser), or null.
        if (this.state !== "live") return null;
        this.mix = recorder.stop(); // Which tells the room that it is over (see begin).
        if (this.state === "live") this.ended();
        return this.mix;
    }

    stop() {
        return this.finish();
    }
}

// ---------- listening to a room ----------

export class Listening {

    constructor(key, token) {
        this.key = key;
        this.token = token; // With a login and a public profile, the listener's figure has their name.
        this.state = "connecting"; // "connecting", "waiting" (for the DJ), "live", "ended", "left" or "lost".
        this.listeners = 0;
        this.replay = null;
        this.floor = newFloor();
    }

    react(key) {
        react(this, key);
    }

    async start(audioContext) {
        // Answers once it is following the room, or waiting for its DJ.
        if (current.listening && current.listening !== this) current.listening.leave();
        if (current.broadcast) current.broadcast.stop();
        current.listening = this;
        this.audioContext = audioContext;
        await decks.a.boot(audioContext); // Which also gives the clock that times are counted by.
        if (audioContext.state === "suspended") await audioContext.resume();

        await new Promise((resolve, reject) => {
            this.socket = connect(this.key, {login: this.token || "", dj: false});
            let waiting = Promise.resolve();

            this.socket.addEventListener("message", (message) => {
                // One at a time, in order: making a session ready takes a moment.
                waiting = waiting.then(() => this.take(JSON.parse(message.data))).then(resolve).catch((error) => {
                    // What cannot be followed ends the listening: better silence than something half right.
                    console.error("A message of the room could not be followed:", error);
                    this.socket.close();
                    reject(error);
                });
            });

            this.socket.addEventListener("close", () => {
                if (this.state === "connecting") reject(new Error("Unable to reach the room"));
                if (this.state === "live" || this.state === "waiting" || this.state === "connecting") {
                    // The connection has gone. What is playing stops, since nothing more will say when to.
                    this.state = "lost";
                    this.endNow();
                }
                if (current.listening === this) current.listening = null;
                tell();
            });
        });
    }

    async take(data) {
        if (this.state === "left") return;
        if (data.listeners != null) this.listeners = data.listeners;
        takeFloor(this.floor, data);

        if (data.hello) {
            this.listeners = data.hello.listeners;
            if (data.hello.live) await this.follow(data.hello.session, data.hello.tracks || [], data.hello.events || [], data.hello.now);
            else this.state = "waiting";
        } else if (data.live === true) {
            await this.follow(data.session, [], [], null);
        }

        if (this.replay && !this.replay.left) {
            if (data.now != null && this.replay.origin == null) this.replay.origin = this.originFor(data.now);
            if (data.e && !data.hello) this.replay.add(data.e, data.track);
        }

        if (data.live === false && this.state === "live") {
            // The session is over. What is left of it plays out, and the room is listened to no further.
            this.state = "ended";
            this.socket.close();
            if (current.listening === this) current.listening = null;
        }
        tell();
    }

    originFor(now) {
        // The time here that the session's times are counted from, given the DJ's time now: behind the DJ,
        // so that what they do reaches here before it is due.
        return clock() - now + LIVE_DELAY;
    }

    async follow(session, tracks, events, now) {
        const replay = new Replay({id: `room-${this.key}-${session}`, tracks, events}, true);
        this.replay = replay;
        this.state = "live";
        replay.onEnd = () => {
            if (this.replay !== replay) return;
            // The session is over, or the listener did something at the desk, which takes it over.
            if (this.state === "live") this.leave(true);
        };
        await replay.start(this.audioContext, now != null ? this.originFor(now) : null);
    }

    firstTrack() {
        return this.replay ? this.replay.firstTrack() : null;
    }

    endNow() {
        if (this.replay && !this.replay.left && this.replay.origin != null) {
            this.replay.add({k: "end", t: clock() - this.replay.origin});
        }
    }

    leave(quietly) {
        // Stop listening. What is playing stops, unless the listener has taken the desk over.
        if (this.state === "left") return;
        const was = this.state;
        this.state = was === "ended" ? "ended" : "left";
        if (!quietly && desk.following === this.replay) desk.pause();
        if (this.socket) this.socket.close();
        if (current.listening === this) current.listening = null;
        tell();
    }
}

// For looking at these from the browser's console.
window.playnodeRooms = current;
window.playnodeRecorder = recorder;
