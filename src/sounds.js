// Sounds taken into a track from another. A track's own sounds are the synths of its piece. A listener can
// add a sound of another track to it: the synth itself, its dials, how it sat in its own track's mixer, and
// the different notes it plays there, which are what new notes of it are copies of (see sections.js).
//
// What is taken is kept with the track's settings, whole, so that the track plays without the other
// track's notes being fetched; only the compiled synth is fetched, from the piece it came from:
//   {id, def, name, title, from, track, sliders, strip, notes, pitch, shifts}
//   id        "x1", "x2", ...: its place among the sounds added to this track
//   def       the name its synth is loaded under here, which is its own: `id`, then the synth's name there.
//             Two tracks may each call a synth "kick", and the engine knows synths by name.
//   name      the synth's name in the piece it came from, which is the name of its file
//   from      the address of that piece's files
//   track     {title, path}: the track it was taken from, to say so
//   sliders   its dials: [[control, min, max], ...]
//   strip     how its part of the mixer was set there: {level, lp, duck, echo, verb}
//   notes     the different notes it plays there: [{args, hold}], `hold` being how long a held note is held
//   pitch     the controls that are its pitch, if it has one (see pitchControls)
//   shifts    its shift dials: [{control, min, max, unit, help}, ...]

import {notesOf, pitchControls, shapesOf} from "./sections";

export const MOST_SOUNDS = 16; // How many sounds can be added to one track.
const MOST_NOTES = 32; // How many different notes of a sound are taken with it.

export const numberOf = (id) => Number(String(id).replace(/\D/g, ""));

export function soundsOf(piece) {
    // The sounds of a track that can be taken into another: those that play notes into its mixer.
    // [{def, title, notes}], in the track's order; `notes` is how many different notes it plays.
    const titles = {};
    (piece.own ? piece.own.controls : piece.controls).forEach(([def, title]) => titles[def] = title);
    const channels = piece.own ? piece.own.channels : piece.channels;
    const defs = [];
    Object.keys(titles).forEach((def) => {
        if (channels.some(([name]) => name === def)) defs.push(def);
    });
    channels.forEach(([def]) => {
        if (!defs.includes(def)) defs.push(def);
    });
    return defs.map((def) => ({def, title: titles[def] || def}));
}

export function takeSound(piece, def, track) {
    // What is kept of a sound of `piece` when it is added to another track. It has no `id` or `def` yet:
    // the track it is added to gives it those. Null if the sound plays no notes.
    const own = piece.own || piece;
    const channel = own.channels.find(([name]) => name === def);
    if (!channel) return null;

    const sound = own.controls.find(([name]) => name === def);
    const strip = piece.strips.find((other) => other && other.bus === channel[1]);
    const setting = (name, otherwise) => (strip && strip.args && typeof strip.args[name] === "number" ? strip.args[name] : otherwise);

    // Only the track's own notes: a sound that was itself added to it is not among its synths.
    const notes = [];
    for (const {shape: [source, key]} of shapesOf({...piece, library: {}}, def)) {
        if (notes.length >= MOST_NOTES) break;
        const note = notesOf(piece.sections[source]).find((other) => other.key === key);
        if (!note) continue;
        const args = {...note.args};
        delete args.out;
        notes.push({args, hold: note.release != null ? note.release - note.time : null});
    }
    if (notes.length === 0) return null;

    const shifts = [];
    for (const dial of own.dials) {
        for (const [target, control] of dial.targets) {
            if (target === def && !shifts.some((shift) => shift.control === control)) {
                shifts.push({control, min: dial.min, max: dial.max, unit: dial.unit, help: dial.help});
            }
        }
    }

    return {
        name: def,
        title: sound ? sound[1] : def,
        from: piece.files || piece.url,
        track,
        sliders: sound ? sound[2] : [],
        strip: {
            level: setting("level", 1), lp: setting("lp", 0), duck: setting("duck", 0),
            echo: setting("echo", 0), verb: setting("verb", 0),
        },
        notes,
        pitch: pitchControls({...piece, library: {}}, def),
        shifts,
    };
}

export function libraryOf(sound, out) {
    // The notes that came with an added sound, in the form of a section of the track, so that they can be
    // looked through and copied as a section's notes are. They play into the bus `out`.
    return {
        notes: sound.notes.map((note, i) => ({
            key: `n${i}`,
            time: 0,
            def: sound.def,
            action: 0,
            target: 1,
            args: {...note.args, out},
            release: note.hold != null ? note.hold : null,
        })),
    };
}

export function renameSynth(buffer, name) {
    // A compiled synth (a .scsyndef file holding one synth) with another name written into it.
    // The file starts "SCgf", then its version (4 bytes), how many synths it holds (2), and the first
    // synth's name as a length (1 byte) and that many letters; the rest is left as it is.
    const bytes = new Uint8Array(buffer);
    const text = [...name].map((letter) => letter.charCodeAt(0) & 0x7f).slice(0, 255);
    const old = bytes[10];
    const out = new Uint8Array(bytes.length - old + text.length);
    out.set(bytes.subarray(0, 10), 0);
    out[10] = text.length;
    out.set(text, 11);
    out.set(bytes.subarray(11 + old), 11 + text.length);
    return out.buffer;
}

// ---------- sounds that a user has uploaded ----------
// An uploaded sound is a synth of the user's own making (the server's sounds.go). The server says what it
// holds: {key, name, title, controls: [{name, value, size}], settings: {ranges: {control: [min, max]}}, files}.
// Unlike a sound of another track it comes with no dials' ranges and no notes, so those are made here.

// The controls that are a note's own business, not dials of the sound: where it plays, when it is let go,
// and what each note carries (its pitch, its level, its length).
const NOTE_CONTROLS = ["out", "gate", "freq", "amp", "len"];
const HELD_FOR = 0.2; // Seconds that a new held note is held, until its length is changed.

export function guessRange(value) {
    // How far a dial might go, from the control's value when nothing sets it.
    if (value === 0) return [0, 1];
    if (value > 0 && value <= 1) return [0, 1];
    if (value >= -1 && value < 0) return [-1, 1];
    if (value < 0) return [value * 4, 0];
    const round = (number) => Number(number.toPrecision(2));
    return [round(value / 4), round(Math.min(value * 4, value >= 20 ? Math.max(20000, value) : Infinity))];
}

export function dialsOf(item) {
    // The dials of an uploaded sound: [[control, min, max], ...], as its user has set them or as guessed.
    const ranges = (item.settings && item.settings.ranges) || {};
    return (item.controls || [])
        .filter((control) => control.size === 1 && !NOTE_CONTROLS.includes(control.name))
        .map((control) => {
            const range = ranges[control.name];
            const valid = Array.isArray(range) && range.length === 2 && range.every(Number.isFinite) && range[0] < range[1];
            return [control.name, ...(valid ? range : guessRange(control.value))];
        });
}

export function takeUpload(item) {
    // What is kept of an uploaded sound when it is added to a track: as takeSound gives for a sound of
    // another track. Its one note carries the synth's own pitch, level and length, where it has those.
    const value = {};
    (item.controls || []).forEach((control) => {
        if (control.size === 1) value[control.name] = control.value;
    });

    const args = {};
    ["freq", "amp", "len"].forEach((name) => {
        if (typeof value[name] === "number") args[name] = value[name];
    });
    const held = typeof value.gate === "number";
    if (held) args.gate = value.gate || 1;

    return {
        name: item.name,
        title: item.title,
        from: item.files,
        uploaded: true,
        sliders: dialsOf(item),
        strip: {level: 1, lp: 0, duck: 0, echo: 0, verb: 0},
        notes: [{args, hold: held ? HELD_FOR : null}],
        pitch: typeof value.freq === "number" ? ["freq"] : null,
        shifts: [],
    };
}
