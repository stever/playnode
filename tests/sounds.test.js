import {libraryOf, renameSynth, soundsOf, takeSound} from "../src/sounds";
import {buildNotes, shapesOf, pitchControls} from "../src/sections";

// A track of two sounds, as the engine reads one (see readPiece in engine.js).
function piece() {
    const note = (def, id, time, args) => ({type: "new", def, id, action: 0, target: 1, args});
    const sections = [{
        name: "one", bars: 1, length: 2,
        events: [
            {time: 0, messages: [note("kick", 1000, 0, {out: 64, amp: 1})]},
            {time: 0.5, messages: [note("bass", 1001, 0.5, {out: 66, freq: 55, gate: 1})]},
            {time: 1, messages: [{type: "set", id: 1001, args: ["gate", 0]}, note("bass", 1002, 1, {out: 66, freq: 110, gate: 1})]},
            {time: 1.25, messages: [{type: "set", id: 1002, args: ["gate", 0]}]},
        ],
        lateEvents: [],
    }];
    const strips = [
        {node: 500, level: 0.7, bus: 64, args: {level: 0.7, duck: 0, lp: 0, echo: 0, verb: 0}},
        {node: 501, level: 0.5, bus: 66, args: {level: 0.5, duck: 0.3, lp: 900, echo: 0.1, verb: 0}},
    ];
    const own = {
        strips, channels: [["kick", 64, 0], ["bass", 66, 1]], stems: ["kick", "bass"],
        dials: [{name: "Pitch", min: -12, max: 12, unit: "semitones", targets: [["bass", "freq"]]}],
        pitch: {}, controls: [["kick", "Kick", [["tail", 0, 1]]], ["bass", "Bass line", [["cut", 100, 4000]]]],
    };
    return {url: "/pieces/a/1/", barLength: 2, sections, library: {}, ...own, own};
}

test("a compiled synth is given another name", () => {
    const file = Uint8Array.from([83, 67, 103, 102, 0, 0, 0, 2, 0, 1, 4, 107, 105, 99, 107, 9, 8, 7]);
    const out = new Uint8Array(renameSynth(file.buffer, "x1_kick"));
    expect([...out.subarray(0, 10)]).toEqual([...file.subarray(0, 10)]);
    expect(out[10]).toBe(7);
    expect(String.fromCharCode(...out.subarray(11, 18))).toBe("x1_kick");
    expect([...out.subarray(18)]).toEqual([9, 8, 7]);
});

test("a sound is taken with its dials, its strip and its notes", () => {
    const from = piece();
    expect(soundsOf(from)).toEqual([{def: "kick", title: "Kick"}, {def: "bass", title: "Bass line"}]);

    const taken = takeSound(from, "bass", {title: "A", path: "/a"});
    expect(taken.name).toBe("bass");
    expect(taken.from).toBe("/pieces/a/1/");
    expect(taken.sliders).toEqual([["cut", 100, 4000]]);
    expect(taken.strip).toEqual({level: 0.5, lp: 900, duck: 0.3, echo: 0.1, verb: 0});
    expect(taken.pitch).toEqual(["freq"]);
    expect(taken.shifts.map((shift) => shift.control)).toEqual(["freq"]);
    expect(taken.notes).toEqual([{args: {freq: 55, gate: 1}, hold: 0.5}, {args: {freq: 110, gate: 1}, hold: 0.25}]);
    expect(takeSound(from, "nothing", {})).toBe(null);
});

test("notes of an added sound are put into a section of another track", () => {
    const sound = {...takeSound(piece(), "bass", {title: "A", path: "/a"}), id: "x2", def: "x2_bass"};
    const into = piece();
    into.library = {x2: libraryOf(sound, 504)};
    into.pitch = {x2_bass: sound.pitch};

    expect(pitchControls(into, "x2_bass")).toEqual(["freq"]);
    expect(shapesOf(into, "x2_bass").map(({shape}) => shape)).toEqual([["x2", "n0"], ["x2", "n1"]]);

    const notes = buildNotes(into, {
        id: "made1", name: "new", bars: 1, base: null, off: [], removed: [],
        added: [{n: 1, def: "x2_bass", step: 4, shape: ["x2", "n1"]}, {n: 2, def: "x2_bass", step: 8, shape: ["x2", "n0"], pitch: 220}],
    }).filter((note) => note.def === "x2_bass");
    expect(notes.map((note) => [note.time, note.args.freq, note.args.out, note.release])).toEqual([
        [0.5, 110, 504, 0.75],
        [1, 220, 504, 1.5],
    ]);
});

test("an uploaded synth is given dials and a first note", () => {
    const {dialsOf, guessRange, takeUpload} = require("../src/sounds");
    expect(guessRange(0)).toEqual([0, 1]);
    expect(guessRange(0.3)).toEqual([0, 1]);
    expect(guessRange(1800)).toEqual([450, 7200]);
    expect(guessRange(8000)).toEqual([2000, 20000]);
    expect(guessRange(-0.5)).toEqual([-1, 1]);

    const control = (name, value, size = 1) => ({name, value, size});
    const item = {
        key: "abc", name: "pluck", title: "My pluck", files: "/sounds/abc/",
        controls: [control("out", 0), control("freq", 110), control("amp", 0.5), control("gate", 1), control("cut", 1800),
            control("res", 0.3), control("weights", 1, 4)],
        settings: {ranges: {cut: [200, 8000], res: [1, 0]}},
    };
    // Its own range where one was given and makes sense; a list of values is not a dial.
    expect(dialsOf(item)).toEqual([["cut", 200, 8000], ["res", 0, 1]]);

    const taken = takeUpload(item);
    expect(taken.from).toBe("/sounds/abc/");
    expect(taken.uploaded).toBe(true);
    expect(taken.notes).toEqual([{args: {freq: 110, amp: 0.5, gate: 1}, hold: 0.2}]);
    expect(taken.pitch).toEqual(["freq"]);

    // One with a length and no gate is not held.
    const tick = takeUpload({name: "tick", title: "tick", files: "/sounds/t/", controls: [control("out", 0), control("len", 0.08), control("tone", 4000)]});
    expect(tick.notes).toEqual([{args: {len: 0.08}, hold: null}]);
    expect(tick.pitch).toBe(null);
    expect(tick.sliders).toEqual([["tone", 1000, 16000]]);
});
