import React from "react";
import * as PropTypes from "prop-types";
import classNames from "classnames";
import Button from "@material-ui/core/Button";
import Dialog from "@material-ui/core/Dialog";
import DialogActions from "@material-ui/core/DialogActions";
import DialogContent from "@material-ui/core/DialogContent";
import DialogTitle from "@material-ui/core/DialogTitle";
import LoopIcon from "@material-ui/icons/Loop";
import PianoIcon from "mdi-material-ui/Piano";
import ZoomInIcon from "@material-ui/icons/ZoomIn";
import ZoomOutIcon from "@material-ui/icons/ZoomOut";
import Knob from "./Knob";
import engine from "../engine";
import {buildNotes, notesOf, noteSources, sourceOf, shapesOf, pitchControls, pitchOf, durationOf, hzToMidi, midiToHz, midiName} from "../sections";

const CELLS = [6, 8, 11, 15, 22, 30]; // Pixels across one sixteenth note in the grid, at each step of the zoom.
let CELL = 15; // The one in use: set from the zoom each time the editor is drawn. Only one editor is open at a time.
const MOST_BARS = 64;
const KEY = 12; // Pixels up one semitone in a piano roll.
const HANDLE = 8; // Pixels at the end of a note that are held to change its length.
const GAP = 0.92; // A note drawn to the end of a sixteenth stops this far through it, as the tracks' own do.

// Edits one section that the listener has made: its name and length, which sounds play in it, and its notes
// on a grid of sixteenth notes, one row for each sound. The mouse does the same in every row:
//   a press on an empty place puts a note in, as a copy of a note that the sound plays somewhere in the track;
//   a press on a note selects it (shift adds it to what is selected, or lets it go);
//   dragging a note moves it, and with it the others that are selected;
//   shift with a drag from an empty place draws a box that selects what it touches;
//   the right button takes notes out: the one pressed and any passed over while it is held. So does Delete.
// What a drag from an empty place does depends on the sound. Where its notes have a length, it draws one note
// as long as the drag, and the end of a note can be dragged to change its length. Where they have none (a kick,
// a snare), it puts in a note at every place passed.
// A sound whose notes have a pitch can be opened into a piano roll: time across, pitch up and down, each note a
// bar as long as it lasts. The values that the selected notes each carry are on dials at the right.
class SectionEditor extends React.Component {

    static propTypes = {
        url: PropTypes.string.isRequired, // React component attribute: the track
        id: PropTypes.string.isRequired, // React component attribute: the made section
        active: PropTypes.bool.isRequired, // React component attribute: whether the track is the one in the engine
        onHear: PropTypes.func.isRequired, // React component attribute: play the section in a loop
        onStop: PropTypes.func.isRequired, // React component attribute: stop playing
        onClose: PropTypes.func.isRequired, // React component attribute
    };

    state = {
        shapes: {}, // Synth name to the note that new notes of it copy: [section number, key]. Unset: the nearest.
        rolls: {}, // Synth name to whether its piano roll is open.
        selected: [], // The notes that are selected, by their ids (see buildNotes).
        box: null, // While notes are being selected by dragging a box: {def, x0, y0, x1, y1} in the row's pixels.
        zoom: 3, // Which of CELLS is in use.
        barsText: null, // What is typed in the Bars box, until it is taken up.
    };

    headRef = React.createRef();
    frame = null;
    shapeLists = {};

    render() {
        const {url, id} = this.props;
        const piece = engine.pieces[url];
        const spec = engine.getSpec(url, id);
        if (!piece || !spec) return null;

        CELL = CELLS[this.state.zoom];
        const steps = Math.round(spec.bars * 16);
        const notes = buildNotes(piece, spec);
        const sounds = this.sounds(piece);
        const selected = new Set(this.state.selected);
        const box = this.state.box;
        // Whether this section is the one playing: the Hear it button is then on, and stops it.
        const hearing = this.props.active && engine.playing && engine.playingSource === id;

        // The notes of each sound, by the sixteenth they start nearest to.
        const cells = {};
        const sixteenth = piece.barLength / 16;
        for (const note of notes) {
            if (note.target !== 1) continue;
            const step = Math.min(steps - 1, Math.round(note.time / sixteenth));
            const row = cells[note.def] = cells[note.def] || {};
            (row[step] = row[step] || []).push(note);
        }

        return (
            <Dialog open onClose={this.props.onClose} maxWidth="xl" fullWidth aria-labelledby="section-editor-title">
                <DialogTitle id="section-editor-title">Edit a section</DialogTitle>
                <DialogContent className="section-editor">
                    <div className="about-section">
                        <label>
                            Name
                            <input type="text" value={spec.name} maxLength={40}
                                   onChange={(e) => this.change({name: e.target.value})}/>
                        </label>
                        <label>
                            Bars
                            <input type="number" className="bars" min={0.25} max={MOST_BARS} step={1}
                                   title={`How long the section is, in bars of four beats: any length up to ${MOST_BARS}, and parts of a bar too (4.5 is four bars and two beats)`}
                                   value={this.state.barsText != null ? this.state.barsText : spec.bars}
                                   onChange={(e) => this.typeBars(e.target.value)}
                                   onBlur={() => this.takeBars()}
                                   onKeyDown={(e) => {
                                       if (e.key === "Enter") this.takeBars();
                                   }}/>
                        </label>
                        <div className="zoom noselect">
                            <span role="button" title="Show more of the section" className={classNames({off: this.state.zoom === 0})}
                                  onClick={() => this.setState(({zoom}) => ({zoom: Math.max(0, zoom - 1)}))}>
                                <ZoomOutIcon style={{width: "18px", height: "18px"}}/>
                            </span>
                            <span role="button" title="Show the notes larger" className={classNames({off: this.state.zoom === CELLS.length - 1})}
                                  onClick={() => this.setState(({zoom}) => ({zoom: Math.min(CELLS.length - 1, zoom + 1)}))}>
                                <ZoomInIcon style={{width: "18px", height: "18px"}}/>
                            </span>
                        </div>
                        <div className={classNames("hear", "noselect", {on: hearing})} role="button"
                             title={hearing
                                 ? "Stop playing this section (space)"
                                 : "Play this section round and round (space). A change is heard at once, or the next time round if the length is changed."}
                             onClick={() => (hearing ? this.props.onStop() : this.props.onHear())}>
                            <LoopIcon style={{width: "18px", height: "18px"}}/>
                            <span>Hear it</span>
                        </div>
                        <span className="dim">
                            {spec.base != null
                                ? `Started from "${piece.sections[spec.base].name}".`
                                : "Started empty."}
                            {" "}Press an empty place to put a note in; drag on to make it longer, or to put in more
                            where notes have no length. Press a note to select it; drag it to move it, or its end to
                            change its length. Shift adds to what is selected, and shift with a drag selects all it
                            passes. The right button, or Delete, takes notes out. The arrow keys move what is selected.
                        </span>
                    </div>
                    {/* The notes on the left; the dials of the notes that are selected on the right. */}
                    <div className="editor-columns">
                    <div className="grid-scroll">
                        <div className="grid noselect" style={{width: `${232 + steps * CELL}px`, "--cell": `${CELL}px`}}>
                            <div className="playhead" ref={this.headRef}/>
                            <div className="row ruler">
                                <div className="row-head"/>
                                <div className="row-cells" style={{width: `${steps * CELL}px`}}>
                                    {Array.from({length: Math.ceil(steps / 16)}, (_, bar) =>
                                        <span key={bar} style={{left: `${bar * 16 * CELL}px`}}>{bar + 1}</span>
                                    )}
                                </div>
                            </div>
                            {sounds.map(([def, title]) => {
                                const isOff = (spec.off || []).includes(def);
                                const row = cells[def] || {};
                                const shapes = this.shapeList(piece, def);
                                const hasPitch = !!pitchControls(piece, def);

                                if (hasPitch && this.state.rolls[def]) {
                                    return this.renderRoll(piece, spec, def, title, notes, steps, shapes, isOff);
                                }

                                return (
                                    <div key={def} className={classNames("row", {off: isOff})}>
                                        <div className="row-head">
                                            <span className={classNames("switch", {on: !isOff})} role="button"
                                                  title={isOff ? "This sound is off in this section. Click to switch it on." : "Click to switch this sound off in this section."}
                                                  onClick={() => this.toggleSound(def)}/>
                                            <span className="row-name" title={title}>{title}</span>
                                            {hasPitch &&
                                            <span className="roll-button" role="button" title="Open the piano roll for this sound"
                                                  onClick={() => this.toggleRoll(def)}>
                                                <PianoIcon style={{width: "15px", height: "15px"}}/>
                                            </span>
                                            }
                                            {shapes.length > 1 &&
                                            <select className="shape" value={this.state.shapes[def] ? JSON.stringify(this.state.shapes[def]) : ""}
                                                    title="What a note put into this row is a copy of"
                                                    onChange={(e) => this.setState(({shapes: chosen}) => ({
                                                        shapes: {...chosen, [def]: e.target.value ? JSON.parse(e.target.value) : null}
                                                    }))}>
                                                <option value="">new notes: like the one before</option>
                                                {shapes.map(({shape, label}) =>
                                                    <option key={JSON.stringify(shape)} value={JSON.stringify(shape)}>{label}</option>
                                                )}
                                            </select>
                                            }
                                        </div>
                                        {this.hasLength(piece, def)
                                            ? <div className="row-cells bars" style={{width: `${steps * CELL}px`}}
                                                   onPointerDown={(e) => this.handleRollDown(e, def, true)}
                                                   onPointerMove={(e) => this.handleRollMove(e, def, true)}
                                                   onPointerUp={() => this.handleRollUp(def, true)}
                                                   onPointerCancel={() => this.cancelRoll()}
                                                   onContextMenu={(e) => e.preventDefault()}>
                                                {box && box.def === def && this.renderBox(box)}
                                                {notes.filter((note) => note.def === def && note.target === 1).map((note) =>
                                                    <i key={note.id} className={classNames("note", "bar", {added: note.origin.added != null, selected: selected.has(note.id)})}
                                                       style={{
                                                           left: `${note.time / sixteenth * CELL}px`,
                                                           width: `${Math.max(HANDLE + 2, durationOf(note) / sixteenth * CELL)}px`
                                                       }}>
                                                        <u/>
                                                    </i>
                                                )}
                                            </div>
                                            : <div className="row-cells" style={{width: `${steps * CELL}px`}}
                                                   onPointerDown={(e) => this.handleRollDown(e, def, true)}
                                                   onPointerMove={(e) => this.handleRollMove(e, def, true)}
                                                   onPointerUp={() => this.handleRollUp(def, true)}
                                                   onPointerCancel={() => this.cancelRoll()}
                                                   onContextMenu={(e) => e.preventDefault()}>
                                                {box && box.def === def && this.renderBox(box)}
                                                {Object.keys(row).map((step) =>
                                                    <i key={step} className={classNames("note", {
                                                        added: row[step].some((note) => note.origin.added != null),
                                                        selected: row[step].some((note) => selected.has(note.id))
                                                    })}
                                                       style={{left: `${step * CELL}px`}}/>
                                                )}
                                            </div>
                                        }
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                    {this.renderNoteDials(piece, spec, notes)}
                    </div>
                </DialogContent>
                <DialogActions>
                    <Button onClick={this.props.onClose}>Done</Button>
                </DialogActions>
            </Dialog>
        );
    }

    renderRoll(piece, spec, def, title, notes, steps, shapes, isOff) {
        // A sound's row as a piano roll.
        const {low, high} = this.rollRange(piece, def);
        const keys = high - low + 1;
        const sixteenth = piece.barLength / 16;
        const mine = notes.filter((note) => note.def === def && note.target === 1);

        return (
            <div key={def} className={classNames("row", "roll", {off: isOff})} style={{height: `${keys * KEY}px`}}>
                <div className="row-head">
                    <div className="roll-title">
                        <span className={classNames("switch", {on: !isOff})} role="button"
                              title={isOff ? "This sound is off in this section. Click to switch it on." : "Click to switch this sound off in this section."}
                              onClick={() => this.toggleSound(def)}/>
                        <span className="row-name" title={title}>{title}</span>
                        <span className="roll-button on" role="button" title="Close the piano roll"
                              onClick={() => this.toggleRoll(def)}>
                            <PianoIcon style={{width: "15px", height: "15px"}}/>
                        </span>
                    </div>
                    {shapes.length > 1 &&
                    <select className="shape" value={this.state.shapes[def] ? JSON.stringify(this.state.shapes[def]) : ""}
                            title="What a note put into this roll is a copy of, but for its pitch and its length"
                            onChange={(e) => this.setState(({shapes: chosen}) => ({
                                shapes: {...chosen, [def]: e.target.value ? JSON.parse(e.target.value) : null}
                            }))}>
                        <option value="">new notes: like the one before</option>
                        {shapes.map(({shape, label}) =>
                            <option key={JSON.stringify(shape)} value={JSON.stringify(shape)}>{label}</option>
                        )}
                    </select>
                    }
                    <div className="key-names">
                        {Array.from({length: keys}, (_, i) => high - i).filter((midi) => midi % 12 === 0 || midi === high || midi === low).map((midi) =>
                            <span key={midi} style={{top: `${(high - midi) * KEY}px`}}>{midiName(midi)}</span>
                        )}
                    </div>
                </div>
                <div className="row-cells roll-cells" style={{width: `${steps * CELL}px`}}
                     onPointerDown={(e) => this.handleRollDown(e, def, false)}
                     onPointerMove={(e) => this.handleRollMove(e, def, false)}
                     onPointerUp={() => this.handleRollUp(def, false)}
                     onPointerCancel={() => this.cancelRoll()}
                     onContextMenu={(e) => e.preventDefault()}>
                    {this.state.box && this.state.box.def === def && this.renderBox(this.state.box)}
                    {Array.from({length: keys}, (_, i) => high - i).map((midi) =>
                        <b key={midi} className={classNames("key", {black: [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12), c: midi % 12 === 0})}
                           style={{top: `${(high - midi) * KEY}px`}}/>
                    )}
                    {mine.map((note) => {
                        const midi = Math.round(hzToMidi(pitchOf(piece, note)));
                        const duration = durationOf(note);
                        const width = duration != null ? Math.max(HANDLE + 2, duration / sixteenth * CELL) : CELL - 3;
                        return (
                            <i key={note.id} className={classNames("note", "bar", {added: note.origin.added != null, fixed: duration == null, selected: this.state.selected.includes(note.id)})}
                               title={midiName(midi)}
                               style={{left: `${note.time / sixteenth * CELL}px`, top: `${(high - midi) * KEY + 1}px`, width: `${width}px`}}>
                                {duration != null && <u/>}
                            </i>
                        );
                    })}
                </div>
            </div>
        );
    }

    rollRange(piece, def) {
        // The pitches a sound's roll shows: those of its notes in this section and some room either side.
        // With no notes here, the lowest octave and a half that the sound plays in the track.
        // While the roll is open it only grows, so that it does not jump about under the pointer.
        const spec = engine.getSpec(this.props.url, this.props.id);
        let low = Infinity, high = -Infinity;
        const see = (pitch) => {
            if (pitch == null) return;
            const midi = Math.round(hzToMidi(pitch));
            low = Math.min(low, midi);
            high = Math.max(high, midi);
        };

        buildNotes(piece, spec).forEach((note) => {
            if (note.def === def && note.target === 1) see(pitchOf(piece, note));
        });

        if (low === Infinity) {
            noteSources(piece).forEach(([, section]) => {
                for (const note of section.notes || []) {
                    if (note.def === def && note.target === 1) see(pitchOf(piece, note));
                }
            });
            if (low === Infinity) { low = 48; high = 48; }
            high = Math.min(high, low + 12);
        }

        if (!this.ranges) this.ranges = {};
        const range = this.ranges[def] || {low: low - 6, high: high + 6};
        range.low = Math.min(range.low, low - 2);
        range.high = Math.max(range.high, high + 2);
        this.ranges[def] = range;
        return range;
    }

    toggleRoll(def) {
        // The sound's notes anywhere in the track decide what its roll shows, so have them all read.
        const piece = engine.pieces[this.props.url];
        shapesOf(piece, def);
        if (this.ranges) delete this.ranges[def];
        this.setState(({rolls}) => ({rolls: {...rolls, [def]: !rolls[def]}}));
    }

    // ---------- the piano roll ----------

    rollDrag = null; // While a note is drawn, moved or lengthened: {def, kind, n, note, x, y, step, midi, moved}.

    rollPoint(e, def, flat) {
        // Where the pointer is on a row of bars: the place in time and, in a piano roll, the pitch.
        const piece = engine.pieces[this.props.url];
        const box = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - box.left, y = e.clientY - box.top;
        if (flat) return {x, y, step: Math.floor(x / CELL), midi: null};
        const {high} = this.rollRange(piece, def);
        return {x, y, step: Math.floor(x / CELL), midi: high - Math.floor(y / KEY)};
    }

    hasLength(piece, def) {
        // Whether a sound's notes have a length that can be set: they are held, or carry a `len`.
        if (!this.lengths) this.lengths = {};
        if (this.lengths[def] === undefined) {
            const first = this.shapeList(piece, def)[0];
            const note = first && notesOf(sourceOf(piece, first.shape[0])).find((other) => other.key === first.shape[1]);
            this.lengths[def] = !!note && durationOf(note) != null;
        }
        return this.lengths[def];
    }

    handleRollDown(e, def, flat) {
        if (e.button !== 0 && e.button !== 2) return;
        const {url, id} = this.props;
        const piece = engine.pieces[url];
        const spec = engine.getSpec(url, id);
        if ((spec.off || []).includes(def)) return;

        const steps = Math.round(spec.bars * 16);
        const sixteenth = piece.barLength / 16;
        const point = this.rollPoint(e, def, flat);
        if (point.step < 0 || point.step >= steps) return;

        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch (error) {
            // Not every pointer can be captured: the drag then ends where the pointer leaves the roll.
        }

        const hit = this.hitAt(def, flat, point);

        // The right button takes notes out: the one pressed, and any passed over while it is held.
        if (e.button === 2) {
            if (hit) this.removeNotes([hit]);
            this.rollDrag = {def, flat, kind: "erase", note: null, moved: true};
            return;
        }

        if (hit) {
            const duration = durationOf(hit);
            const right = hit.time / sixteenth * CELL + (duration != null ? Math.max(HANDLE + 2, duration / sixteenth * CELL) : CELL - 3);
            this.rollDrag = {
                def, flat, note: hit, n: null, moved: false, x: point.x, y: point.y,
                extend: e.shiftKey || e.ctrlKey || e.metaKey,
                kind: duration != null && point.x >= right - HANDLE ? "length" : "move",
                step: hit.time / sixteenth, midi: flat ? null : Math.round(hzToMidi(pitchOf(piece, hit))),
            };
            return;
        }

        // Shift on an empty place: drag a box round the notes to select.
        if (e.shiftKey) {
            this.rollDrag = {def, flat, kind: "box", note: null, moved: false, x: point.x, y: point.y};
            return;
        }

        // An empty place in the row of a sound whose notes have no length (a kick, a snare): put a note in,
        // and one more at every place passed while the button is held. Those put in are selected.
        if (flat && !this.hasLength(piece, def)) {
            const n = this.setStep(def, point.step, true);
            this.setState({selected: n != null ? [`added:${n}`] : []});
            this.rollDrag = {def, flat, kind: "paint", note: null, moved: true, last: point.step, painted: n != null ? [`added:${n}`] : []};
            return;
        }

        // An empty place: put a note in at this pitch, select it, and go on to draw its length.
        const shape = this.shapeFor(def, point.step);
        if (!shape) return;
        const added = spec.added || [];
        const n = this.nextNumber(added);
        const note = {n, def, step: point.step, shape};
        if (!flat) note.pitch = midiToHz(point.midi);
        this.change({added: added.concat(note)});
        this.setState({selected: [`added:${n}`]});
        this.rollDrag = {def, flat, note: null, n, moved: true, x: point.x, y: point.y, kind: "length", step: point.step, midi: point.midi};
    }

    hitAt(def, flat, point) {
        // The note of a sound under a point of its row, if there is one: the last drawn is on top.
        const {url, id} = this.props;
        const piece = engine.pieces[url];
        const sixteenth = piece.barLength / 16;
        return buildNotes(piece, engine.getSpec(url, id)).filter((note) => {
            if (note.def !== def || note.target !== 1) return false;
            const duration = durationOf(note);
            const left = note.time / sixteenth * CELL;
            const width = duration != null ? Math.max(HANDLE + 2, duration / sixteenth * CELL) : CELL - 3;
            // A note with no length fills its place in the row: anywhere in the place is on it.
            if (flat && duration == null) return Math.round(note.time / sixteenth) === point.step;
            const sameKey = flat || Math.round(hzToMidi(pitchOf(piece, note))) === point.midi;
            return sameKey && point.x >= left && point.x <= left + width;
        }).pop();
    }

    cancelRoll() {
        this.rollDrag = null;
        if (this.state.box) this.setState({box: null});
    }

    renderBox(box) {
        return <em className="select-box" style={{
            left: `${Math.min(box.x0, box.x1)}px`, top: `${Math.min(box.y0, box.y1)}px`,
            width: `${Math.abs(box.x1 - box.x0)}px`, height: `${Math.abs(box.y1 - box.y0)}px`
        }}/>;
    }

    handleRollMove(e, def, flat) {
        const drag = this.rollDrag;
        if (!drag || drag.def !== def) return;
        const {url, id} = this.props;
        const piece = engine.pieces[url];
        const sixteenth = piece.barLength / 16;
        const point = this.rollPoint(e, def, flat);

        if (drag.kind === "erase") {
            const hit = this.hitAt(def, flat, point);
            if (hit) this.removeNotes([hit]);
            return;
        }

        if (drag.kind === "paint") {
            if (point.step === drag.last) return;
            // Every place passed over, in case the pointer moved faster than one place at a time.
            const by = point.step > drag.last ? 1 : -1;
            for (let at = drag.last + by; at !== point.step + by; at += by) {
                const n = this.setStep(def, at, true);
                if (n != null) drag.painted.push(`added:${n}`);
            }
            drag.last = point.step;
            this.setState({selected: drag.painted.slice()});
            return;
        }

        if (drag.kind === "box") {
            drag.moved = true;
            this.setState({box: {def, x0: drag.x, y0: flat ? 0 : drag.y, x1: point.x, y1: flat ? 24 : point.y}});
            return;
        }

        if (drag.kind === "move") {
            const bySteps = Math.round((point.x - drag.x) / CELL);
            const byKeys = flat ? 0 : -Math.round((point.y - drag.y) / KEY);
            if (bySteps === 0 && byKeys === 0 && !drag.moved) return;

            // A note that is one of several selected takes the others with it.
            if (!drag.items) {
                const chosen = this.selectedNotes();
                const together = chosen.length > 1 && chosen.some((note) => note.id === drag.note.id);
                const notes = together ? chosen : [drag.note];
                drag.items = this.ownNotes(notes);
                drag.items.forEach((item, i) => item.main = notes[i].id === drag.note.id);
                if (!together) this.setState({selected: [`added:${drag.items[0].n}`]});
            }
            if (byKeys !== 0) drag.pitched = true;

            const steps = Math.round(engine.getSpec(url, id).bars * 16);
            const changes = {};
            for (const item of drag.items) {
                // A note that is moved in time lands on a sixteenth; one moved only in pitch stays where it was.
                const fields = {step: bySteps === 0 ? item.step : Math.min(steps - 1, Math.max(0, Math.round(item.step) + bySteps))};
                if (item.midi != null && (drag.pitched || (item.main && !flat))) fields.pitch = midiToHz(item.midi + byKeys);
                changes[item.n] = fields;
            }
            this.changeNotes(changes);
            drag.moved = true;
            return;
        }

        // Its length: to the end of the sixteenth the pointer is in, and at least one.
        const end = Math.max(Math.floor(drag.step) + 1, Math.floor(point.x / CELL) + 1);
        const length = (end - drag.step) * sixteenth;
        if (drag.length === length) return;

        // A note that is one of several selected has the others lengthened or shortened by as much.
        if (!drag.lengths) {
            if (!drag.note) {
                drag.lengths = [{n: drag.n, len: null, main: true}];
            } else {
                const chosen = this.selectedNotes();
                const together = chosen.length > 1 && chosen.some((note) => note.id === drag.note.id);
                const notes = together ? chosen.filter((note) => durationOf(note) != null) : [drag.note];
                const items = this.ownNotes(notes);
                drag.lengths = items.map((item, i) => ({n: item.n, len: durationOf(notes[i]), main: notes[i].id === drag.note.id}));
                drag.n = drag.lengths.find((item) => item.main).n;
                if (!together) this.setState({selected: [`added:${drag.n}`]});
            }
        }

        const held = drag.note ? drag.note.release != null : this.isHeld(def);
        const mainLength = held ? length : length - sixteenth * (1 - GAP);
        const main = drag.lengths.find((item) => item.main);
        const by = main.len != null ? mainLength - main.len : 0;
        const changes = {};
        drag.lengths.forEach((item) => {
            changes[item.n] = {len: item.main ? mainLength : Math.max(sixteenth / 2, item.len + by)};
        });
        this.changeNotes(changes);
        drag.length = length;
        drag.moved = true;
    }

    handleRollUp(def, flat) {
        const drag = this.rollDrag;
        this.rollDrag = null;
        if (!drag) return;

        if (drag.kind === "box") {
            // Every note of the row that the box touches joins what is selected.
            const box = this.state.box;
            if (!box) return;
            const piece = engine.pieces[this.props.url];
            const sixteenth = piece.barLength / 16;
            const [left, right] = [Math.min(box.x0, box.x1), Math.max(box.x0, box.x1)];
            const [top, bottom] = [Math.min(box.y0, box.y1), Math.max(box.y0, box.y1)];
            const high = flat ? 0 : this.rollRange(piece, def).high;
            const inside = buildNotes(piece, engine.getSpec(this.props.url, this.props.id)).filter((note) => {
                if (note.def !== def || note.target !== 1) return false;
                const duration = durationOf(note);
                const from = note.time / sixteenth * CELL;
                const to = from + (duration != null ? Math.max(HANDLE + 2, duration / sixteenth * CELL) : CELL - 3);
                if (to < left || from > right) return false;
                if (flat) return true;
                const y = (high - Math.round(hzToMidi(pitchOf(piece, note)))) * KEY;
                return y + KEY > top && y < bottom;
            }).map((note) => note.id);
            this.setState(({selected}) => ({box: null, selected: [...new Set(selected.concat(inside))]}));
            return;
        }

        if (drag.moved || !drag.note) return;

        // A press on a note without dragging selects it: alone, or with shift as one more or one fewer.
        const noteId = drag.note.id;
        this.setState(({selected}) => ({
            selected: !drag.extend ? [noteId]
                : selected.includes(noteId) ? selected.filter((other) => other !== noteId) : selected.concat(noteId)
        }));
    }

    // ---------- the notes that are selected ----------

    selectedNotes() {
        const {url, id} = this.props;
        const chosen = new Set(this.state.selected);
        return buildNotes(engine.pieces[url], engine.getSpec(url, id)).filter((note) => note.target === 1 && chosen.has(note.id));
    }

    removeNotes(notes) {
        // Take notes out. Those of the section this one started from are listed as removed; those that were
        // put in are forgotten.
        if (notes.length === 0) return;
        const spec = engine.getSpec(this.props.url, this.props.id);
        const removed = (spec.removed || []).slice();
        const gone = new Set();
        const ids = new Set();
        for (const note of notes) {
            ids.add(note.id);
            if (note.origin.added != null) gone.add(note.origin.added);
            else if (note.origin.key) removed.push(note.origin.key);
        }
        this.change({removed, added: (spec.added || []).filter((_, i) => !gone.has(i))});
        this.setState(({selected}) => ({selected: selected.filter((other) => !ids.has(other))}));
    }

    ownNotes(notes) {
        // Make notes the listener's own, so that they can be changed: [{n, step, midi}, ...], in the same order.
        // A note of the section this one started from is taken out and put back in as one of the listener's.
        // Those that are selected stay selected under their new names.
        const {url, id} = this.props;
        const piece = engine.pieces[url];
        const spec = engine.getSpec(url, id);
        const sixteenth = piece.barLength / 16;
        const added = (spec.added || []).slice();
        const removed = (spec.removed || []).slice();
        const renamed = {};
        let changed = false;

        const items = notes.map((note) => {
            let n;
            if (note.origin.added != null) {
                if (added[note.origin.added].n == null) {
                    added[note.origin.added] = {...added[note.origin.added], n: this.nextNumber(added)};
                    changed = true;
                }
                n = added[note.origin.added].n;
            } else {
                n = this.nextNumber(added);
                removed.push(note.origin.key);
                // To the grid if it is within a hair of it: a time in seconds does not divide exactly.
                added.push({n, def: note.def, step: Math.round(note.time / sixteenth * 1e6) / 1e6, shape: note.shape});
                changed = true;
            }
            if (note.id !== `added:${n}`) renamed[note.id] = `added:${n}`;
            const pitch = pitchOf(piece, note);
            return {n, step: note.time / sixteenth, midi: pitch != null ? Math.round(hzToMidi(pitch)) : null};
        });

        if (changed) this.change({removed, added});
        if (Object.keys(renamed).length > 0) {
            this.setState(({selected}) => ({selected: selected.map((other) => renamed[other] || other)}));
        }
        return items;
    }

    changeNotes(changes) {
        // Change notes the listener has put in: {n: fields}, or {n: (note) => fields}.
        const spec = engine.getSpec(this.props.url, this.props.id);
        this.change({
            added: (spec.added || []).map((note) => {
                const fields = note.n != null ? changes[note.n] : null;
                if (!fields) return note;
                return {...note, ...(typeof fields === "function" ? fields(note) : fields)};
            })
        });
    }

    handleKey = (e) => {
        // Space starts and stops the section, as the Hear it button does. Delete takes out the notes that are
        // selected, and Escape lets them go. Not while typing in a box, where the keys have their own work.
        if (!e.target || !e.target.closest || e.target.closest("input, select, textarea")) return;

        if (e.key === " " && !e.ctrlKey && !e.altKey && !e.metaKey) {
            if (!e.repeat) {
                const hearing = this.props.active && engine.playing && engine.playingSource === this.props.id;
                if (hearing) this.props.onStop(); else this.props.onHear();
            }
            this.spaceHandled = true;
            e.preventDefault();
            e.stopPropagation();
            return;
        }

        // Nor with a dial in hand: Delete there puts the dial back, and the arrows turn it.
        if (e.target.closest("[role=slider]")) return;

        // Ctrl+A selects every note of the sounds that have notes selected, or every note if none has.
        if (e.key.toLowerCase() === "a" && (e.ctrlKey || e.metaKey) && !e.altKey) {
            const {url, id} = this.props;
            const defs = new Set(this.selectedNotes().map((note) => note.def));
            this.setState({
                selected: buildNotes(engine.pieces[url], engine.getSpec(url, id))
                    .filter((note) => note.target === 1 && (defs.size === 0 || defs.has(note.def)))
                    .map((note) => note.id)
            });
            e.preventDefault();
            e.stopPropagation();
            return;
        }

        if (this.state.selected.length === 0 || e.ctrlKey || e.metaKey || e.altKey) return;

        // The arrows move the notes that are selected: a sixteenth left or right, a semitone up or down.
        // With shift, a beat or an octave.
        const arrows = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1]};
        if (arrows[e.key]) {
            const [bySteps, byKeys] = arrows[e.key];
            this.nudge(bySteps * (e.shiftKey ? 4 : 1), byKeys * (e.shiftKey ? 12 : 1));
            e.preventDefault();
            e.stopPropagation();
            return;
        }

        if (e.key === "Delete" || e.key === "Backspace") this.removeNotes(this.selectedNotes());
        else if (e.key === "Escape") this.setState({selected: []});
        else return;

        e.preventDefault();
        e.stopPropagation();
    };

    nudge(bySteps, byKeys) {
        // Move the selected notes in time or in pitch. All of them stay inside the section, or none moves.
        const {url, id} = this.props;
        const notes = this.selectedNotes();
        const steps = Math.round(engine.getSpec(url, id).bars * 16);
        const sixteenth = engine.pieces[url].barLength / 16;
        if (notes.length === 0) return;
        if (notes.some((note) => note.time / sixteenth + bySteps < 0 || note.time / sixteenth + bySteps > steps - 1)) return;

        const items = this.ownNotes(notes);
        const changes = {};
        items.forEach((item) => {
            const fields = {};
            if (bySteps !== 0) fields.step = item.step + bySteps;
            if (byKeys !== 0 && item.midi != null) fields.pitch = midiToHz(item.midi + byKeys);
            changes[item.n] = fields;
        });
        this.changeNotes(changes);
    }

    handleKeyUp = (e) => {
        // A button that has the focus is pressed when space is let go: not when space was for the section.
        if (e.key === " " && this.spaceHandled) {
            this.spaceHandled = false;
            e.preventDefault();
        }
    };

    // ---------- the dials of the notes that are selected ----------

    renderNoteDials(piece, spec, notes) {
        // Each note carries its own values for some of its sound's controls. With notes of one sound selected,
        // those values are on dials, and a dial that is turned sets it for every one of them.
        const chosen = new Set(this.state.selected);
        const mine = notes.filter((note) => note.target === 1 && chosen.has(note.id));
        // The panel is always there, so that the grid does not move when a note is selected.
        if (mine.length === 0) {
            return (
                <div className="note-dials">
                    <span className="note-dials-title">Notes</span>
                    <span className="dim">Select a note to set the values it carries.</span>
                </div>
            );
        }

        const defs = [...new Set(mine.map((note) => note.def))];
        const titles = {};
        piece.controls.forEach(([def, title]) => titles[def] = title);
        const count = `${mine.length} ${mine.length === 1 ? "note" : "notes"}`;

        if (defs.length > 1) {
            return (
                <div className="note-dials">
                    <span className="note-dials-title">{count} of {defs.length} sounds</span>
                    <span className="dim">They can be moved and taken out together. Select notes of one sound to set their dials.</span>
                </div>
            );
        }

        const def = defs[0];
        const first = mine[0];
        const pitch = pitchControls(piece, def);
        const controls = Object.keys(first.args).filter((control) => typeof first.args[control] === "number"
            && !["out", "len", "gate"].includes(control) && !(pitch && pitch[0] === control));
        const own = first.origin.added != null ? ((spec.added || [])[first.origin.added].args || {}) : {};
        const overruled = controls.filter((control) => engine.getControl(this.props.url, def, control) != null);

        return (
            <div className="note-dials">
                <span className="note-dials-title">{count} of {titles[def] || def}</span>
                {controls.length === 0 &&
                <span className="dim">These notes carry no settings of their own.</span>
                }
                <div className="knobs noselect">
                    {controls.map((control) => {
                        const [min, max] = this.noteRange(piece, def, control);
                        const value = first.args[control];
                        return (
                            <Knob key={control} label={control} size={40} min={Math.min(min, value)} max={Math.max(max, value)}
                                  value={own[control] != null ? value : null} rest={value}
                                  text={this.formatValue(value)}
                                  title={own[control] != null ? "Set for the selected notes. A double click puts it back." : "As the note was written. Turn it to set it for the selected notes."}
                                  onChange={(to) => this.setNoteArg(def, control, to)}
                                  onReset={() => this.clearNoteArg(def, control)}/>
                        );
                    })}
                </div>
                {overruled.length > 0 &&
                <span className="dim">
                    The sound's own dial for {overruled.join(", ")} is turned, and sets every note: put it back to hear {overruled.length === 1 ? "this one" : "these"}.
                </span>
                }
            </div>
        );
    }

    formatValue(value) {
        const size = Math.abs(value);
        return size >= 100 ? value.toFixed(0) : size >= 10 ? value.toFixed(1) : value.toFixed(2);
    }

    noteRange(piece, def, control) {
        // How far a note's dial goes: as far as the sound's own dial for the control, if it has one;
        // or else somewhat past the values the track's notes have for it.
        if (!this.noteRanges) this.noteRanges = {};
        const key = `${def} ${control}`;
        if (!this.noteRanges[key]) {
            const sound = piece.controls.find(([name]) => name === def);
            const slider = sound && sound[2].find(([name]) => name === control);
            let low = Infinity, high = -Infinity;
            noteSources(piece).forEach(([, section]) => {
                for (const note of notesOf(section)) {
                    if (note.def !== def || note.target !== 1 || typeof note.args[control] !== "number") continue;
                    low = Math.min(low, note.args[control]);
                    high = Math.max(high, note.args[control]);
                }
            });

            if (slider) {
                this.noteRanges[key] = [Math.min(slider[1], low), Math.max(slider[2], high)];
            } else if (low === high) {
                this.noteRanges[key] = low === 0 ? [0, 1] : low > 0 ? [0, low * 2] : [low * 2, 0];
            } else {
                const room = (high - low) * 0.25;
                this.noteRanges[key] = [low >= 0 ? Math.max(0, low - room) : low - room, high + room];
            }
        }
        return this.noteRanges[key];
    }

    setNoteArg(def, control, value) {
        const items = this.ownNotes(this.selectedNotes().filter((note) => note.def === def));
        const changes = {};
        items.forEach((item) => changes[item.n] = (note) => ({args: {...(note.args || {}), [control]: value}}));
        this.changeNotes(changes);
    }

    clearNoteArg(def, control) {
        // Put a control of the selected notes back to what the notes they copy have.
        const spec = engine.getSpec(this.props.url, this.props.id);
        const changes = {};
        this.selectedNotes().forEach((note) => {
            const added = note.def === def && note.origin.added != null ? (spec.added || [])[note.origin.added] : null;
            if (!added || added.n == null || !added.args || added.args[control] == null) return;
            changes[added.n] = (other) => {
                const args = {...other.args};
                delete args[control];
                return {args};
            };
        });
        if (Object.keys(changes).length > 0) this.changeNotes(changes);
    }

    // ---------- the length of the section ----------

    typeBars(text) {
        // What is typed is taken up a little after the typing stops, so that 12 is not first 1.
        this.setState({barsText: text});
        clearTimeout(this.barsTimer);
        this.barsTimer = setTimeout(() => this.takeBars(), 600);
    }

    takeBars() {
        clearTimeout(this.barsTimer);
        const text = this.state.barsText;
        if (text == null) return;
        const bars = Math.round(Number(text) * 16) / 16; // To the sixteenth note.
        if (Number.isFinite(bars) && bars >= 1 / 16 && bars <= MOST_BARS) this.change({bars});
        this.setState({barsText: null});
    }

    isHeld(def) {
        // Whether a sound's notes are held until they are let go, and not given a length when they start.
        const piece = engine.pieces[this.props.url];
        for (const [, section] of noteSources(piece)) {
            const note = notesOf(section).find((other) => other.def === def && other.target === 1);
            if (note) return note.release != null;
        }
        return false;
    }

    nextNumber(added) {
        return added.reduce((most, note) => Math.max(most, note.n != null ? note.n : 0), 0) + 1;
    }

    shapeFor(def, step) {
        // What a new note is a copy of: the note chosen for the row, or else the sound's nearest note before
        // this place in the section, or its first anywhere in the track.
        if (this.state.shapes[def]) return this.state.shapes[def];
        const {row, piece} = this.rowOf(def);
        const places = Object.keys(row).map(Number).sort((a, b) => a - b);
        const before = places.filter((other) => other < step).pop();
        if (before != null) return row[before][0].shape;
        if (places.length > 0) return row[places[0]][0].shape;
        const first = this.shapeList(piece, def)[0];
        return first ? first.shape : null;
    }

    componentDidMount() {
        this.off = engine.on(() => this.forceUpdate());
        document.addEventListener("keydown", this.handleKey, true);
        document.addEventListener("keyup", this.handleKeyUp, true);
        this.drawHead();
    }

    componentWillUnmount() {
        this.off();
        document.removeEventListener("keydown", this.handleKey, true);
        document.removeEventListener("keyup", this.handleKeyUp, true);
        clearTimeout(this.barsTimer);
        cancelAnimationFrame(this.frame);
    }

    sounds(piece) {
        // The sounds that play notes, by the names the track gives them, in its order.
        const titles = {};
        piece.controls.forEach(([def, title]) => titles[def] = title);
        const defs = [];
        piece.controls.forEach(([def]) => {
            if (engine.hasMix(piece, def)) defs.push(def);
        });
        piece.channels.forEach(([def]) => {
            if (!defs.includes(def)) defs.push(def);
        });
        return defs.map((def) => [def, titles[def] || def]);
    }

    shapeList(piece, def) {
        if (!this.shapeLists[def]) this.shapeLists[def] = shapesOf(piece, def).slice(0, 60);
        return this.shapeLists[def];
    }

    change(changes) {
        engine.changeSection(this.props.url, this.props.id, changes);
    }

    toggleSound(def) {
        const spec = engine.getSpec(this.props.url, this.props.id);
        const off = (spec.off || []).filter((other) => other !== def);
        if (off.length === (spec.off || []).length) off.push(def);
        this.change({off});
    }

    rowOf(def) {
        // The notes of a sound in the section as it is now, by the sixteenth they start nearest to.
        const {url, id} = this.props;
        const piece = engine.pieces[url];
        const spec = engine.getSpec(url, id);
        const steps = Math.round(spec.bars * 16);
        const sixteenth = piece.barLength / 16;
        const row = {};
        for (const note of buildNotes(piece, spec)) {
            if (note.def !== def || note.target !== 1) continue;
            const step = Math.min(steps - 1, Math.round(note.time / sixteenth));
            (row[step] = row[step] || []).push(note);
        }
        return {row, steps, spec, piece};
    }

    setStep(def, step, adding) {
        // Put a note in at a place if it is empty (answering its number), or take out the notes that start there.
        const {row, steps, spec, piece} = this.rowOf(def);
        if (step < 0 || step >= steps) return;

        if (!adding) {
            if (!row[step]) return;
            // Those of the base are listed as removed, and those that were put in are forgotten.
            const removed = (spec.removed || []).slice();
            const gone = new Set();
            for (const note of row[step]) {
                if (note.origin.added != null) gone.add(note.origin.added);
                else if (note.origin.key) removed.push(note.origin.key);
            }
            this.change({removed, added: (spec.added || []).filter((_, i) => !gone.has(i))});
            const ids = row[step].map((note) => note.id);
            if (this.state.selected.some((other) => ids.includes(other))) {
                this.setState(({selected}) => ({selected: selected.filter((other) => !ids.includes(other))}));
            }
            return;
        }

        if (row[step]) return;

        const shape = this.shapeFor(def, step);
        if (!shape) return;

        const added = spec.added || [];
        const n = this.nextNumber(added);
        this.change({added: added.concat({n, def, step, shape})});
        return n;
    }

    drawHead() {
        // A line across the grid where the section is, while it is the one sounding.
        this.frame = requestAnimationFrame(() => this.drawHead());
        const head = this.headRef.current;
        if (!head) return;

        const position = this.props.active && engine.playing ? engine.position() : null;
        const piece = engine.pieces[this.props.url];
        if (!position || position.source !== this.props.id || !piece) {
            head.style.display = "none";
            return;
        }

        const inSection = position.time - position.before;
        head.style.display = "block";
        head.style.left = `${230 + inSection / (piece.barLength / 16) * CELL}px`;
    }
}

export default SectionEditor;
