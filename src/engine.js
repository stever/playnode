// The synth engine that plays a track in the page. A track is not a recording: it is the compiled synths
// of the music-from-code project and every note of every section (pieces/<slug>/ in the site folder), played through
// SuperSonic, which is SuperCollider's scsynth compiled to WebAssembly.
//
// This module does the timing. It sends each note to the engine a little ahead of when it is due, stamped
// with the time it should sound. Left alone it plays the sections in order, as the track was arranged.
// A section can be chosen (the change lands on the next bar) and looped, and the dials change the sound
// of notes that are sounding and of those to come.

import {buildSection} from "./sections";
import {libraryOf, numberOf, renameSynth, MOST_SOUNDS} from "./sounds";

const SUPERSONIC_URL = "/static/dist/supersonic/";
const SUPERSONIC_CORE_URL = "/static/dist/supersonic-core/";
const LOOKAHEAD = 0.2; // Seconds of notes kept ahead in the engine.
const TICK_MS = 25;
// The engine is given this many outputs. The first pair is the mix, which is heard. Each of a track's
// parts has a pair to itself after that, as in a render of the track, and those are only looked at:
// they feed the scopes. A browser allows 32 outputs, which is room for 14 parts; any beyond that play
// in the mix but have no scope.
const OUTPUT_CHANNELS = 32;
const UNUSED_BUS = 900; // Where an output that does not fit is sent instead.

// Each sound of a track plays into a part of the mixer. A small synth of the player's own stands between
// them (static/synthdefs/playnodeChannel.scd), which gives the sound its volume and pan.
const PLAYER_DEFS_URL = "/static/synthdefs/";
const PLAYER_DEFS = ["playnodeChannel", "playnodeEcho", "playnodeVerb", "playnodePunch"];

// The punch pads: effects on the whole mix for as long as a pad is held (static/synthdefs/playnodePunch.scd).
// Pads in the same group share one effect, and the one pressed last has it. `beats` is a length in beats:
// of the gate's on and off together, of the stretch that is repeated, or of the time the stop takes.
export const PADS = [
    {name: "gate8", label: "Gate", detail: "1/8", key: "1", group: "gate", beats: 0.5, help: "Chops the mix into eighth notes"},
    {name: "gate16", label: "Gate", detail: "1/16", key: "2", group: "gate", beats: 0.25, help: "Chops the mix into sixteenth notes"},
    {name: "rep4", label: "Repeat", detail: "1/4", key: "3", group: "rep", beats: 1, help: "Repeats the last beat"},
    {name: "rep8", label: "Repeat", detail: "1/8", key: "4", group: "rep", beats: 0.5, help: "Repeats the last eighth note"},
    {name: "rep16", label: "Repeat", detail: "1/16", key: "5", group: "rep", beats: 0.25, help: "Repeats the last sixteenth note"},
    {name: "stop", label: "Stop", detail: "tape", key: "6", group: "stop", beats: 2, help: "Slows the mix to a halt, like a tape stopped by hand. Let go and the track is where it has got to."},
    {name: "lp", label: "Filter", detail: "low", key: "7", group: "lp", help: "Sweeps a filter down, leaving the low end"},
    {name: "hp", label: "Filter", detail: "high", key: "8", group: "hp", help: "Sweeps a filter up, leaving the top"},
];
const PUNCH_NODE = 695;
const PUNCH_BUFFER = 1020; // The buffer the mix is recorded into, for the repeat and the stop: above those a track uses.
const PUNCH_SECONDS = 4;

// The delay and reverb behind the page's dials are the player's own (static/synthdefs/playnodeEffects.scd),
// after the channels and before the track's mixer, into whose mix they play.
const ECHO_NODE = 690;
const VERB_NODE = 691;
const ECHO_BUS = 290;
const VERB_BUS = 292;
const ECHO_LOOP_BUS = 294; // The delay's repeats go round through this pair of buses.
// How the delay and the reverb are set unless the page changes them. The delay's time is in beats,
// so that it keeps time with the tempo: 0.75 is a dotted eighth note.
export const EFFECT_DEFAULTS = {
    echo: {beats: 0.75, fb: 0.45, tone: 3200, lowcut: 45},
    verb: {room: 0.78, damp: 0.45, lowcut: 80},
};
const CHANNEL_GROUP = 10; // After the notes, before the mixer.
const CHANNEL_NODE = 700; // The first channel's node ID.
const CHANNEL_BUS = 300; // The first channel's pair of buses.

// A sound added to a track from another (see sounds.js) has a channel as the track's own sounds have, and a
// part of the mixer to itself, which is another of the track's own strips. Its channel is counted from
// SOUND_SLOT, past the track's own, and its strip's node and pair of buses from these, by its number.
const SOUND_SLOT = 50;
const SOUND_STRIP_NODE = 850;
const SOUND_STRIP_BUS = 500;

// The tempo can be turned between these, as a part of the tempo the track was written at.
export const SLOWEST = 0.5;
export const FASTEST = 1.5;
// A deck's low cut on the mixing desk: where it sits to take out a kick and a bass, and when it is off.
const LOW_CUT_HZ = 260;
const LOW_CUT_OFF_HZ = 10;
const SCOPE_SIZE = 2048; // Samples a scope looks back over: 43 ms.

let superSonicPromise = null;

// Every engine on the page plays into this one node, which goes to the speakers and feeds the visuals.
// There is more than one engine when tracks are mixed: each deck has its own (see components/Mix.js).
let master = null;
// After it, a limiter: two decks together, or one that is boosted, can go over full scale, which the
// speakers would clip. It starts just above where a track's own limiter stops (0.95, -0.45 dB), so that one
// deck at its plain level passes untouched.
let limiter = null;
const LIMIT_DB = -0.3;
const LIMIT_RATIO = 20;

function masterFor(audioContext) {
    if (!master || master.context !== audioContext) {
        master = audioContext.createGain();
        limiter = audioContext.createDynamicsCompressor();
        limiter.threshold.value = LIMIT_DB;
        limiter.knee.value = 0;
        limiter.ratio.value = LIMIT_RATIO;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.12;
        // The browser's compressor makes up for what it expects to take off, by a fixed amount worked out
        // from its settings: that is taken off again, so that what is under the limit comes out as it went in.
        const atFull = LIMIT_DB + (0 - LIMIT_DB) / LIMIT_RATIO;
        const makeUp = audioContext.createGain();
        makeUp.gain.value = Math.pow(10, atFull * 0.6 / 20);
        master.connect(limiter);
        limiter.connect(makeUp);
        makeUp.connect(audioContext.destination);
    }

    return master;
}

// Whether an address is where this site keeps the files of a piece, of a remix's piece or of an uploaded
// sound: the only places a track or a synth is loaded from. The server checks the same when a remix, a mix
// or a room's track is saved or passed on (server/own.go).
export function ownFiles(url) {
    return typeof url === "string" && /^\/(pieces|remixes|sounds)\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\/$/.test(url);
}

export function limiterReduction() {
    // How much the limiter is taking off at this moment, in decibels (0 or more).
    return limiter ? Math.max(0, -limiter.reduction) : 0;
}

function loadSuperSonic() {
    // SuperSonic is a native module with its own workers and WebAssembly, so it is loaded by the browser
    // from its own files and not bundled with the site's code.
    if (!superSonicPromise) {
        superSonicPromise = new Promise((resolve, reject) => {
            window.addEventListener("supersonic-loaded", () => resolve(window.__SuperSonic), {once: true});
            const script = document.createElement("script");
            script.type = "module";
            // The page's policy runs only scripts that carry the number its own were sent with.
            const own = document.querySelector("script[nonce]");
            if (own && own.nonce) script.nonce = own.nonce;
            script.textContent = `import {SuperSonic} from "${SUPERSONIC_URL}supersonic.js";` +
                `window.__SuperSonic = SuperSonic; window.dispatchEvent(new Event("supersonic-loaded"));`;
            script.onerror = reject;
            document.head.appendChild(script);
        });
    }

    return superSonicPromise;
}

function readMessage(message) {
    // A message as exported: the command may be a number, and array brackets are {ch: "["}.
    let [command, ...rest] = message;
    if (command === 9) command = "/s_new";
    if (command === 15) command = "/n_set";
    if (typeof command !== "string") return null;
    if (command[0] !== "/") command = "/" + command;

    if (command === "/n_set") {
        const [id, ...args] = rest;
        return {type: "set", id, args};
    }

    // A control bus set (a curve stepped through a section, as the studio's automation does): sent as it is.
    if (command === "/c_set" || command === "/c_setn") return {type: "bus", command, args: rest};

    if (command !== "/s_new") return null; // The groups are made when the track is set up.

    const [def, id, action, target, ...flat] = rest;
    const stack = [[]];
    for (const value of flat) {
        if (value && value.ch === "[") {
            stack.push([]);
        } else if (value && value.ch === "]") {
            const list = stack.pop();
            stack[stack.length - 1].push(list);
        } else {
            stack[stack.length - 1].push(value);
        }
    }

    const args = {}; // Control name to value, in order.
    for (let i = 0; i < stack[0].length; i += 2) {
        args[stack[0][i]] = stack[0][i + 1];
    }

    return {type: "new", def, id, action, target, args};
}


function synthDefaults(buffer) {
    // Read from a compiled synth the value of each of its controls when nothing sets it: {control: value}.
    // A dial that is put back needs it for a synth that is sounding and was not given a value by the track.
    try {
        const view = new DataView(buffer);
        let at = 4;
        const version = view.getInt32(at); at += 4;
        const count = () => {
            const value = version >= 2 ? view.getInt32(at) : view.getInt16(at);
            at += version >= 2 ? 4 : 2;
            return value;
        };
        const word = () => {
            const length = view.getUint8(at); at += 1;
            let text = "";
            for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(at + i));
            at += length;
            return text;
        };

        at += 2; // How many synths the file holds: one.
        word(); // Its name.
        const constants = count();
        at += constants * 4;
        const values = [];
        for (let n = count(); n > 0; n--) { values.push(view.getFloat32(at)); at += 4; }
        const result = {};
        for (let n = count(); n > 0; n--) {
            const name = word();
            result[name] = values[count()];
        }
        return result;
    } catch (error) {
        return {};
    }
}

async function readPresets(piece, files) {
    // Where each of a track's dials stands as the track was made: {synth: {control: value}}. It is the value
    // the track's notes give the control, where they give one (the one most of them give), or else the
    // synth's own, read from its compiled file. A dial shows it, and is turned from it.
    const presets = {};
    await Promise.all(piece.own.controls.map(async ([def, , sliders]) => {
        if (!sliders || sliders.length === 0) return;
        let own = {};
        try {
            const response = await fetch(`${files}synthdefs/${def}.scsyndef`);
            if (response.ok) own = synthDefaults(await response.arrayBuffer());
        } catch (error) {
            // The dials of this sound show no value until they are turned.
        }

        const given = {}; // Control to how many notes give it each value.
        for (const section of piece.sections) {
            for (const event of section.events.concat(section.lateEvents)) {
                for (const message of event.messages) {
                    if (message.type !== "new" || message.def !== def) continue;
                    for (const [control] of sliders) {
                        const value = message.args[control];
                        if (typeof value !== "number") continue;
                        const counts = given[control] = given[control] || new Map();
                        counts.set(value, (counts.get(value) || 0) + 1);
                    }
                }
            }
        }

        const values = presets[def] = {};
        for (const [control] of sliders) {
            if (given[control]) values[control] = [...given[control]].sort((a, b) => b[1] - a[1])[0][0];
            else if (typeof own[control] === "number" && isFinite(own[control])) values[control] = own[control];
        }
    }));
    piece.presets = presets;
}

function readPiece(url, bundle) {
    const barLength = 240 / bundle.bpm;
    let offset = 0;

    const sections = bundle.sections.map((section) => {
        const length = section.bars * barLength;
        const events = section.events.map(([time, ...messages]) => ({
            time,
            messages: messages.map(readMessage).filter(Boolean)
        })).filter((event) => event.messages.length > 0);

        const result = {
            name: section.name,
            bars: section.bars,
            length,
            offset, // Seconds from the start of the track.
            events: events.filter((event) => event.time < length - 0.0001),
            // A held note may be let go after the section has ended.
            lateEvents: events.filter((event) => event.time >= length - 0.0001),
        };

        offset += length;
        return result;
    });

    // The mixer's strip for each part: its node and the level it was given.
    // The mixer's strip for each part, and the bus the strips play into: the mix, before its last stage.
    const strips = [];
    let mixBus = null;
    let masterNode = null; // The mixer's last stage, which the punch pads' effect goes in front of.
    let trackEcho = null; // The mixer's own echo and its time, which is a length in beats like the player's.
    for (const message of bundle.fx) {
        if (message[0] !== "/s_new") continue;
        const args = {};
        for (let i = 5; i < message.length; i += 2) args[message[i]] = message[i + 1];

        if (message[1] === "strip") {
            strips[args.id] = {node: message[2], level: args.level, bus: args.in, args};
            if (typeof args.out === "number") mixBus = args.out;
        } else if (message[1] === "master") {
            masterNode = message[2];
        } else if (message[1] === "echo" && typeof args.time === "number") {
            trackEcho = {node: message[2], time: args.time};
        }
    }

    // The track's own mixer nodes, which a section may change (the studio's automation of strips and the master).
    const mixerNodes = new Set(bundle.fx.filter((m) => m[0] === "/s_new").map((m) => m[2]));

    // A channel for each sound and the part it plays into: [synth, part's bus].
    const channels = [];
    for (const section of sections) {
        for (const event of section.events) {
            for (const message of event.messages) {
                if (message.type !== "new" || message.target !== 1 || typeof message.args.out !== "number") continue;
                if (!channels.some(([def, out]) => def === message.def && out === message.args.out)) {
                    channels.push([message.def, message.args.out, channels.length]); // The last is its place: see slotNode.
                }
            }
        }
    }

    const dials = bundle.dials || [];
    const pitch = bundle.pitch || {};
    const controls = bundle.ui || [];

    return {
        url,
        // The track as it was made. Sounds added to it from other tracks are put after these (see fitPiece).
        own: {strips, channels, stems: bundle.stems, dials, pitch, controls},
        library: {}, // The notes that came with each added sound: {id: {notes}} (see sections.js).
        strips,
        channels,
        mixBus,
        masterNode,
        trackEcho,
        mixerNodes,
        title: bundle.title,
        bpm: bundle.bpm,
        barLength,
        length: offset,
        stems: bundle.stems,
        defs: bundle.defs,
        fx: bundle.fx,
        load: bundle.load || [], // What the track's sounds read from buffers (see loadBuffers).
        dials,
        pitch, // Which controls are a sound's pitch, where it is not `freq` (see sections.js).
        controls, // [synth, title, [[control, min, max], ...]]
        sections,
    };
}

const slotNode = (slot) => CHANNEL_NODE + slot; // A channel's node, from its place.
const slotBus = (slot) => CHANNEL_BUS + slot * 2; // And the pair of buses its sound plays into.

function fitPiece(piece, sounds) {
    // Make a track's sounds, channels and mixer parts its own followed by those of the sounds added to it.
    const {own} = piece;
    piece.controls = own.controls.slice();
    piece.channels = own.channels.slice();
    piece.stems = own.stems.slice();
    piece.strips = own.strips.slice();
    piece.dials = own.dials.slice();
    piece.pitch = {...own.pitch};
    piece.library = {};
    piece.pitchFound = {};
    piece.sounds = sounds || [];

    for (const sound of piece.sounds) {
        const n = numberOf(sound.id);
        const bus = SOUND_STRIP_BUS + n * 2;
        piece.controls.push([sound.def, sound.title, sound.sliders || []]);
        piece.channels.push([sound.def, bus, SOUND_SLOT + n]);
        piece.stems.push(sound.title);
        piece.strips.push({node: SOUND_STRIP_NODE + n, level: (sound.strip || {}).level != null ? sound.strip.level : 1, bus, sound: sound.id});
        (sound.shifts || []).forEach((shift) => piece.dials.push({...shift, name: shift.control, targets: [[sound.def, shift.control]]}));
        if (sound.pitch) piece.pitch[sound.def] = sound.pitch;
        piece.library[sound.id] = libraryOf(sound, bus);
    }
}

// What is known and has been changed about each track is kept once, for every engine: a track is the same
// whichever deck it is played on.
const shared = {
    pieces: {}, rates: {}, mixValues: {}, silenced: {}, effectValues: {}, sendValues: {}, shiftValues: {},
    controlValues: {}, ui: {}, visuals: {}, arrangements: {}, made: {}, nextEntryId: 1,
    unfit: {}, // "Track URL, sound id" for each added sound whose synth could not be set up.
    fetching: {}, // Track URL to the fetching of it, while that is under way.
    sounds: {}, // Track URL to the sounds added to it from other tracks: [{id, def, ...}, ...] (see sounds.js).
    master: null, // The tempo the mixing desk's dial holds every track to, in beats a minute; null: each its own.
};

// The mixing desk's tempo dial: every track on either deck is played at this tempo, whatever its own. It is
// not part of any track's settings and is not kept. Null lets each track have its own tempo again.
export function setMasterTempo(bpm) {
    shared.master = bpm;
}

export function masterTempo() {
    return shared.master;
}

// What each deck does to what is heard can be listened to as it is done, which is how a mix is written down
// (see recording.js): the listener is given the deck's name, what was done, its details and the time.
let tap = null;

export function setTap(listener) {
    tap = listener;
}

class Engine {

    sonic = null;
    osc = null;
    piece = null; // The track that is set up in the engine.
    pieces = shared.pieces; // Tracks that have been fetched, by URL.
    playing = false;
    section = 0;
    pending = null; // {section, at}: a change of section waiting for its bar line.
    loop = false;
    rate = 1; // The tempo it plays at, as a part of the tempo the track was written at: the track's own, times `sync`.
    sync = 1; // What the mixing desk multiplies the tempo by, to keep this deck in time with the other.
    rates = shared.rates; // Track URL to the tempo it was left at.
    mixValues = shared.mixValues; // Track URL to {synth: {level, pan}} from the sounds' volume and pan dials.
    silenced = shared.silenced; // Track URL to {muted: [part...], solo: [part...]}.
    padsDown = []; // The names of the punch pads that are held, in the order they went down.
    padsAt = {}; // When the last change sent to each group of pads takes effect, if that is still to come.
    effectValues = shared.effectValues; // Track URL to {echo: {...}, verb: {...}}: what has been changed from EFFECT_DEFAULTS.
    sendValues = shared.sendValues; // Track URL to {levels: {echo, verb}, sounds: {synth: {echo, verb}}}: the delay and reverb dials.
    defaults = {}; // Synth name to {control: value}: what each control of a synth is when a note does not set it.
    shiftValues = shared.shiftValues; // Track URL to {synth: {control: amount}}: how far each sound's shift dials are turned.
    controlValues = shared.controlValues; // Track URL to {synth: {control: value}}.
    scopes = []; // An analyser for each part of the track that is set up, then one for the mix.
    sounding = {}; // Synth name to how many of its notes are sounding or due.
    ui = shared.ui; // Track URL to what is open on its page, so that it is the same on coming back.
    visuals = shared.visuals; // Track URL to {section number: [{id, name}, ...]}: the visuals chosen for its sections.
    arrangements = shared.arrangements; // Track URL to its sections in the order they play: [{id, source, off}, ...] (see getEntries).
    made = shared.made; // Track URL to {next, specs: {id: spec}, built: {id: section}}: the sections the listener has made.
    playingData = null; // The section whose notes are being sent.
    playingSource = null; // Which section that is: a number, or the name of a made one.
    playingEntry = null; // And which entry of the order.
    sentUntil = null; // The time up to which the playing section's notes have been sent to the engine.

    listeners = new Set();
    live = new Map(); // Node ID to {def, args, at, outside} for every synth that is sounding or due.
    nextId = 10000;
    t0 = 0;
    index = 0;
    ids = new Map();
    heard = {section: 0, t0: 0}; // The section that is sounding now, and when it started.
    ticker = null;
    ending = false;
    endTimer = null;
    setUpUrl = null;
    level = 1; // How loud this engine is in what is heard: where the crossfader has it.
    output = null;
    lowCut = null;
    lowCutOn = false;
    haltAt = null; // While following a recording: the time at which it stops, known ahead (see followStop).
    silentFrom = null; // And the time from which nothing of the last track played is sounding.
    skipBefore = null; // Notes due before this time are not played: it is catching up with what is already past.
    holding = false; // While true no notes are sent, so that several things can be arranged as one.

    note(kind, data) {
        if (tap && this.sonic) tap(this.name, kind, data || {}, this.now());
    }

    get outputNode() {
        // The node that carries what is heard, for the visuals.
        return master;
    }

    loudness() {
        // How loud the deck is in what is heard over the last few hundredths of a second, after its fader and
        // the crossfader: the highest it reached and its average (root mean square), each as a part of full scale.
        if (!this.meter) return null;
        const data = this.meterData;
        let peak = 0;
        let sum = 0;
        for (const analyser of this.meter) {
            analyser.getFloatTimeDomainData(data);
            for (let i = 0; i < data.length; i++) {
                const value = Math.abs(data[i]);
                if (value > peak) peak = value;
                sum += value * value;
            }
        }
        // The highest either side reached, and the average over both.
        return {peak, rms: Math.sqrt(sum / (data.length * this.meter.length))};
    }

    setLevel(level) {
        // How loud this engine is beside any other. It moves there over a few milliseconds, without a click.
        this.level = level;
        if (this.output) this.output.gain.setTargetAtTime(level, this.audioContext.currentTime, 0.01);
        this.note("level", {level});
    }

    setLowCut(on, at) {
        // Take the low end out of this engine's sound, or put it back: on the mixing desk only one deck's
        // kick and bass are heard at a time. `at` is when (default: now), as the engine's clock has it.
        this.lowCutOn = on;
        if (!this.lowCut) return;
        const when = at != null ? this.audioContext.currentTime + (at - this.now()) : this.audioContext.currentTime;
        this.lowCut.frequency.setTargetAtTime(on ? LOW_CUT_HZ : LOW_CUT_OFF_HZ, Math.max(when, 0), 0.012);
        this.note("low", at != null ? {on, at} : {on});
    }

    clearLowCut() {
        // Forget any change to the low cut that is still to come.
        if (this.lowCut) this.lowCut.frequency.cancelScheduledValues(0);
        this.note("lowclear");
    }

    letLowThrough(open) {
        // While open, the low end is heard whatever the low cut says: a deck that is cut to for a moment
        // is heard whole. Closed, the low cut is as it was set.
        if (!this.lowCut) return;
        const on = this.lowCutOn && !open;
        this.lowCut.frequency.setTargetAtTime(on ? LOW_CUT_HZ : LOW_CUT_OFF_HZ, this.audioContext.currentTime, 0.012);
        this.note("low", {on});
    }

    sectionEnd(after) {
        // When the first end of a section falls at or after a time, as the sections will play. If the track
        // ends before then, the end of the track.
        let slot = this.section;
        let end = this.t0 + this.playingData.length / this.rate;
        for (let n = 0; n < 500 && end < after; n++) {
            if (this.loop) {
                end += this.playingData.length / this.rate;
            } else {
                slot = this.nextEnabled(slot);
                if (slot < 0) break;
                end += this.sectionAt(slot).length / this.rate;
            }
        }

        return end;
    }

    phraseEnd(after, bars = 8) {
        // When the first line of a phrase falls at or after a time: every so many bars from the start of
        // the section that is playing, or the end of a section if that comes first.
        const phrase = bars * this.piece.barLength / this.rate;
        const line = this.t0 + Math.ceil((after - this.t0) / phrase - 0.000001) * phrase;
        return Math.min(line, this.sectionEnd(after));
    }

    tempo() {
        // The tempo it plays at now, in beats a minute.
        return this.piece ? this.piece.bpm * this.rate : null;
    }

    nextBar(after) {
        // When the next bar line falls after a time (default: the first that is far enough ahead to start
        // something on cleanly), counted from the start of the section whose notes are being sent.
        if (after == null) after = this.now() + LOOKAHEAD + 0.1;
        const bar = this.piece.barLength / this.rate;
        return this.t0 + Math.ceil((after - this.t0) / bar - 0.000001) * bar;
    }

    on(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    emit(type) {
        this.listeners.forEach((listener) => listener(type));
    }

    now() {
        return this.osc.ntpNow();
    }

    async fetchPiece(url) {
        // Get a track's sections, dials and controls. This makes no sound and needs no engine.
        // Asked for twice at once (by the page and by the player), it is fetched once: there is one of each
        // track, which is changed in place when sounds are added to it.
        if (!this.pieces[url] && !shared.fetching[url]) {
            shared.fetching[url] = (async () => {
                const response = await fetch(url + "bundle.json", {cache: "no-cache"});
                if (!response.ok) throw new Error(`Unable to load ${url}bundle.json`);
                const piece = readPiece(url, await response.json());
                await readPresets(piece, url);
                this.pieces[url] = piece;
                fitPiece(this.pieces[url], shared.sounds[url]);
            })().finally(() => delete shared.fetching[url]);
        }
        if (shared.fetching[url]) await shared.fetching[url];

        return this.pieces[url];
    }

    async fetchPieceAs(name, url) {
        // Get a track under a name of its own, so that what is set for it there is apart from what the
        // listener has set for the track itself. A recorded mix plays its tracks this way.
        if (!ownFiles(url)) throw new Error("A track that is not one of this site's");
        if (!this.pieces[name] && !shared.fetching[name]) {
            shared.fetching[name] = (async () => {
                const response = await fetch(url + "bundle.json", {cache: "no-cache"});
                if (!response.ok) throw new Error(`Unable to load ${url}bundle.json`);
                const piece = {...readPiece(name, await response.json()), files: url};
                await readPresets(piece, url);
                this.pieces[name] = piece;
                fitPiece(this.pieces[name], shared.sounds[name]);
            })().finally(() => delete shared.fetching[name]);
        }
        if (shared.fetching[name]) await shared.fetching[name];

        return this.pieces[name];
    }

    async boot(audioContext) {
        if (this.sonic) return;

        const SuperSonic = await loadSuperSonic();

        const sonic = new SuperSonic({
            baseURL: SUPERSONIC_URL,
            coreBaseURL: SUPERSONIC_CORE_URL,
            audioContext,
            autoConnect: false,
            scsynthOptions: {
                numOutputBusChannels: OUTPUT_CHANNELS,
                numInputBusChannels: 0,
                realTimeMemorySize: 65536
            },
        });

        sonic.on("error", (error) => console.error("Synth engine error:", error));
        sonic.on("in", (message) => this.handleReply(message));

        await sonic.init();
        sonic.send("/notify", 1);
        sonic.send("/b_alloc", PUNCH_BUFFER, PUNCH_SECONDS * audioContext.sampleRate, 2);
        await sonic.sync();

        // Only the first pair of outputs, the mix, goes to the speakers.
        this.audioContext = audioContext;
        this.splitter = audioContext.createChannelSplitter(OUTPUT_CHANNELS);
        this.mixNode = audioContext.createChannelMerger(2);
        sonic.node.connect(this.splitter);
        this.splitter.connect(this.mixNode, 0, 0);
        this.splitter.connect(this.mixNode, 1, 1);
        this.output = audioContext.createGain();
        this.output.gain.value = this.level;
        this.lowCut = audioContext.createBiquadFilter();
        this.lowCut.type = "highpass";
        this.lowCut.frequency.value = this.lowCutOn ? LOW_CUT_HZ : LOW_CUT_OFF_HZ;
        this.mixNode.connect(this.lowCut);
        this.lowCut.connect(this.output);
        // What the deck puts into what is heard, after its level is set, for the desk's meter.
        // Left and right are read apart: read as one they are averaged first, which hides a peak that is
        // on one side only or differs between the two.
        const sides = audioContext.createChannelSplitter(2);
        this.output.connect(sides);
        this.meter = [0, 1].map((side) => {
            const analyser = audioContext.createAnalyser();
            analyser.fftSize = 2048;
            sides.connect(analyser, side);
            return analyser;
        });
        this.meterData = new Float32Array(2048);
        this.output.connect(masterFor(audioContext));

        this.osc = SuperSonic.osc;
        this.sonic = sonic;

        // A timer in a worker keeps time when the page is in the background, where the page's own timers slow down.
        const source = `setInterval(() => postMessage(0), ${TICK_MS});`;
        this.ticker = new Worker(URL.createObjectURL(new Blob([source], {type: "text/javascript"})));
        this.ticker.onmessage = () => this.tick();
    }

    async setUp(piece) {
        // Load the track's synths and build its mixer, replacing those of any track before it.
        if (this.setUpUrl === piece.url) return;

        const sonic = this.sonic;
        sonic.send("/g_freeAll", 0);
        this.live.clear();
        this.sounding = {};
        this.defaults = {};

        for (const name of piece.defs) {
            const response = await fetch(`${piece.files || piece.url}synthdefs/${name}.scsyndef`, {cache: "no-cache"});
            if (!response.ok) throw new Error(`Unable to load the synth ${name}`);
            const bytes = await response.arrayBuffer();
            this.defaults[name] = synthDefaults(bytes);
            await sonic.loadSynthDef(bytes);
        }

        for (const name of PLAYER_DEFS) {
            const response = await fetch(`${PLAYER_DEFS_URL}${name}.scsyndef`, {cache: "no-cache"});
            if (!response.ok) throw new Error(`Unable to load the player's synth ${name}`);
            await sonic.loadSynthDef(await response.arrayBuffer());
        }

        await sonic.sync();
        await this.loadBuffers(piece);
        sonic.send("/g_new", 1, 0, 0);

        for (const message of piece.fx) {
            sonic.send(...message.map((value, i) =>
                (message[i - 1] === "stemOut" && value + 1 >= OUTPUT_CHANNELS ? UNUSED_BUS : value)));
        }

        // A channel for each sound, between the notes and the mixer, at the sound's volume and pan.
        sonic.send("/g_new", CHANNEL_GROUP, 3, 1);
        piece.own.channels.forEach(([def, out, slot]) => {
            const mix = this.getMix(piece.url, def);
            sonic.send("/s_new", "playnodeChannel", slotNode(slot), 1, CHANNEL_GROUP,
                "in", slotBus(slot), "out", out, "level", mix.level, "pan", mix.pan,
                "echoBus", ECHO_BUS, "verbBus", VERB_BUS);
        });

        // The delay and the reverb, after the channels that send to them.
        if (piece.mixBus != null) {
            const levels = this.getSends(piece.url);
            sonic.send("/s_new", "playnodeEcho", ECHO_NODE, 1, CHANNEL_GROUP, "in", ECHO_BUS, "out", piece.mixBus,
                "loopBus", ECHO_LOOP_BUS, "level", levels.echo);
            sonic.send("/s_new", "playnodeVerb", VERB_NODE, 1, CHANNEL_GROUP, "in", VERB_BUS, "out", piece.mixBus,
                "level", levels.verb);
        }

        // The punch pads' effect, on the mix just before the mixer's last stage.
        if (this.hasPads(piece)) {
            sonic.send("/s_new", "playnodePunch", PUNCH_NODE, 2, piece.masterNode, "bus", piece.mixBus, "buf", PUNCH_BUFFER);
        }
        this.padsDown = [];
        this.padsAt = {};

        await sonic.sync();
        this.piece = piece;
        this.fitted = new Map();
        await this.fitSounds();
        this.applySilenced();
        this.applyEffects();
        this.connectScopes(piece);
        this.rate = this.base(piece.url) * this.sync;
        this.piece = piece;
        this.setUpUrl = piece.url;
    }

    async loadBuffers(piece) {
        // What the track's sounds read from buffers, such as tables of values that a sound follows: the
        // messages the track sends before anything plays, as its export wrote them. A file of the piece is
        // plain samples (32-bit floats), named by ["/b_file", buffer, path, frames, channels, rate].
        // The buffers of the track before it are freed first.
        const sonic = this.sonic;
        for (const buffer of this.buffers || []) sonic.send("/b_free", buffer);
        const load = (piece.load || []).filter((message) => message[1] !== PUNCH_BUFFER);
        this.buffers = new Set(load.map((message) => message[1]));
        if (!load.length) return;
        await sonic.sync();

        // A little at a time, so that the engine is never sent more than it has room to take in.
        let sent = 0;
        const send = async (...message) => {
            sonic.send(...message);
            if (++sent % 50 === 0) await sonic.sync();
        };
        const files = await Promise.all(load.map(async (message) => {
            if (message[0] !== "/b_file") return null;
            const response = await fetch(`${piece.files || piece.url}${message[2]}`, {cache: "no-cache"});
            if (!response.ok) throw new Error(`Unable to load the track's file ${message[2]}`);
            return new Float32Array(await response.arrayBuffer());
        }));
        for (const [i, message] of load.entries()) {
            if (!files[i]) {
                await send(...message);
                continue;
            }
            await send("/b_alloc", message[1], message[3], message[4]);
            for (let from = 0; from < files[i].length; from += 2000) {
                const part = files[i].subarray(from, from + 2000);
                await send("/b_setn", message[1], from, part.length, ...part);
            }
        }
        await sonic.sync();
    }

    // ---------- sounds added from other tracks ----------

    fitSounds() {
        // Make the engine hold the sounds that have been added to the track that is set up, and no others:
        // each one's synth, its part of the mixer and its channel. One thing at a time, in the order asked.
        this.fitting = (this.fitting || Promise.resolve()).then(() => this.fitSoundsNow()).catch((error) => {
            console.error("Unable to set up an added sound:", error);
        });
        return this.fitting;
    }

    async fitSoundsNow() {
        const piece = this.piece;
        const sonic = this.sonic;
        if (!sonic || !piece || !this.fitted) return;
        const wanted = new Map(piece.sounds.map((sound) => [sound.id, JSON.stringify(sound)]));

        // Those that have gone, or are no longer what they were.
        for (const [id, was] of [...this.fitted]) {
            if (wanted.get(id) === was) continue;
            const n = numberOf(id);
            sonic.send("/n_free", slotNode(SOUND_SLOT + n));
            sonic.send("/n_free", SOUND_STRIP_NODE + n);
            this.fitted.delete(id);
        }

        // A strip of the track's own shows how a part of its mixer is wired, and where the new ones go:
        // after the last of them, which is after whatever the others duck under.
        const strips = piece.own.strips.filter(Boolean);
        const last = strips[strips.length - 1];

        for (const sound of piece.sounds) {
            if (this.fitted.has(sound.id) || !last) continue;
            try {
                const response = await fetch(`${sound.from}synthdefs/${sound.name}.scsyndef`);
                if (!response.ok) throw new Error(`Unable to load the synth ${sound.name} from ${sound.from}`);
                const bytes = renameSynth(await response.arrayBuffer(), sound.def);
                this.defaults[sound.def] = synthDefaults(bytes);
                await sonic.loadSynthDef(bytes);
                await sonic.sync();
                delete shared.unfit[`${piece.url} ${sound.id}`];
            } catch (error) {
                // The others are still set up. The page says that this one could not be (see soundFailed).
                console.error("Unable to set up an added sound:", error);
                shared.unfit[`${piece.url} ${sound.id}`] = true;
                continue;
            }
            if (this.piece !== piece || !piece.sounds.includes(sound)) continue; // It has changed meanwhile.

            const n = numberOf(sound.id);
            const bus = SOUND_STRIP_BUS + n * 2;
            const strip = {level: 1, lp: 0, duck: 0, echo: 0, verb: 0, ...sound.strip};
            sonic.send("/s_new", "strip", SOUND_STRIP_NODE + n, 3, last.node,
                "in", bus, "out", last.args.out, "stemOut", UNUSED_BUS, "id", 0,
                "level", strip.level, "echo", strip.echo, "verb", strip.verb, "duck", strip.duck, "lp", strip.lp,
                "echoBus", last.args.echoBus, "verbBus", last.args.verbBus, "kickBus", last.args.kickBus);

            // Its channel goes before the player's delay and reverb, which the channels send to.
            const mix = this.getMix(piece.url, sound.def);
            sonic.send("/s_new", "playnodeChannel", slotNode(SOUND_SLOT + n), 0, CHANNEL_GROUP,
                "in", slotBus(SOUND_SLOT + n), "out", bus, "level", mix.level, "pan", mix.pan,
                "echoBus", ECHO_BUS, "verbBus", VERB_BUS);
            this.fitted.set(sound.id, JSON.stringify(sound));
        }

        // Each one's part of the mixer is looked at through the outputs that come after the track's own.
        piece.strips.forEach((strip, part) => {
            if (!strip || !strip.sound || !this.fitted.has(strip.sound)) return;
            sonic.send("/n_set", strip.node, "id", part, "stemOut", 3 + part * 2 < OUTPUT_CHANNELS ? 2 + part * 2 : UNUSED_BUS);
        });

        if (this.setUpUrl === piece.url) {
            this.connectScopes(piece);
            this.applySilenced();
            this.emit("change");
        }
    }

    channelsUp() {
        // The channels of the track that is set up whose nodes are there: its own, and those of the added
        // sounds that have been fitted. One that is still being fetched is set as it should be when it is made.
        return this.piece.channels.filter(([def, , slot]) => slot < SOUND_SLOT
            || (this.fitted && this.piece.sounds.some((sound) => sound.def === def && this.fitted.has(sound.id))));
    }

    getSounds(url) {
        // The sounds that have been added to a track from other tracks.
        return shared.sounds[url] || [];
    }

    soundFailed(url, id) {
        // Whether an added sound's synth could not be fetched or was refused by the engine.
        return !!shared.unfit[`${url} ${id}`];
    }

    soundOf(url, def) {
        return this.getSounds(url).find((sound) => sound.def === def) || null;
    }

    setSounds(url, sounds) {
        // Change which sounds are added to a track, on whichever decks it is.
        shared.sounds[url] = sounds;
        if (this.pieces[url]) {
            fitPiece(this.pieces[url], sounds);
            this.getMade(url).built = {}; // Their notes may have come or gone.
        }
        [decks.a, decks.b].forEach((deck) => {
            if (deck.sonic && deck.piece && deck.piece.url === url) deck.fitSounds();
        });
    }

    addSound(url, taken) {
        // Add a sound taken from another track (see takeSound), and answer the name it is known by here,
        // or null if there is no room for another.
        const sounds = this.getSounds(url);
        let n = 1;
        while (sounds.some((sound) => numberOf(sound.id) === n)) n++;
        if (n > MOST_SOUNDS) return null;

        const id = `x${n}`;
        const sound = {...taken, id, def: `${id}_${taken.name}`};
        this.setSounds(url, sounds.concat(sound));
        const open = this.openSounds(url);
        if (!open.includes(sound.def)) open.push(sound.def);
        this.emit("change");
        this.emit("settings");
        return sound.def;
    }

    removeSound(url, id) {
        // Take an added sound away, with its notes and everything that was set for it.
        const sounds = this.getSounds(url);
        const sound = sounds.find((other) => other.id === id);
        const piece = this.pieces[url];
        if (!sound || !piece) return;
        const {def} = sound;

        // The parts of the mixer after its own move down one: so do the mutes that name them.
        const part = piece.strips.findIndex((strip) => strip && strip.sound === id);
        const silenced = this.getSilenced(url);
        const moved = (list) => list.filter((other) => other !== part).map((other) => (other > part ? other - 1 : other));
        this.silenced[url] = {...silenced, muted: moved(silenced.muted), solo: moved(silenced.solo)};

        [this.controlValues, this.mixValues, this.shiftValues].forEach((values) => {
            if (values[url]) delete values[url][def];
        });
        if (this.sendValues[url] && this.sendValues[url].sounds) delete this.sendValues[url].sounds[def];
        if (this.ui[url] && this.ui[url].open) this.ui[url].open = this.ui[url].open.filter((other) => other !== def);

        const made = this.getMade(url);
        Object.values(made.specs).forEach((spec) => {
            if (!(spec.added || []).some((note) => note.def === def) && !(spec.off || []).includes(def)) return;
            made.specs[spec.id] = {
                ...spec,
                added: (spec.added || []).filter((note) => note.def !== def),
                off: (spec.off || []).filter((other) => other !== def),
            };
        });

        this.setSounds(url, sounds.filter((other) => other.id !== id));
        this.emit("change");
        this.emit("settings");
    }

    connectScopes(piece) {
        // A scope for each part, fed by that part's pair of outputs added together, and one for the mix.
        this.scopes.forEach((scope) => scope && scope.disconnect());
        this.splitter.disconnect();
        this.splitter.connect(this.mixNode, 0, 0);
        this.splitter.connect(this.mixNode, 1, 1);

        const newScope = () => {
            const scope = this.audioContext.createAnalyser();
            scope.fftSize = SCOPE_SIZE;
            return scope;
        };

        this.scopes = piece.stems.map((name, i) => {
            if (3 + i * 2 >= OUTPUT_CHANNELS) return null;
            const scope = newScope();
            this.splitter.connect(scope, 2 + i * 2);
            this.splitter.connect(scope, 3 + i * 2);
            return scope;
        });

        const mix = newScope();
        this.mixNode.connect(mix);
        this.scopes.push(mix);
    }

    readScope(i, samples) {
        // Fill `samples` (a Float32Array of SCOPE_SIZE or fewer) with the latest sound of a part, or of
        // the mix, which is the one after the last part. Answers false if there is no such scope yet.
        const scope = this.scopes[i];
        if (!scope) return false;
        scope.getFloatTimeDomainData(samples);
        return true;
    }

    async load(url, audioContext) {
        // Make a track ready to play, without playing it.
        const piece = await this.fetchPiece(url);
        await this.boot(audioContext);
        if (audioContext.state === "suspended") await audioContext.resume();
        if (this.playing) await this.stop();

        if (this.setUpUrl !== url) {
            await this.setUp(piece);
            this.section = 0;
            this.heard = {section: 0, t0: 0, data: this.sectionAt(0), source: this.sourceAt(0)};
        }
    }

    async start(url, audioContext, section, at) {
        // Play a track from the given section (default: where it was stopped, or the start for another track).
        // `at` is when its first note should sound (default: at once): a deck that joins another gives a bar line.
        // It may be a function, asked once the track is ready, and may answer {at, section, from} to choose
        // the section too and how many seconds into it, as written, to start.
        await this.load(url, audioContext);
        if (typeof at === "function") at = at();
        let from = 0;
        if (at && typeof at === "object") {
            if (at.section != null) section = at.section;
            from = at.from || 0;
            at = at.at;
        }

        // A section that is asked for is played even if it is turned off (the editor does, to hear one).
        // Otherwise a section that is turned off is never where playing starts.
        if (section != null) this.section = section;
        this.section = Math.min(Math.max(this.section, 0), this.getEntries(url).length - 1);
        // A place in the track chosen before it was played (see startFrom).
        const startAt = shared.startAt;
        shared.startAt = null;
        const mine = section == null && !from && startAt && startAt.url === url;
        // Asked for from its beginning (see startFromTop), wherever it was stopped or moved to.
        const top = mine && startAt.top;
        if (top) this.section = 0;
        else if (mine) this.seek(startAt.time);

        if (section == null) {
            this.section = this.enabledFrom(this.section);
            if (!from && !top) from = this.waitingFrom();
        }
        this.begin(at, from);
    }

    waitingFrom() {
        // How far into its section a stopped track was moved to (see seek), if it is still at that section.
        return this.heard.from && this.heard.section === this.section ? this.heard.from : 0;
    }

    begin(at, from = 0, past = false) {
        // `past` lets it start at a time that has gone by: it is then picked up from where it would have got to.
        clearTimeout(this.endTimer);
        this.ending = false;
        this.pending = null;
        this.index = 0;
        this.ids = new Map();
        this.setPlaying(this.section);
        // Started part of the way into the section, its start is counted back from the first note heard.
        from = Math.min(Math.max(from, 0), this.playingData.length);
        const soonest = this.now() + 0.15;
        this.t0 = (past && at != null ? at : Math.max(at || 0, soonest)) - from / this.rate;
        this.skipBefore = past && at != null && at < soonest ? soonest : null;
        if (from > 0) {
            const next = this.playingData.events.findIndex((event) => event.time >= from - 0.000001);
            this.index = next >= 0 ? next : this.playingData.events.length;
        }
        this.heard = {section: this.section, t0: this.t0, data: this.playingData, source: this.sourceAt(this.section)};
        this.playing = true;
        this.haltAt = null;
        this.note("start", {section: this.section, from, at: this.t0 + from / this.rate, rate: this.rate,
            loop: this.loop, level: this.level, low: this.lowCutOn});
        this.tick();
        this.emit("change");
    }

    async resume() {
        // Carry on from the start of the section it was stopped in.
        if (!this.piece || this.playing) return;
        this.section = this.enabledFrom(this.section);
        this.begin(undefined, this.waitingFrom());
    }

    async stop() {
        if (!this.sonic) return;
        if (this.playing) this.note("stop");
        this.haltAt = null;
        clearTimeout(this.endTimer);
        this.ending = false;
        this.playing = false;
        this.pending = null;
        if (this.heard.section >= 0) this.section = this.heard.section;
        await this.sonic.purge(); // Drop the notes already sent ahead, then silence what is sounding.
        // Changes to the pads that were still to come went with them: put the pads as they are held now.
        this.padsAt = {};
        this.applyPads();
        this.silence();
        this.live.clear();
        this.sounding = {};
        this.emit("change");
    }

    silence(at) {
        const outside = [...this.live].filter(([, node]) => node.outside).map(([id]) => id);
        const packets = [["/g_freeAll", 1]];
        if (outside.length) packets.push(["/n_free", ...outside]);
        if (at == null) packets.forEach((packet) => this.sonic.send(...packet));
        else this.sonic.sendOSC(this.osc.encodeBundle(at, packets));
    }

    seek(time) {
        // Go to a place in the track: seconds as written, along the sections in the order they play. The
        // place is taken back to the start of its bar, and reached as a section is (see jump).
        if (!this.piece) return;
        const entries = this.getEntries(this.piece.url);
        let before = 0;
        let last = -1;
        for (let slot = 0; slot < entries.length; slot++) {
            if (entries[slot].off) continue;
            const length = this.getSection(this.piece.url, entries[slot].source).length;
            last = slot;
            if (time < before + length) break;
            before += length;
        }

        if (last < 0) return;
        const length = this.sectionAt(last).length;
        const into = Math.min(Math.max(time - before, 0), Math.max(length - 0.001, 0));
        const bar = this.piece.barLength;
        this.jump(last, false, Math.floor(into / bar + 0.000001) * bar);
    }

    seekTarget() {
        // Where a change that is waiting for its bar line goes to, in seconds into the track, or null.
        if (!this.pending || !this.piece) return null;
        const entries = this.getEntries(this.piece.url);
        let before = 0;
        for (let slot = 0; slot < this.pending.section && slot < entries.length; slot++) {
            if (!entries[slot].off) before += this.getSection(this.piece.url, entries[slot].source).length;
        }

        return before + (this.pending.from || 0);
    }

    jump(section, evenIfOff = false, from = 0) {
        // Go to a section, or to `from` seconds into it as written. While playing, the change lands on the
        // next bar line and cuts what is sounding.
        // A section that is turned off is not gone to, unless asked for (the editor does, to hear one).
        if (!this.piece || section < 0 || section >= this.getEntries(this.piece.url).length) return;
        if (this.getEntries(this.piece.url)[section].off && !evenIfOff) return;

        if (!this.playing) {
            this.section = section;
            this.heard = {section, t0: 0, data: this.sectionAt(section), source: this.sourceAt(section), from};
            this.emit("change");
            return;
        }

        if (this.ending) {
            clearTimeout(this.endTimer);
            this.ending = false;
        }

        // The first bar line far enough ahead to be clean, as a time in the section as it was written.
        // Notes may already have been sent ahead, into the section after this one if its end is close: the
        // line must come after the last of them.
        const sent = Math.max(this.now() + LOOKAHEAD + 0.05, (this.sentUntil || 0) + 0.02);
        const earliest = (sent - this.t0) * this.rate;
        const bars = Math.max(0, Math.ceil(earliest / this.piece.barLength - 0.000001));
        // If the section ends before that line (or on it), the change is made at its end.
        this.pending = {section, time: Math.min(bars * this.piece.barLength, this.playingData.length), from};
        this.emit("change");
    }

    step(by) {
        if (!this.piece) return;
        const from = this.pending ? this.pending.section : this.section;
        const to = this.nextEnabled(from, by);
        if (to >= 0) this.jump(to);
    }

    getRate(url) {
        return this.rates[url] || 1;
    }

    base(url) {
        // The tempo a track plays at before the desk's sync, as a part of the tempo it was written at: the
        // desk's tempo dial if that is held, or else the track's own.
        const piece = this.pieces[url];
        if (shared.master != null && piece) return shared.master / piece.bpm;
        return this.rates[url] || 1;
    }

    applyMaster() {
        // The desk's tempo dial was turned or let go.
        if (this.piece) this.playAtRate(this.base(this.piece.url) * this.sync);
    }

    setRate(url, rate) {
        // Change the tempo. The notes keep the lengths they were written with; only their spacing changes.
        rate = Math.min(FASTEST, Math.max(SLOWEST, rate));
        this.rates[url] = rate;
        this.emit("settings");
        if (this.piece && this.piece.url === url) this.playAtRate(this.base(url) * this.sync);
    }

    setSync(sync) {
        // The mixing desk's hand on the tempo, which is not part of the track's settings and is not kept.
        this.sync = sync;
        if (this.piece) this.playAtRate(this.base(this.piece.url) * sync);
    }

    playAtRate(rate, at) {
        // `at` is the moment the change is counted from (default: now).
        if (rate === this.rate) return;
        const now = at != null ? at : (this.osc ? this.now() : 0);
        this.note("rate", {rate, at: now, idle: !this.playing});

        if (this.playing) {
            // Carry on from the same place in the section: move its start to where it would have been.
            this.t0 = now - (now - this.t0) * this.rate / rate;
            this.heard = {...this.heard, t0: now - (now - this.heard.t0) * this.rate / rate};
        }

        this.rate = rate;
        this.applyEchoTime();
        this.applyPads();
    }

    applyEchoTime() {
        // The delay's time is a length in beats, so it follows the tempo.
        if (this.sonic && this.piece && this.piece.mixBus != null) {
            const beats = this.getEffects(this.piece.url).echo.beats;
            this.sonic.send("/n_set", ECHO_NODE, "time", beats * 60 / this.piece.bpm / this.rate);
        }

        // The echo in the track's own mixer keeps time with the tempo too.
        if (this.sonic && this.piece && this.piece.trackEcho) {
            this.sonic.send("/n_set", this.piece.trackEcho.node, "time", this.piece.trackEcho.time / this.rate);
        }
    }

    // ---------- the order the sections play in ----------

    getEntries(url) {
        // The sections of a track in the order they play, as [{id, source}, ...]. `source` is the number
        // of a section as the track was made, or the name of one the listener has made (see sections.js);
        // one may be played more than once, or left out. `id` tells two entries with the same source apart.
        // The track must have been fetched.
        if (!this.arrangements[url]) {
            this.arrangements[url] = this.pieces[url].sections.map((_, source) => this.newEntry(source));
        }

        return this.arrangements[url];
    }

    newEntry(source) {
        return {id: shared.nextEntryId++, source};
    }

    nextEnabled(from, by = 1) {
        // The next place in the order after `from` (or before it, with -1) whose section is not turned
        // off, or -1 if there is none. For the track that is set up.
        const entries = this.getEntries(this.piece.url);
        for (let slot = from + by; slot >= 0 && slot < entries.length; slot += by) {
            if (!entries[slot].off) return slot;
        }

        return -1;
    }

    enabledFrom(slot) {
        // This place in the order if its section is on; otherwise the next that is, or else the first.
        const entries = this.getEntries(this.piece.url);
        if (entries[slot] && !entries[slot].off) return slot;
        const next = this.nextEnabled(slot);
        return next >= 0 ? next : Math.max(this.nextEnabled(-1), 0);
    }

    setEntries(url, entries) {
        // Change the order, or which sections are turned off (`off` on an entry: it keeps its place but is
        // never played). What is sounding carries on to its end, then the new order is followed.
        if (!entries.some((entry) => !entry.off)) return;
        const old = this.getEntries(url);
        this.arrangements[url] = entries;

        if (this.piece && this.piece.url === url) {
            const moved = (slot) => {
                const entry = old[slot];
                return entry ? entries.findIndex((other) => other.id === entry.id) : -1;
            };

            const now = moved(this.section);
            // If the section being played was taken out, the one that has taken its place comes next.
            this.section = now >= 0 ? now : Math.min(this.section, entries.length) - 1;
            this.heard = {...this.heard, section: moved(this.heard.section)};
            if (this.pending) {
                const to = moved(this.pending.section);
                this.pending = to >= 0 ? {...this.pending, section: to} : null;
            }

            if (!this.playing) {
                this.section = this.enabledFrom(Math.max(this.section, 0));
                this.heard = {section: this.section, t0: 0, data: this.sectionAt(this.section), source: this.sourceAt(this.section)};
            }
        }

        this.emit("change");
        this.emit("settings");
    }

    setPlaying(slot) {
        // Take the section at a place in the order as the one whose notes are sent.
        const entries = this.getEntries(this.piece.url);
        const entry = entries[Math.min(Math.max(slot, 0), entries.length - 1)];
        this.playingData = this.getSection(this.piece.url, entry.source);
        this.playingSource = entry.source;
        this.playingEntry = entry.id;
    }

    sourceAt(slot) {
        const entries = this.getEntries(this.piece.url);
        return entries[Math.min(Math.max(slot, 0), entries.length - 1)].source;
    }

    sectionAt(slot) {
        // The section at a place in the order, for the track that is set up.
        const entries = this.getEntries(this.piece.url);
        return this.getSection(this.piece.url, entries[Math.min(Math.max(slot, 0), entries.length - 1)].source);
    }

    duration(url) {
        // How long the track lasts when its sections play through in order, in seconds as written.
        return this.getEntries(url).reduce(
            (total, entry) => total + (entry.off ? 0 : this.getSection(url, entry.source).length), 0);
    }

    // ---------- sections the listener has made ----------

    getMade(url) {
        return this.made[url] = this.made[url] || {next: 1, specs: {}, built: {}};
    }

    getSection(url, source) {
        // A section of a track: one of its own, by number, or one the listener has made, by name.
        const piece = this.pieces[url];
        if (typeof source === "number") return piece.sections[source];

        const made = this.getMade(url);
        if (!made.specs[source]) return piece.sections[0];
        if (!made.built[source]) made.built[source] = buildSection(piece, made.specs[source]);
        return made.built[source];
    }

    getSpec(url, source) {
        return this.getMade(url).specs[source] || null;
    }

    makeSection(url, spec) {
        // Keep a new made section, and answer the name it is known by.
        const made = this.getMade(url);
        const id = `made${made.next++}`;
        made.specs[id] = {off: [], removed: [], added: [], ...spec, id};
        this.emit("settings");
        return id;
    }

    changeSection(url, id, changes) {
        // Change a made section. If it is playing in a loop, the change is heard the next time round.
        const made = this.getMade(url);
        if (!made.specs[id]) return;
        made.specs[id] = {...made.specs[id], ...changes};
        delete made.built[id];

        // If it is the section that is playing, and is still the same length, carry on from the same place
        // with the notes as they are now: all but the fifth of a second already sent ahead.
        if (this.playing && this.piece && this.piece.url === url && this.playingSource === id) {
            const section = this.getSection(url, id);
            if (Math.abs(section.length - this.playingData.length) < 0.000001) {
                const from = this.sentUntil != null ? this.sentUntil : this.now() + LOOKAHEAD;
                const next = section.events.findIndex((event) => this.t0 + event.time / this.rate >= from);
                this.playingData = section;
                this.index = next >= 0 ? next : section.events.length;
                if (this.heard.source === id) this.heard = {...this.heard, data: section};
            }
        }

        this.emit("change");
        this.emit("settings");
    }

    dropSection(url, id) {
        const made = this.getMade(url);
        delete made.specs[id];
        delete made.built[id];
    }

    setLoop(loop) {
        this.loop = loop;
        this.note("loop", {loop});
        this.emit("change");
    }

    position() {
        // Where it is: the section, the bar in it (from 1), and the seconds into the whole track.
        if (!this.piece) return null;
        const entries = this.getEntries(this.piece.url);
        const section = this.heard.data || this.sectionAt(this.heard.section);
        let inSection = this.playing ? (this.now() - this.heard.t0) * this.rate : (this.heard.from || 0);
        if (inSection < 0) inSection = 0;
        if (this.playing && this.loop) inSection %= section.length;
        inSection = Math.min(inSection, section.length);

        // The time into the track is counted along the order as it is now.
        let before = 0;
        for (let slot = 0; slot < this.heard.section && slot < entries.length; slot++) {
            if (!entries[slot].off) before += this.getSection(this.piece.url, entries[slot].source).length;
        }

        return {
            section: this.heard.section, // The place in the order, or -1 if what is sounding was taken out.
            source: this.heard.source != null ? this.heard.source
                : (entries[this.heard.section] ? entries[this.heard.section].source : 0),
            length: section.length,
            before, // The seconds of the track that come before this section.
            bars: Math.ceil(section.bars), // A section may end part of the way through a bar.
            bar: Math.min(Math.floor(inSection / this.piece.barLength) + 1, Math.ceil(section.bars)),
            time: before + inSection,
        };
    }

    // ---------- the dials ----------

    // A sound's own dials each set one value for every note of the sound. A shift dial is for a control
    // that the notes each carry their own value for, such as the pitch of a hook: it moves every note's
    // value by the same amount, so that the phrase is kept. A track says which controls have one (the
    // `dials` of its bundle); each sound they name gets the dial among its own.

    getShifts(piece, def) {
        // The shift dials of a sound: [{control, min, max, unit, help}, ...].
        const shifts = [];
        for (const dial of piece.dials) {
            for (const [target, control] of dial.targets) {
                if (target === def && !shifts.some((shift) => shift.control === control)) {
                    shifts.push({control, min: dial.min, max: dial.max, unit: dial.unit, help: dial.help});
                }
            }
        }
        return shifts;
    }

    getShift(url, def, control) {
        return ((this.shiftValues[url] || {})[def] || {})[control] || 0;
    }

    setShift(url, def, control, value) {
        const values = this.shiftValues[url] = this.shiftValues[url] || {};
        (values[def] = values[def] || {})[control] = value;
        if (this.piece && this.piece.url === url) this.retune([def]);
        this.emit("settings");
    }

    getControl(url, def, control) {
        return ((this.controlValues[url] || {})[def] || {})[control];
    }

    getPreset(url, def, control) {
        // Where a dial stands as the track was made, if that is known. A sound added from another track is
        // known once it has been loaded to play.
        const value = (((this.pieces[url] || {}).presets || {})[def] || {})[control];
        if (value != null) return value;
        const own = (this.defaults || {})[def];
        return own && typeof own[control] === "number" ? own[control] : null;
    }

    setControl(url, def, control, value) {
        const values = this.controlValues[url] = this.controlValues[url] || {};
        (values[def] = values[def] || {})[control] = value;
        if (this.piece && this.piece.url === url) this.retune([def]);
        this.emit("settings");
    }

    // ---------- everything that has been changed about a track, as one thing to keep or put back ----------

    getSettings(url) {
        // What has been changed from how the track was made. An empty object is the track as made.
        const settings = {};
        const add = (name, value, isEmpty) => {
            if (value != null && !isEmpty(value)) settings[name] = JSON.parse(JSON.stringify(value));
        };
        const noKeys = (value) => Object.keys(value).length === 0;

        const shifts = {};
        Object.entries(this.shiftValues[url] || {}).forEach(([def, values]) => {
            const turned = {};
            Object.entries(values).forEach(([control, value]) => {
                if (value !== 0) turned[control] = value;
            });
            if (!noKeys(turned)) shifts[def] = turned;
        });
        add("shifts", shifts, noKeys);

        const controls = {};
        Object.entries(this.controlValues[url] || {}).forEach(([def, values]) => {
            if (!noKeys(values)) controls[def] = values;
        });
        add("controls", controls, noKeys);

        const mix = {};
        Object.entries(this.mixValues[url] || {}).forEach(([def, values]) => {
            if (values.level !== 1 || values.pan !== 0) mix[def] = values;
        });
        add("mix", mix, noKeys);

        const silenced = this.getSilenced(url);
        add("silenced", silenced, (value) => value.muted.length === 0 && value.solo.length === 0);
        add("rate", this.rates[url], (value) => value === 1);

        const sends = {levels: this.getSends(url), sounds: {}};
        Object.entries((this.sendValues[url] || {}).sounds || {}).forEach(([def, values]) => {
            if (values.echo !== 0 || values.verb !== 0) sends.sounds[def] = values;
        });
        add("sends", sends, (value) => value.levels.echo === 1 && value.levels.verb === 1 && noKeys(value.sounds));

        // The settings of the delay and the reverb that differ from how they come.
        const effects = {};
        Object.entries(this.effectValues[url] || {}).forEach(([effect, values]) => {
            const differing = {};
            Object.entries(values).forEach(([name, value]) => {
                if (EFFECT_DEFAULTS[effect] && value !== EFFECT_DEFAULTS[effect][name]) differing[name] = value;
            });
            if (!noKeys(differing)) effects[effect] = differing;
        });
        add("effects", effects, noKeys);
        // Left out while every sound is open, which is how a track comes.
        add("open", (this.ui[url] || {}).open, (value) => JSON.stringify(value) === JSON.stringify(this.allSounds(url)));

        const visuals = {};
        Object.entries(this.visuals[url] || {}).forEach(([section, list]) => {
            if (list.length > 0) visuals[section] = list;
        });
        add("visuals", visuals, noKeys);

        // The order of the sections, if it has been changed: the numbers of the track's own sections and
        // the names of those the listener has made; and what those are, whether or not they are in the
        // order, so that one that is taken out can be added again.
        if (this.arrangements[url]) {
            const order = this.arrangements[url].map((entry) => entry.source);
            const own = this.pieces[url].sections.map((_, source) => source);
            add("order", order, (value) => value.length === own.length && value.every((source, i) => source === own[i]));

            // The places in the order whose sections are turned off.
            add("disabled", this.arrangements[url].map((entry, slot) => (entry.off ? slot : -1)).filter((slot) => slot >= 0),
                (value) => value.length === 0);
        }

        add("made", this.getMade(url).specs, noKeys);
        add("sounds", this.getSounds(url), (value) => value.length === 0);

        return settings;
    }

    withoutIdleCopies(url, settings) {
        // Settings without the copies of the track's sections that differ from them in nothing. One is left
        // behind when the page is closed with a section open in the editor and unchanged; they would pile up.
        // Where the order plays such a copy, it plays the track's own section instead.
        const piece = this.pieces[url];
        if (!piece || !settings || !settings.made) return settings;

        const idle = {};
        Object.entries(settings.made).forEach(([id, spec]) => {
            const base = Number.isInteger(spec.base) ? piece.sections[spec.base] : null;
            if (base && spec.name === base.name && spec.bars === base.bars
                && !(spec.off || []).length && !(spec.removed || []).length && !(spec.added || []).length) {
                idle[id] = spec.base;
            }
        });
        if (Object.keys(idle).length === 0) return settings;

        const made = {};
        Object.entries(settings.made).forEach(([id, spec]) => {
            if (!(id in idle)) made[id] = spec;
        });
        const result = {...settings, made};
        if (Array.isArray(settings.order)) result.order = settings.order.map((source) => (source in idle ? idle[source] : source));
        if (settings.visuals) {
            // Visuals chosen for the copy go to the track's own section, unless it has its own.
            result.visuals = {...settings.visuals};
            Object.entries(idle).forEach(([id, base]) => {
                if (result.visuals[id] && !result.visuals[base]) result.visuals[base] = result.visuals[id];
                delete result.visuals[id];
            });
        }
        return result;
    }

    applySettings(url, settings) {
        // Make a track as these settings say, whether or not it is playing. With {} it is as it was made.
        const copy = (value, otherwise) => (value != null ? JSON.parse(JSON.stringify(value)) : otherwise);
        this.shiftValues[url] = copy(settings.shifts, {});

        // The sounds added from other tracks come first: what follows may be about them.
        const sounds = (Array.isArray(settings.sounds) ? copy(settings.sounds) : [])
            .filter((sound) => sound && /^x\d+$/.test(sound.id) && numberOf(sound.id) >= 1 && numberOf(sound.id) <= MOST_SOUNDS
                && typeof sound.def === "string" && typeof sound.name === "string" && typeof sound.from === "string"
                // Settings come from whoever made a remix, a mix or a room. The synth of a sound is loaded
                // only from this site's own files, under a name that is only a name.
                && ownFiles(sound.from) && /^[A-Za-z0-9_-]{1,100}$/.test(sound.name) && /^x\d{1,3}_[A-Za-z0-9_-]{1,100}$/.test(sound.def)
                && Array.isArray(sound.notes));
        if (JSON.stringify(sounds) !== JSON.stringify(this.getSounds(url))) this.setSounds(url, sounds);

        // Settings kept before each sound had its own shift dials have one value for a named dial, which
        // moved every sound the dial named.
        if (settings.dials && this.pieces[url]) {
            for (const dial of this.pieces[url].dials) {
                const value = settings.dials[dial.name];
                if (typeof value !== "number") continue;
                for (const [def, control] of dial.targets) {
                    const values = this.shiftValues[url][def] = this.shiftValues[url][def] || {};
                    if (values[control] == null) values[control] = value;
                }
            }
        }
        this.controlValues[url] = copy(settings.controls, {});
        this.mixValues[url] = copy(settings.mix, {});
        this.silenced[url] = {muted: [], solo: [], ...copy(settings.silenced, {})};
        this.sendValues[url] = copy(settings.sends, {});
        this.effectValues[url] = copy(settings.effects, {});
        this.ui[url] = {open: copy(settings.open, null)};
        this.visuals[url] = copy(settings.visuals, {});

        if (this.pieces[url]) {
            // The sections the listener has made, then the order, which may name them.
            const made = this.made[url] = {next: 1, specs: {}, built: {}};
            Object.entries(copy(settings.made, {})).forEach(([id, spec]) => {
                made.specs[id] = {off: [], removed: [], added: [], ...spec, id};
                const number = Number(String(id).replace(/\D/g, ""));
                if (number >= made.next) made.next = number + 1;
            });

            const count = this.pieces[url].sections.length;
            const order = Array.isArray(settings.order)
                ? settings.order.filter((source) => (Number.isInteger(source) && source >= 0 && source < count)
                    || (typeof source === "string" && made.specs[source]))
                : [];
            // A place in the order that plays the same section as before stays the same place, so that
            // what is playing or open in the editor is still found.
            const before = (this.arrangements[url] || []).slice();
            this.arrangements[url] = (order.length > 0 ? order : this.pieces[url].sections.map((_, source) => source))
                .map((source) => {
                    const at = before.findIndex((entry) => entry.source === source);
                    return at >= 0 ? before.splice(at, 1)[0] : this.newEntry(source);
                });

            // Which of them are turned off, unless that would be all of them.
            const disabled = Array.isArray(settings.disabled) ? settings.disabled : [];
            const some = this.arrangements[url].some((_, slot) => !disabled.includes(slot));
            this.arrangements[url] = this.arrangements[url].map((entry, slot) => {
                const off = some && disabled.includes(slot);
                return !!entry.off === off ? entry : {id: entry.id, source: entry.source, ...(off ? {off} : {})};
            });
        }

        const own = typeof settings.rate === "number" ? Math.min(FASTEST, Math.max(SLOWEST, settings.rate)) : 1;
        this.rates[url] = own;
        const rate = this.base(url) * this.sync;

        if (this.sonic && this.piece && this.piece.url === url) {
            if (this.playing) {
                const now = this.now();
                this.t0 = now - (now - this.t0) * this.rate / rate;
                this.heard = {...this.heard, t0: now - (now - this.heard.t0) * this.rate / rate};
            }
            if (rate !== this.rate) this.note("rate", {rate, at: this.now(), idle: !this.playing});
            this.rate = rate;
            this.applyEffects();

            // The order may have changed: what is sounding carries on, from the same place in the order if
            // there still is one.
            const last = this.getEntries(url).length - 1;
            this.section = Math.min(this.section, last);
            this.heard = {...this.heard, section: Math.min(this.heard.section, last)};
            this.pending = null;
            if (!this.playing) {
                this.section = this.enabledFrom(Math.max(this.section, 0));
                this.heard = {section: this.section, t0: 0, data: this.sectionAt(this.section), source: this.sourceAt(this.section)};
            }

            this.channelsUp().forEach(([def, , slot]) => {
                const mix = this.getMix(url, def);
                this.sonic.send("/n_set", slotNode(slot), "level", mix.level, "pan", mix.pan);
            });
            this.applySilenced();
            this.retune([...new Set([...this.live.values()].map((node) => node.def))]);
        }

        this.emit("change");
    }

    // ---------- the visuals chosen for a track's sections ----------

    getVisuals(url, section) {
        return ((this.visuals[url] || {})[section]) || [];
    }

    setVisuals(url, section, list) {
        (this.visuals[url] = this.visuals[url] || {})[section] = list;
        this.emit("change");
        this.emit("settings");
    }

    visualNow() {
        // The visual that the section now sounding asks for, or null if it has none chosen.
        // A section with several gives each an equal share of its bars, in order.
        if (!this.piece || !this.playing) return null;
        const position = this.position();
        const list = this.getVisuals(this.piece.url, position.source);
        if (list.length === 0) return null;
        return list[Math.min(list.length - 1, Math.floor((position.bar - 1) * list.length / position.bars))];
    }

    // ---------- each sound's volume and pan, and muting the parts ----------

    allSounds(url) {
        // Every sound of a track that has a panel of dials, in the track's order.
        const piece = this.pieces[url];
        return piece ? piece.controls.filter(([def]) => this.hasMix(piece, def)).map(([def]) => def) : [];
    }

    openSounds(url) {
        // The sounds whose panels are open on the track's page, in the order they were opened: all of them,
        // until the listener puts one away.
        const ui = this.ui[url] = this.ui[url] || {};
        if (!ui.open) {
            if (!this.pieces[url]) return [];
            ui.open = this.allSounds(url);
        }
        return ui.open;
    }

    hasMix(piece, def) {
        // Whether a sound has a volume and pan: one that plays notes into the mixer has.
        return piece.channels.some(([name]) => name === def);
    }

    getMix(url, def) {
        return {level: 1, pan: 0, ...((this.mixValues[url] || {})[def] || {})};
    }

    setMix(url, def, values) {
        // Set a sound's level (1 is as written) or pan (-1 left to 1 right), or both.
        const all = this.mixValues[url] = this.mixValues[url] || {};
        const mix = all[def] = {...this.getMix(url, def), ...values};

        if (this.sonic && this.piece && this.piece.url === url) {
            this.channelsUp().forEach(([name, , slot]) => {
                if (name === def) this.sonic.send("/n_set", slotNode(slot), "level", mix.level, "pan", mix.pan);
            });
        }
        this.emit("settings");
    }

    // The delay and reverb, which are the player's own. Each sound has two dials for how much of it is
    // sent to them, and the track has two for how loud each effect is in the mix: with those at nothing,
    // no sound is heard through that effect whatever its own dial says.

    hasSends(piece) {
        return piece.mixBus != null;
    }

    getSends(url, def) {
        // For a sound: how much of it is sent to each effect, {echo, verb}, each 0 to 1 and 0 unless turned.
        // With no sound named: how loud each effect is for the whole track, each 0 to 1 and 1 unless turned.
        const values = this.sendValues[url] || {};
        return def == null ? {echo: 1, verb: 1, ...values.levels} : {echo: 0, verb: 0, ...(values.sounds || {})[def]};
    }

    setSends(url, def, sends) {
        const values = this.sendValues[url] = this.sendValues[url] || {};
        if (def == null) {
            values.levels = {...this.getSends(url), ...sends};
        } else {
            (values.sounds = values.sounds || {})[def] = {...this.getSends(url, def), ...sends};
        }
        this.applySends();
        this.emit("settings");
    }

    applySends() {
        // Set how much of each sound goes to the delay and the reverb, and how loud those are. A sound in
        // a part that is muted is not sent, or it would still be heard in them.
        if (!this.sonic || !this.piece || !this.hasSends(this.piece)) return;
        const url = this.piece.url;

        this.channelsUp().forEach(([def, out, slot]) => {
            const part = this.piece.strips.findIndex((strip) => strip && strip.bus === out);
            const heard = part < 0 || !this.isSilent(url, part);
            const own = this.getSends(url, def);
            this.sonic.send("/n_set", slotNode(slot), "echo", heard ? own.echo : 0, "verb", heard ? own.verb : 0);
        });

        const levels = this.getSends(url);
        this.sonic.send("/n_set", ECHO_NODE, "level", levels.echo);
        this.sonic.send("/n_set", VERB_NODE, "level", levels.verb);
    }

    // ---------- the punch pads ----------

    hasPads(piece) {
        return piece.mixBus != null && piece.masterNode != null;
    }

    isPadDown(name) {
        return this.padsDown.includes(name);
    }

    releasePads() {
        // Let go of every pad that is held or kept on.
        [...this.padsDown].forEach((name) => this.setPad(name, false));
    }

    setPad(name, down) {
        // Hold a pad or let it go. While the track plays, a pad that goes down takes effect on the next
        // sixteenth note, so that it lands in time; letting go is at once.
        if (!this.sonic || !this.piece || !this.hasPads(this.piece) || down === this.isPadDown(name)) return;
        const pad = PADS.find((other) => other.name === name);
        if (!pad) return;

        this.padsDown = this.padsDown.filter((other) => other !== name);
        if (down) this.padsDown.push(name);

        // A change is never sent to take effect before one that was sent earlier and is still to come:
        // letting go at once of a pad whose effect starts on the next sixteenth would be overtaken by that
        // start, and the effect would stay on with no pad held. A pad that is let go before it has taken
        // effect is heard for one sixteenth.
        let at = null;
        const now = this.now();
        const sixteenth = this.piece.barLength / 16 / this.rate;
        const last = this.padsAt[pad.group] || 0;
        if (down && this.playing) {
            at = Math.max(this.t0 + Math.ceil((now + 0.02 - this.t0) / sixteenth) * sixteenth, last + 0.001);
        } else if (last > now) {
            at = last + (down ? 0.001 : sixteenth);
        }

        if (at != null) this.padsAt[pad.group] = at;
        this.applyPads(pad.group, at);
        this.emit("change");
    }

    applyPads(group, at) {
        // Set the effect of one group of pads, or of all of them, from the pads that are held.
        if (!this.sonic || !this.piece || !this.hasPads(this.piece)) return;
        const beat = 60 / this.piece.bpm / this.rate;
        const groups = group ? [group] : [...new Set(PADS.map((pad) => pad.group))];

        for (const name of groups) {
            // The pad of the group that went down last has the effect.
            const held = this.padsDown.map((other) => PADS.find((pad) => pad.name === other))
                .filter((pad) => pad.group === name).pop();
            const set = [name, held ? 1 : 0];
            if (held && name === "gate") set.push("gateHz", 1 / (held.beats * beat));
            if (held && name === "rep") set.push("repLen", held.beats * beat);
            if (held && name === "stop") set.push("stopTime", held.beats * beat);

            if (at != null) this.sonic.sendOSC(this.osc.encodeBundle(at, [["/n_set", PUNCH_NODE, ...set]]));
            else this.sonic.send("/n_set", PUNCH_NODE, ...set);
            this.note("punch", at != null ? {set, at} : {set});
        }
    }

    getEffects(url) {
        // How the delay and the reverb are set for a track: {echo: {beats, fb, tone, lowcut}, verb: {room, damp, lowcut}}.
        const values = this.effectValues[url] || {};
        return {echo: {...EFFECT_DEFAULTS.echo, ...values.echo}, verb: {...EFFECT_DEFAULTS.verb, ...values.verb}};
    }

    setEffects(url, effect, values) {
        // Change settings of the delay ("echo") or the reverb ("verb").
        const all = this.effectValues[url] = this.effectValues[url] || {};
        all[effect] = {...all[effect], ...values};
        this.applyEffects();
        this.emit("settings");
    }

    resetEffects(url) {
        delete this.effectValues[url];
        this.applyEffects();
        this.emit("change");
        this.emit("settings");
    }

    applyEffects() {
        if (!this.sonic || !this.piece || !this.hasSends(this.piece)) return;
        const {echo, verb} = this.getEffects(this.piece.url);
        this.sonic.send("/n_set", ECHO_NODE, "fb", echo.fb, "tone", echo.tone, "lowcut", echo.lowcut);
        this.sonic.send("/n_set", VERB_NODE, "room", verb.room, "damp", verb.damp, "lowcut", verb.lowcut);
        this.applyEchoTime();
    }

    getSilenced(url) {
        return this.silenced[url] = this.silenced[url] || {muted: [], solo: []};
    }

    isSilent(url, part) {
        // Whether a part of the mixer is not heard: it is muted, or another is played alone.
        const {muted, solo} = this.getSilenced(url);
        return solo.length > 0 ? !solo.includes(part) : muted.includes(part);
    }

    isSolo(url, part) {
        return this.getSilenced(url).solo.includes(part);
    }

    toggleMute(url, part) {
        const {muted, solo} = this.getSilenced(url);

        if (solo.length > 0) {
            // While parts are played alone, a click adds a part to them or takes it away.
            this.toggle(solo, part);
        } else {
            this.toggle(muted, part);
        }

        this.applySilenced();
        this.emit("change");
        this.emit("settings");
    }

    toggleSolo(url, part) {
        // Play a part alone, or stop doing so if it is the only one.
        const silenced = this.getSilenced(url);
        silenced.solo = silenced.solo.length === 1 && silenced.solo[0] === part ? [] : [part];
        this.applySilenced();
        this.emit("change");
        this.emit("settings");
    }

    toggle(list, value) {
        const at = list.indexOf(value);
        if (at >= 0) list.splice(at, 1); else list.push(value);
    }

    applySilenced() {
        // Set each part's level in the mixer: its own, or none.
        if (!this.sonic || !this.piece) return;
        this.piece.strips.forEach((strip, part) => {
            if (!strip || (strip.sound && !(this.fitted && this.fitted.has(strip.sound)))) return;
            this.sonic.send("/n_set", strip.node, "level", this.isSilent(this.piece.url, part) ? 0 : strip.level);
        });
        this.applySends();
    }

    resetSound(url, def) {
        // Put everything about one sound back as the track was made: its own dials, its volume and pan,
        // and its sends to the delay and the reverb.
        const controls = Object.keys((this.controlValues[url] || {})[def] || {});
        controls.forEach((control) => this.clearControl(url, def, control));
        if (this.mixValues[url]) delete this.mixValues[url][def];
        if (this.sendValues[url] && this.sendValues[url].sounds) delete this.sendValues[url].sounds[def];

        // Its shift dials too. A note that is sounding goes back to the value it was written with.
        const shifted = Object.keys((this.shiftValues[url] || {})[def] || {});
        if (this.shiftValues[url]) delete this.shiftValues[url][def];
        if (shifted.length > 0 && this.sonic && this.piece && this.piece.url === url) {
            const soon = this.now() + 0.02;
            for (const [id, node] of this.live) {
                if (node.def !== def) continue;
                const set = shifted.filter((control) => typeof node.args[control] === "number")
                    .flatMap((control) => [control, {...node.args, ...this.changed(def, node.args)}[control]]);
                if (set.length) this.sonic.sendOSC(this.osc.encodeBundle(Math.max(soon, node.at + 0.002), [["/n_set", id, ...set]]));
            }
        }

        if (this.sonic && this.piece && this.piece.url === url) {
            this.channelsUp().forEach(([name, , slot]) => {
                if (name === def) this.sonic.send("/n_set", slotNode(slot), "level", 1, "pan", 0);
            });
            this.applySends();
        }

        this.emit("change");
        this.emit("settings");
    }

    clearControl(url, def, control) {
        // Put a control back to how the track was written. Notes that are sounding go back too, where the
        // track gave them a value for it.
        const values = (this.controlValues[url] || {})[def];
        if (!values || values[control] == null) return;
        delete values[control];
        this.emit("settings");

        if (this.sonic && this.piece && this.piece.url === url) {
            const soon = this.now() + 0.02;
            for (const [id, node] of this.live) {
                if (node.def !== def) continue;

                // Back to the value the track gave it, or the synth's own where the track gave none.
                const value = {...(this.defaults[def] || {}), ...node.args, ...this.changed(def, node.args)}[control];
                if (typeof value !== "number") continue;
                this.sonic.sendOSC(this.osc.encodeBundle(Math.max(soon, node.at + 0.002), [["/n_set", id, control, value]]));
            }
        }
    }

    changed(def, base) {
        // The controls of a note that the page has changed, with their values: {control: value}.
        const url = this.piece.url;
        const result = {...((this.controlValues[url] || {})[def] || {})};

        for (const shift of this.getShifts(this.piece, def)) {
            const {control} = shift;
            const value = this.getShift(url, def, control);
            if (value === 0 || typeof base[control] !== "number") continue;
            const from = result[control] != null ? result[control] : base[control];
            if (shift.unit === "semitones") result[control] = from * Math.pow(2, value / 12);
        }

        return result;
    }

    retune(defs) {
        // A dial moved: change every synth of these kinds that is sounding, or has been sent ahead.
        if (!this.sonic || !this.piece) return;
        const soon = this.now() + 0.02;

        for (const [id, node] of this.live) {
            if (!defs.includes(node.def)) continue;
            const values = this.changed(node.def, node.args);

            // A shift dial turned back to nothing puts the note back at the value it was written with.
            for (const {control} of this.getShifts(this.piece, node.def)) {
                if (values[control] == null && typeof node.args[control] === "number") values[control] = node.args[control];
            }

            const set = Object.entries(values).flat();
            if (set.length) {
                this.sonic.sendOSC(this.osc.encodeBundle(Math.max(soon, node.at + 0.002), [["/n_set", id, ...set]]));
            }
        }
    }

    // ---------- timing ----------

    send(at, event, ids) {
        if (this.skipBefore != null && at < this.skipBefore) {
            // Catching up with what is past: the notes that have gone by are not played. What works on the
            // whole mix for the length of its section is still started, late.
            event = {messages: event.messages.filter((message) => message.type !== "set" && message.type !== "bus" && message.target !== 1)};
            if (event.messages.length === 0) return;
            at = this.skipBefore;
        }

        const packets = [];

        for (const message of event.messages) {
            if (message.type === "bus") {
                packets.push([message.command, ...message.args]);
                continue;
            }
            if (message.type === "set") {
                if (ids.has(message.id)) packets.push(["/n_set", ids.get(message.id), ...message.args]);
                // A change to one of the track's own mixer nodes (a strip's level, the master stage): the node keeps
                // its number, so it is sent as it is. Notes are numbered from 1000; the mixer's are below that.
                else if (this.piece && this.piece.mixerNodes && this.piece.mixerNodes.has(message.id)) packets.push(["/n_set", message.id, ...message.args]);
                continue;
            }

            const id = this.nextId++;
            ids.set(message.id, id);
            const target = ids.has(message.target) ? ids.get(message.target) : message.target;
            this.live.set(id, {def: message.def, args: message.args, at, outside: message.target !== 1});
            this.sounding[message.def] = (this.sounding[message.def] || 0) + 1;
            const args = {...message.args, ...this.changed(message.def, message.args)};

            // A synth that works on the whole mix for the length of a section (it is placed among the mixer,
            // not with the notes) is given room to last when the tempo is slowed. The next one replaces it.
            if (message.target !== 1 && typeof args.len === "number") args.len = args.len / SLOWEST;

            // A note plays into its sound's channel, which passes it on to the mixer.
            if (message.target === 1) {
                const channel = this.piece.channels.find(([def, out]) => def === message.def && out === args.out);
                if (channel) args.out = slotBus(channel[2]);
            }
            packets.push(["/s_new", message.def, id, message.action, target, ...Object.entries(args).flat()]);
        }

        if (packets.length) this.sonic.sendOSC(this.osc.encodeBundle(at, packets));
    }

    tick(flushTo) {
        // `flushTo` sends everything up to that time now, however far ahead it is.
        if (!this.playing || this.holding) return;

        let horizon = this.now() + LOOKAHEAD;
        if (flushTo != null) horizon = Math.max(horizon, flushTo);
        // A stop that is known ahead: nothing due at or after it is sent, and it is made when it is reached.
        const halting = this.haltAt != null && horizon >= this.haltAt;
        if (halting) horizon = this.haltAt;

        if (this.ending) {
            if (halting) this.halt();
            return;
        }

        for (;;) {
            const section = this.playingData;
            // A change of section lands on a time in the section as written, or at a time that is given.
            const pendingAt = !this.pending ? null
                : (this.pending.at != null ? this.pending.at : this.t0 + this.pending.time / this.rate);
            // One that lands where the section ends is made there, in place of going on to the next.
            const pendingAtEnd = this.pending && Math.abs(pendingAt - (this.t0 + section.length / this.rate)) <= 0.00001;
            const limit = this.pending ? Math.min(horizon, pendingAt) : horizon;

            if (this.index < section.events.length) {
                const at = this.t0 + section.events[this.index].time / this.rate;
                if (at < limit) {
                    this.send(at, section.events[this.index], this.ids);
                    this.index++;
                    continue;
                }
            } else if (!pendingAtEnd && this.t0 + section.length / this.rate <= limit) {
                // The end of the section: go round again, on to the next, or finish.
                section.lateEvents.forEach((event) => this.send(this.t0 + event.time / this.rate, event, this.ids));
                const end = this.t0 + section.length / this.rate;

                // Sections that are turned off are passed over.
                const next = this.loop ? -1 : this.nextEnabled(this.section);
                if (!this.loop && next < 0) {
                    // The last notes are sent. Say so when the last bar has been heard, and start again from the top.
                    this.ending = true;
                    if (halting) {
                        this.halt();
                        return;
                    }
                    this.endTimer = setTimeout(() => {
                        this.ending = false;
                        this.playing = false;
                        const first = this.enabledFrom(0);
                        this.section = first;
                        this.heard = {section: first, t0: 0, data: this.sectionAt(first), source: this.sourceAt(first)};
                        this.emit("ended");
                    }, Math.max(0, end - this.now()) * 1000);
                    return;
                }

                if (!this.loop) {
                    this.section = next;
                    this.setPlaying(this.section);
                } else {
                    // Going round again. If the section has been changed meanwhile, play it as it is now.
                    // If it was taken out of the order, it goes on looping as it was.
                    const at = this.getEntries(this.piece.url).findIndex((entry) => entry.id === this.playingEntry);
                    if (at >= 0) {
                        this.section = at;
                        this.setPlaying(at);
                    } else if (this.section < 0) {
                        this.section = 0;
                    }
                }
                this.t0 = end;
                this.index = 0;
                this.ids = new Map();
                this.emitAt(end);
                continue;
            }

            if (this.pending && pendingAt <= horizon) {
                this.silence(pendingAt - 0.0005);
                this.section = this.pending.section;
                this.setPlaying(this.section);
                // Part of the way into the section, its start is counted back from the line, and the notes
                // before that place are passed over.
                const from = Math.min(this.pending.from || 0, this.playingData.length);
                this.t0 = pendingAt - from / this.rate;
                this.index = 0;
                if (from > 0) {
                    const first = this.playingData.events.findIndex((event) => event.time >= from - 0.000001);
                    this.index = first >= 0 ? first : this.playingData.events.length;
                }
                this.ids = new Map();
                this.pending = null;
                this.note("jump", {section: this.section, from, at: pendingAt});
                this.emitAt(pendingAt);
                continue;
            }

            this.sentUntil = limit; // Every note due before this has been sent.
            break;
        }

        if (halting) this.halt();
    }

    // ---------- following a recording ----------

    // A recorded mix is what each deck did and when (see recording.js). Following one, everything is known
    // a little ahead, so each thing is arranged for its exact time and not done when the time comes.

    halt() {
        // Every note due before the stop has been sent: what is sounding is cut off at that time.
        const at = this.haltAt;
        this.haltAt = null;
        clearTimeout(this.endTimer);
        this.ending = false;
        this.playing = false;
        this.pending = null;
        if (this.heard.section >= 0) this.section = this.heard.section;
        this.silence(at);
        this.silentFrom = at;
        this.live.clear();
        this.sounding = {};
        this.emit("change");
    }

    followStop(at) {
        if (!this.sonic || !this.playing) return;
        this.haltAt = at;
        this.tick();
    }

    followStart({section, from, at, rate, loop}) {
        if (!this.sonic || !this.piece) return;
        if (this.playing && this.haltAt != null) this.tick(this.haltAt); // What is left before the stop.
        clearTimeout(this.endTimer);
        this.ending = false;
        this.playing = false;
        this.loop = !!loop;
        this.followRate(rate);
        this.section = Math.min(Math.max(section, 0), this.getEntries(this.piece.url).length - 1);
        this.begin(at, from, true);
    }

    followJump(section, from, at) {
        if (!this.playing || !this.piece || section < 0 || section >= this.getEntries(this.piece.url).length) return;
        this.pending = {section, at, from, time: 0};
        // One that is already past is made at once, and picked up from where it would have got to.
        const soonest = this.now() + 0.15;
        if (at < soonest) this.skipBefore = Math.max(this.skipBefore || 0, soonest);
        this.tick();
    }

    hold(holding) {
        // Arrange several things as one: nothing is sent until it is let go.
        this.holding = holding;
        if (!holding) this.tick();
    }

    followRate(rate, at) {
        if (!this.piece) return;
        this.sync = rate / this.base(this.piece.url);
        this.playAtRate(rate, at);
    }

    audioTime(at) {
        // A time of the engine's clock as the browser's audio clock has it.
        return Math.max(this.audioContext.currentTime + (at - this.now()), 0);
    }

    followLevel(level, at) {
        this.level = level;
        if (this.output) this.output.gain.setTargetAtTime(level, this.audioTime(at), 0.01);
    }

    followLow(on, at) {
        // One that is some way off is not yet how things are.
        const wait = at - this.now();
        if (wait <= 0.05) this.lowCutOn = on;
        else setTimeout(() => { this.lowCutOn = on; this.emit("change"); }, wait * 1000);
        if (this.lowCut) this.lowCut.frequency.setTargetAtTime(on ? LOW_CUT_HZ : LOW_CUT_OFF_HZ, this.audioTime(at), 0.012);
    }

    followLowClear(at) {
        if (this.lowCut) this.lowCut.frequency.cancelScheduledValues(this.audioTime(at));
    }

    followPunch(set, at) {
        if (!this.sonic || !this.piece || !this.hasPads(this.piece)) return;
        this.sonic.sendOSC(this.osc.encodeBundle(at, [["/n_set", PUNCH_NODE, ...set]]));
    }

    emitAt(time) {
        // Tell the page about a change of section when it is heard, not when it is sent ahead.
        const heard = {section: this.section, t0: this.t0, data: this.playingData, source: this.playingSource};
        setTimeout(() => {
            if (!this.playing) return;
            this.heard = heard;
            this.emit("change");
        }, Math.max(0, time - this.now()) * 1000);
    }

    handleReply(message) {
        const [address, ...args] = message;
        if (address === "/n_end") {
            const node = this.live.get(args[0]);
            if (node) {
                this.sounding[node.def] = Math.max(0, (this.sounding[node.def] || 0) - 1);
                this.live.delete(args[0]);
            }
        } else if (address === "/fail") {
            console.warn("The synth engine refused a message:", args.join(" "));
        }
    }
}

export const SCOPE_SAMPLES = SCOPE_SIZE;

// There are two engines, one for each deck of the mixing desk (see desk.js), which take turns: a track goes
// to the deck that is free, and may be mixed in over the one that is playing.
export const decks = {a: new Engine(), b: new Engine()};

export function startFrom(url, time) {
    // Have a track start from a place in it, in seconds as written, when it is next played from no
    // section in particular.
    shared.startAt = {url, time};
}

export function startFromTop(url) {
    // Have a track start from its beginning when it is next played from no section in particular: a track
    // already on a deck would otherwise carry on from the section it was stopped in.
    shared.startAt = {url, top: true};
}

export function forgetStart() {
    // A place asked for that was not used (the track was mixed in, or failed) is not kept for another time.
    shared.startAt = null;
}
decks.a.name = "a";
decks.b.name = "b";

// The pages work with one engine at a time: the deck of the track they are showing, or else the deck that is
// being heard. The desk says which. What is exported as the engine stands for that deck, whichever it is at
// the time, so a page need not know that there are two. Listening (`on`) is to both.
let focused = () => decks.a;

export function setFocus(choose) {
    focused = choose;
}

const engine = new Proxy(decks.a, {
    get(_, key) {
        if (key === "on") {
            return (listener) => {
                const offs = [decks.a.on(listener), decks.b.on(listener)];
                return () => offs.forEach((off) => off());
            };
        }

        const deck = focused();
        const value = deck[key];
        return typeof value === "function" ? value.bind(deck) : value;
    },

    set(_, key, value) {
        focused()[key] = value;
        return true;
    },
});

// For looking at the engines from the browser's console.
window.playnodeEngine = engine;
window.playnodeDecks = decks;
export default engine;
