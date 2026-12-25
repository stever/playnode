// A mix, written down and played back.
//
// A mix is not kept as sound. It is kept as what each deck did and when: which track was put on it and how
// that track was set, when it started and from where, each change of section, tempo, level and low cut, each
// punch pad, and when it stopped. Played back, the two decks do the same things at the same times, so the
// mix is made again from the tracks' own synths. Whoever listens could take over the desk part of the way.
//
// What is written down is what was heard, not what was pressed: an auto-mix is kept as the starts, levels
// and cuts that it made, so playing a mix back makes no decisions and always comes out the same.
//
// A track in a mix is played under a name of its own (see fetchPieceAs in engine.js), set as it was when it
// was recorded, so that it is apart from what the listener has done to that track themselves.
//
// The visuals are part of a mix: each change of visual is written down, whether it was chosen by hand, asked
// for by a track's section or came round by itself, and whoever follows the mix is shown the same ones.
//
// Not yet written down: changes made to a track's dials, sounds or sections while it plays in the mix. A
// track is kept as it was set when it was last started.
//
// For now mixes are kept in the browser. They are to be kept by the server, and sent as they are made to the
// listeners of a room, who follow them in the same way.

import {decks, setTap} from "./engine";
import desk from "./desk";
import {fetchPreset} from "./presets";

const STORE = "playnodeMixes";
const KEEP = 10; // How many mixes are kept in the browser.
const LEAD = 0.35; // Seconds ahead of its time that each thing is arranged, when following.
const TIMELINE = ["track", "start", "stop", "jump"]; // What a deck must have done before its next track can be put on it.
export const LIVE_DELAY = 4; // Seconds that a room's listeners are behind its DJ, so that everything reaches them ahead of its time.

const round = (time) => Math.round(time * 1e6) / 1e6;
export const clock = () => (decks.a.osc ? decks.a.now() : decks.b.osc ? decks.b.now() : null);

// ---------- keeping mixes ----------

export function listMixes() {
    try {
        const mixes = JSON.parse(window.localStorage[STORE] || "[]");
        return Array.isArray(mixes) ? mixes : [];
    } catch (error) {
        return [];
    }
}

function storeMixes(mixes) {
    // The newest first. If the browser has no room, the oldest are let go until there is.
    let kept = mixes.slice(0, KEEP);
    while (kept.length > 0) {
        try {
            window.localStorage[STORE] = JSON.stringify(kept);
            return;
        } catch (error) {
            kept = kept.slice(0, -1);
        }
    }
    delete window.localStorage[STORE];
}

export function removeMix(id) {
    storeMixes(listMixes().filter((mix) => mix.id !== id));
    recorder.tell();
}

// ---------- writing a mix down ----------

class Recorder {

    active = false;
    origin = null; // The time that the mix's times are counted from.
    events = [];
    tracks = [];
    onDeck = {}; // Deck to what was last written down as being on it: {url, settings}.
    levels = {};
    listeners = new Set();
    sink = null; // Given each event as it is written down, with its track if it is a change of track: a room's listeners.
    visual = null; // The visual that is showing, whether or not anything is being written down.
    visualDue = false; // The visual showing when the mix began is still to be written down.

    constructor() {
        setTap((deck, kind, data, now) => this.take(deck, kind, data, now));
    }

    on(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    tell() {
        this.listeners.forEach((listener) => listener());
    }

    start() {
        if (this.active) return;
        desk.unfollow(); // A mix that is being played back is not recorded: the desk is taken over first.
        this.active = true;
        this.origin = null;
        this.events = [];
        this.tracks = [];
        this.onDeck = {};
        this.levels = {};
        this.visualDue = true;

        // Whatever is playing already is in the mix from where it has got to.
        const now = clock();
        if (now != null) {
            this.origin = now;
            this.firstVisual();
            for (const name of ["a", "b"]) {
                const deck = decks[name];
                if (!deck.sonic || !deck.playing || !deck.piece) continue;
                let at = now;
                let from = (now - deck.t0) * deck.rate;
                if (from < 0) {
                    // Its next section has been sent ahead and has not started.
                    at = deck.t0;
                    from = 0;
                }
                this.take(name, "start", {section: deck.section, from, at, rate: deck.rate, loop: deck.loop,
                    level: deck.level, low: deck.lowCutOn}, now);
            }
        }

        this.tell();
    }

    length() {
        const now = clock();
        return this.active && this.origin != null && now != null ? now - this.origin : 0;
    }

    firstVisual() {
        // The mix opens with the visual that was showing when it began.
        if (!this.visualDue || this.visual == null) return;
        this.visualDue = false;
        this.push({t: 0, k: "visual", id: this.visual});
    }

    noteVisual(id) {
        // The visual has changed, for whatever reason. While a mix is followed its visuals are not ours.
        if (id == null || desk.following) return;
        this.visual = id;
        if (!this.active || this.origin == null || this.visualDue) return;
        const now = clock();
        if (now != null) this.push({t: round(now - this.origin), k: "visual", id});
    }

    take(name, kind, data, now) {
        if (!this.active || desk.following) return;
        if (this.origin == null) this.origin = now;
        this.firstVisual();
        const event = {t: round(now - this.origin), d: name, k: kind, ...data};
        if (event.at != null) event.at = round(event.at - this.origin);

        if (kind === "level") {
            if (this.levels[name] === data.level) return;
            this.levels[name] = data.level;
        }

        if (kind === "start") {
            this.levels[name] = data.level;
            this.noteTrack(name, event.t);
        }

        this.push(event);
    }

    noteTrack(name, t) {
        // The track on a deck, and how it is set, as it starts. Written down again only if either has changed.
        const deck = decks[name];
        const url = deck.piece.url;
        const {open, ...settings} = deck.getSettings(url);
        const json = JSON.stringify(settings);
        const last = this.onDeck[name];
        if (last && last.url === url && last.settings === json) return;
        this.onDeck[name] = {url, settings: json};

        // What the player knows the track by, without its settings, which are kept here as they are now.
        const {settings: unused, ...context} = desk.tracks[name] || {};
        const track = {url: deck.piece.files || url, context, settings};
        this.tracks.push(track);
        this.push({t, d: name, k: "track", n: this.tracks.length - 1}, track);
    }

    push(event, track) {
        this.events.push(event);
        if (this.sink) this.sink(event, track);
    }

    now() {
        // The time now, as the mix counts it, or null if nothing has happened yet.
        const now = clock();
        return this.active && this.origin != null && now != null ? round(now - this.origin) : null;
    }

    stop() {
        // Answers the mix, which is also kept, or null if nothing was played.
        if (!this.active) return null;
        this.active = false;
        const length = this.origin != null ? round(clock() - this.origin) : 0;
        let mix = null;

        if (this.sink) this.sink({t: length, k: "end"});
        this.sink = null;

        if (this.events.some((event) => event.k === "start")) {
            this.events.push({t: length, k: "end"});
            mix = {
                version: 1,
                id: Date.now().toString(36),
                made: new Date().toISOString(),
                length,
                tracks: this.tracks,
                events: this.events,
            };
            storeMixes([mix, ...listMixes()]);
        }

        this.events = [];
        this.tracks = [];
        this.tell();
        return mix;
    }
}

export const recorder = new Recorder();

// ---------- playing a mix back ----------

// The same is done for a mix that was kept and for one that is being made now in a room. A room's mix
// arrives a piece at a time (`add`), and a listener who comes in part of the way through is given what there
// has been so far: what is already past is not played, but each deck is picked up from where it has got to.

export class Replay {

    constructor(mix, live = false) {
        this.mix = mix;
        this.live = live;
        this.tracks = mix.tracks.slice();
        this.queues = {a: [], b: []}; // What each deck is to do, in order, and how far through it each has got.
        this.done = {a: 0, b: 0};
        this.visuals = []; // The changes of visual, and how far through them it has got.
        this.visualsDone = 0;
        this.visualsFetched = 0;
        this.hasVisuals = false; // Whether the mix says what is shown: then nothing else chooses the visuals.
        this.end = null;
        this.origin = null; // The time, now, that the mix's times are counted from.
        this.ready = new Set(); // The changes of track whose track is loaded.
        this.loading = {a: false, b: false};
        this.endsAt = null;
        this.left = false;
        this.onEnd = null;
        mix.events.forEach((event) => this.add(event));
    }

    add(event, track) {
        if (track && event.k === "track") this.tracks[event.n] = track;
        if (event.k === "end") this.end = event;
        else if (event.k === "visual") {
            this.visuals.push(event);
            this.hasVisuals = true;
        } else if (this.queues[event.d]) this.queues[event.d].push(event);
    }

    skipPast(now) {
        // For a listener who comes in part of the way through: of what is already past, only what follows
        // the last track put on each deck matters. A track's start says how loud its deck was and whether
        // its low end was cut.
        for (const name of ["a", "b"]) {
            const queue = this.queues[name];
            let last = -1;
            queue.forEach((event, i) => {
                if (event.k === "track" && this.origin + event.t <= now) last = i;
            });
            if (last > 0) this.queues[name] = queue.slice(last);
        }

        // And the visual that is showing now.
        let showing = -1;
        this.visuals.forEach((event, i) => {
            if (this.origin + event.t <= now) showing = i;
        });
        if (showing > 0) this.visuals = this.visuals.slice(showing);
    }

    firstTrack() {
        // The track that is heard first.
        const which = ["a", "b"].filter((name) => this.queues[name].some((event) => event.k === "start"));
        const start = (name) => this.queues[name].find((event) => event.k === "start").t;
        which.sort((one, other) => start(one) - start(other));
        return which.length ? desk.tracks[which[0]] : null;
    }

    nextChange(name) {
        // The change of track that a deck comes to next, if nothing else stands before it.
        const queue = this.queues[name];
        for (let i = this.done[name]; i < queue.length; i++) {
            if (TIMELINE.includes(queue[i].k)) return queue[i].k === "track" ? queue[i] : null;
        }
        return null;
    }

    async start(audioContext, origin) {
        // `origin`, for a room: the time now that the mix's times are counted from. A mix that was kept
        // starts when its first tracks are ready.
        this.audioContext = audioContext;
        desk.unfollow();
        if (desk.plan) desk.dropPlan();
        await Promise.all([decks.a.stop(), decks.b.stop()]);
        ["a", "b"].forEach((name) => { decks[name].releasePads(); decks[name].haltAt = null; decks[name].silentFrom = null; });
        desk.cued = {a: false, b: false};
        desk.tracks = {a: null, b: null};
        desk.settle = null;
        desk.cut = null;
        desk.following = this;
        desk.setFade(0);
        desk.audioContext = audioContext;
        desk.startTicker();

        if (origin != null) {
            this.origin = origin;
            this.skipPast(clock());
        }

        // The tracks that it opens with are made ready before anything is counted.
        for (const name of ["a", "b"]) {
            const change = this.nextChange(name);
            if (change) await this.load(name, change).catch((error) => console.error("Unable to load a track of the mix:", error));
        }

        if (this.left) return;
        // A room's times are counted from when its DJ is first heard from (see rooms.js).
        if (this.origin == null && !this.live) this.origin = clock() + 0.5;
        desk.emit("change");
    }

    async load(name, change) {
        const track = this.tracks[change.n];
        const deck = decks[name];
        if (!track) throw new Error("The mix has no such track");
        const as = `mix:${this.mix.id}:${change.n}:${track.url}`;
        this.loading[name] = true;

        try {
            await deck.fetchPieceAs(as, track.url);
            deck.applySettings(as, track.settings || {});
            if (this.left) return;
            await deck.load(as, this.audioContext);
            if (this.left) return;
            desk.tracks[name] = {...track.context, piece: as};
            this.ready.add(change);
            desk.emit("change");
        } finally {
            this.loading[name] = false;
        }
    }

    leave() {
        // Followed no further. The decks are left as they are.
        this.left = true;
        if (this.onEnd) this.onEnd();
    }

    step() {
        if (this.left || this.origin == null) return;
        const now = clock();

        for (const name of ["a", "b"]) {
            const deck = decks[name];
            const queue = this.queues[name];

            // Make ready the deck's next track, as soon as the deck is free for it.
            const change = this.nextChange(name);
            if (change && !this.ready.has(change) && !this.loading[name] && !deck.playing && deck.haltAt == null
                && !(deck.silentFrom != null && now < deck.silentFrom + 0.05)) {
                this.load(name, change).catch((error) => {
                    console.error("Unable to load a track of the mix:", error);
                    if (!this.live) this.finish();
                    else this.ready.add(change); // In a room, what the deck does with it is passed over.
                });
            }

            // Several things that are due together are arranged as one.
            deck.hold(true);
            while (this.done[name] < queue.length) {
                const event = queue[this.done[name]];
                // A change of tempo while playing, or of looping, is made at its time; everything else is arranged ahead.
                const lead = (event.k === "rate" && !event.idle) || event.k === "loop" ? 0 : LEAD;
                if (now < this.origin + event.t - lead) break;

                if (event.k === "track") {
                    if (!this.ready.has(event)) break;
                    // A mix that was kept waits for a track that is not ready, and is that much later from
                    // here on. A room does not wait: the track is picked up from where it has got to.
                    const late = now - (this.origin + event.t - LEAD);
                    if (!this.live && late > 0.05) this.origin += late;
                } else {
                    this.arrange(event);
                }

                this.done[name]++;
            }
            deck.hold(false);
        }

        // The visuals: each is fetched a few seconds before it is due, and shown at its time.
        while (this.visualsFetched < this.visuals.length && now >= this.origin + this.visuals[this.visualsFetched].t - 5) {
            fetchPreset(this.visuals[this.visualsFetched++].id).catch(() => {});
        }
        while (this.visualsDone < this.visuals.length && now >= this.origin + this.visuals[this.visualsDone].t) {
            desk.visual = this.visuals[this.visualsDone++].id;
            desk.emit("visual");
        }

        if (this.end && this.endsAt == null && now >= this.origin + this.end.t - LEAD) {
            this.endsAt = this.origin + this.end.t;
            decks.a.followStop(this.endsAt);
            decks.b.followStop(this.endsAt);
        }

        if (this.endsAt != null && now >= this.endsAt + 0.1) this.finish();
    }

    arrange(event) {
        const deck = decks[event.d];
        const time = (t) => this.origin + t;
        if (!deck.piece && event.k !== "level" && event.k !== "low" && event.k !== "lowclear") return;

        switch (event.k) {
            case "start":
                deck.followLevel(event.level, time(event.t));
                deck.followLow(!!event.low, time(event.t));
                deck.followStart({...event, at: time(event.at)});
                desk.cued[event.d] = false;
                this.showFade();
                break;
            case "stop":
                deck.followStop(time(event.t));
                desk.cued[event.d] = true;
                break;
            case "jump":
                deck.followJump(event.section, event.from, time(event.at));
                break;
            case "rate":
                deck.followRate(event.rate, time(event.at));
                break;
            case "loop":
                deck.loop = !!event.loop;
                break;
            case "level":
                deck.followLevel(event.level, time(event.t));
                this.showFade();
                break;
            case "low":
                deck.followLow(event.on, time(event.at != null ? event.at : event.t));
                break;
            case "lowclear":
                deck.followLowClear(time(event.t));
                break;
            case "punch":
                deck.followPunch(event.set, time(event.at != null ? event.at : event.t));
                break;
            default:
        }

        desk.emit("change");
    }

    showFade() {
        // Where the crossfader would be for the two levels.
        desk.fade = Math.atan2(decks.b.level, decks.a.level) / (Math.PI / 2);
    }

    finish() {
        if (this.left) return;
        this.left = true;
        if (desk.following === this) desk.following = null;
        ["a", "b"].forEach((name) => {
            const deck = decks[name];
            if (!deck.sonic) return;
            if (deck.piece && deck.hasPads(deck.piece)) deck.applyPads();
            deck.followLowClear(clock());
            deck.setLowCut(false);
        });
        desk.setLive(desk.live, true);
        desk.emit("followed");
        desk.emit("change");
        if (this.onEnd) this.onEnd();
    }
}
