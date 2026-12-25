// Sections that a listener has made or changed. A track's own sections are lists of messages for the synth
// engine. Here they are seen as notes, one per synth started, so that notes can be taken out and put in.
//
// A made section is kept as what it differs by from a section of the track, which is small to save:
//   {id, name, bars, base, off, removed, added}
//   base      the number of the section of the track it started from, or null for an empty one
//   bars      its length. If longer than its base, the base's notes come round again; if shorter, they are cut.
//   off       the sounds (synth names) that are switched off in it
//   removed   the keys of the base's notes that have been taken out
//   added     the notes put in: {n, def, step, shape}. `step` counts sixteenth notes from the start. `shape` is
//             [section number, note key]: a note of the track that the new note is a copy of, since each note
//             carries its own settings (the pitch of a hook, a length) and one cannot be made from nothing.
//             For a sound added from another track the first of the two is that sound's id (see sourceOf).
//             `n` is a number of its own, which tells it apart whatever else is put in or taken out.
//             It may also have `pitch` (Hz) and `len` (seconds), set in the piano roll, in place of its shape's,
//             and `args`: its own values for other controls that a note carries, {control: value}.

const EPSILON = 0.0001;

// A note that is put in is a copy of another (its `shape`): a note of one of the track's sections, named by
// the section's number, or one of the notes that came with a sound added from another track (see sounds.js),
// named by that sound's id. Those are kept on the piece as its `library`: {id: {notes}}.

export function sourceOf(piece, source) {
    // The section, or the notes of an added sound, that a shape names.
    return typeof source === "number" ? piece.sections[source] : (piece.library || {})[source];
}

export function noteSources(piece) {
    // Everywhere a note can be copied from: [[source, section], ...].
    return piece.sections.map((section, source) => [source, section]).concat(Object.entries(piece.library || {}));
}

// ---------- pitch and length ----------
// A sound has a piano roll if its notes carry a pitch: a `freq`, or what the track names for it (the `pitch`
// of its bundle: {synth: [control, ...]}, where the first control is the pitch and the rest move with it).

export function pitchControls(piece, def) {
    const named = (piece.pitch || {})[def];
    if (named) return Array.isArray(named) ? named : [named];

    if (!piece.pitchFound) piece.pitchFound = {};
    if (piece.pitchFound[def] === undefined) {
        let controls = null;
        for (const [, section] of noteSources(piece)) {
            const note = notesOf(section).find((other) => other.def === def && other.target === 1);
            if (note) {
                if (typeof note.args.freq === "number") {
                    controls = typeof note.args.slideFrom === "number" ? ["freq", "slideFrom"] : ["freq"];
                }
                break;
            }
        }
        piece.pitchFound[def] = controls;
    }

    return piece.pitchFound[def];
}

export function pitchOf(piece, note) {
    // The pitch of a note in Hz, or null if its sound has none.
    const controls = pitchControls(piece, note.def);
    return controls && typeof note.args[controls[0]] === "number" ? note.args[controls[0]] : null;
}

export function durationOf(note) {
    // How long a note lasts in seconds: until it is let go, or its `len`. Null if it has no length to set.
    if (note.release != null) return note.release - note.time;
    return typeof note.args.len === "number" ? note.args.len : null;
}

export const hzToMidi = (hz) => 69 + 12 * Math.log2(hz / 440);
export const midiToHz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

export function midiName(midi) {
    return ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}

// ---------- notes ----------

export function notesOf(section) {
    // The notes of a section of the track: {key, time, def, action, target, args, release}.
    // `release` is when a held note is let go, in seconds from the start of the section, or null.
    if (!section.notes) {
        const notes = [];
        const byId = new Map();
        const counts = {};

        for (const event of section.events.concat(section.lateEvents || [])) {
            for (const message of event.messages) {
                if (message.type === "new") {
                    // A key that stays the same as long as the track is not published again with other notes.
                    const stem = `${message.def}@${Math.round(event.time * 1000)}`;
                    counts[stem] = (counts[stem] || 0) + 1;
                    const note = {
                        key: counts[stem] > 1 ? `${stem}#${counts[stem]}` : stem,
                        time: event.time,
                        def: message.def,
                        action: message.action,
                        target: message.target,
                        args: message.args,
                        release: null,
                    };
                    notes.push(note);
                    byId.set(message.id, note);
                } else if (message.type === "set" && message.args[0] === "gate" && message.args[1] === 0) {
                    const note = byId.get(message.id);
                    if (note) note.release = event.time;
                }
            }
        }

        section.notes = notes;
    }

    return section.notes;
}

export function buildNotes(piece, spec) {
    // The notes of a made section, each with where it came from: `origin` is {key} for a note of the base
    // (the key says which, and which time round), or {added} with its place in the list of notes put in.
    // `shape` is the note of the track it is a copy of: [section number, note key].
    const sixteenth = piece.barLength / 16;
    const length = spec.bars * piece.barLength;
    const off = spec.off || [];
    const removed = new Set(spec.removed || []);
    const notes = [];

    const base = spec.base != null ? piece.sections[spec.base] : null;
    // The synths that are not notes of a sound but work on the whole mix for the length of the section
    // (they are placed among the mixer) are kept as they are, once, lasting as long as the section does.
    const fixtures = base || piece.sections[0];

    notesOf(fixtures).filter((note) => note.target !== 1).forEach((note, i) => {
        const args = {...note.args};
        if (typeof args.len === "number" && Math.abs(args.len - fixtures.length) < 0.001) args.len = length;
        notes.push({...note, args, id: `fixture:${i}`, origin: {fixture: true}, shape: null});
    });

    if (base) {
        const rounds = Math.ceil((length - EPSILON) / base.length);
        for (let round = 0; round < rounds; round++) {
            for (const note of notesOf(base)) {
                if (note.target !== 1) continue;
                const time = note.time + round * base.length;
                if (time >= length - EPSILON) continue;
                const key = round === 0 ? note.key : `${note.key}+${round}`;
                if (removed.has(key) || off.includes(note.def)) continue;
                notes.push({
                    ...note,
                    time,
                    release: note.release != null ? note.release + round * base.length : null,
                    id: `base:${key}`,
                    origin: {key},
                    shape: [spec.base, note.key],
                });
            }
        }
    }

    (spec.added || []).forEach((added, i) => {
        const [source, key] = added.shape;
        const from = sourceOf(piece, source);
        const shape = from && notesOf(from).find((note) => note.key === key);
        const time = added.step * sixteenth;
        if (!shape || shape.def !== added.def || time >= length - EPSILON || off.includes(added.def)) return;

        // Its own pitch, if it has been given one: the controls that make the pitch move together.
        let args = shape.args;
        const controls = pitchControls(piece, added.def);
        if (added.pitch != null && controls && typeof args[controls[0]] === "number") {
            const ratio = added.pitch / args[controls[0]];
            args = {...args};
            controls.forEach((control) => {
                if (typeof args[control] === "number") args[control] *= ratio;
            });
        }

        // Its own length: when it is let go, or its `len`.
        let release = shape.release != null ? time + (shape.release - shape.time) : null;
        if (added.len != null) {
            if (release != null) release = time + added.len;
            else if (typeof args.len === "number") args = {...args, len: added.len};
        }

        // Its own values for the controls a note carries, set on the dials of the notes that are selected.
        if (added.args) {
            args = {...args};
            Object.entries(added.args).forEach(([control, value]) => {
                if (typeof args[control] === "number" && typeof value === "number") args[control] = value;
            });
        }

        notes.push({
            ...shape,
            args,
            time,
            release,
            id: `added:${added.n != null ? added.n : i}`,
            origin: {added: i},
            shape: added.shape,
        });
    });

    return notes.sort((a, b) => a.time - b.time);
}

export function buildSection(piece, spec) {
    // A made section in the form the engine plays: its messages in order of time. Each note is known to the
    // engine by a name that stays the same when the section is changed, so that a note that is sounding when
    // the section is changed under it is still let go when its time comes.
    const length = spec.bars * piece.barLength;
    const moments = [];

    for (const note of buildNotes(piece, spec)) {
        const noteId = note.id;
        moments.push({time: note.time, message: {type: "new", def: note.def, id: noteId, action: note.action, target: note.target, args: note.args}});
        if (note.release != null) {
            moments.push({time: note.release, message: {type: "set", id: noteId, args: ["gate", 0]}});
        }
    }

    moments.sort((a, b) => a.time - b.time);

    const events = [];
    for (const moment of moments) {
        const last = events[events.length - 1];
        if (last && Math.abs(last.time - moment.time) < 0.000001) last.messages.push(moment.message);
        else events.push({time: moment.time, messages: [moment.message]});
    }

    return {
        name: spec.name,
        bars: spec.bars,
        length,
        custom: spec.id,
        events: events.filter((event) => event.time < length - EPSILON),
        lateEvents: events.filter((event) => event.time >= length - EPSILON),
    };
}

export function shapesOf(piece, def) {
    // The different notes a sound plays anywhere in the track, to choose from when putting a note in:
    // [{shape: [section number, key], label}, ...]. The label gives the settings that differ between them.
    const found = new Map();

    noteSources(piece).forEach(([source, section]) => {
        for (const note of notesOf(section)) {
            if (note.def !== def || note.target !== 1) continue;
            const args = {...note.args};
            delete args.out;
            const signature = JSON.stringify(args);
            if (!found.has(signature)) found.set(signature, {shape: [source, note.key], args});
        }
    });

    const shapes = [...found.values()];
    const names = shapes.length > 0 ? Object.keys(shapes[0].args) : [];
    const differing = names.filter((name) => shapes.some((other) => JSON.stringify(other.args[name]) !== JSON.stringify(shapes[0].args[name])));
    const round = (value) => (typeof value === "number" ? Number(value.toPrecision(3)) : "…");

    return shapes.map(({shape, args}) => ({
        shape,
        label: differing.length > 0 ? differing.map((name) => `${name} ${round(args[name])}`).join(", ") : "as written",
    }));
}
