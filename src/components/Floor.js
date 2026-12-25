import React from "react";
import * as PropTypes from "prop-types";
import desk from "../desk";
import {personName} from "../functions";
import {REACTIONS, BUBBLE_MS} from "../rooms";

const HEIGHT = 280;
const DESK_ROOM = 64; // The top of the floor, where the desk is.
const CELL_W = 46;
const CELL_H = 42;
const REACT_EVERY_MS = 1600; // The server passes on one reaction from each person in about this long.

// The floor of a room, seen from above. Everyone in it is the same small figure, in colours of their own;
// whoever is mixing is told apart only by standing at the desk. The figures move to the music as this
// browser plays it, so nothing about their moving is sent. What someone says, from a few fixed things, is in
// a bubble over their figure for a few seconds. There are no names on the floor: one is shown for the figure
// under the pointer, if that person has a public profile.
export default class Floor extends React.Component {

    static propTypes = {
        room: PropTypes.object.isRequired, // What this window is doing in the room (see rooms.js): it has the `floor`.
    };

    canvas = React.createRef();
    cells = new Map(); // Person id to the place they stand.
    cols = 0;
    pointer = null;
    still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    state = {
        waitUntil: 0, // Until when the reactions cannot be pressed again.
    };

    render() {
        const {room} = this.props;
        const here = room.floor.people.size;
        const all = room.listeners + ([...room.floor.people.values()].some((person) => person.dj) ? 1 : 0);
        const waiting = Date.now() < this.state.waitUntil;

        return (
            <div className="room-floor">
                <canvas ref={this.canvas} style={{height: `${HEIGHT}px`}}
                        onPointerMove={(e) => {
                            const box = e.currentTarget.getBoundingClientRect();
                            this.pointer = {x: e.clientX - box.left, y: e.clientY - box.top};
                        }}
                        onPointerLeave={() => { this.pointer = null; }}/>
                <div className="room-floor-foot noselect">
                    <div className="reactions">
                        {REACTIONS.map((reaction) => (
                            <button key={reaction.key} disabled={waiting} onClick={() => this.say(reaction.key)}>
                                {reaction.words}
                            </button>
                        ))}
                    </div>
                    <div className="room-floor-count">
                        {all} here{all > here ? `, ${here} shown` : ""}
                    </div>
                </div>
            </div>
        );
    }

    componentDidMount() {
        this.frame = requestAnimationFrame(this.draw);
    }

    componentWillUnmount() {
        cancelAnimationFrame(this.frame);
        clearTimeout(this.timer);
    }

    say(key) {
        this.props.room.react(key);
        this.setState({waitUntil: Date.now() + REACT_EVERY_MS});
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.forceUpdate(), REACT_EVERY_MS + 20);
    }

    // ---------- where each stands ----------

    place(people, width) {
        // Each person keeps the place they are given, for as long as they stay. Places are a grid, filled
        // from the front of the desk outwards, so that a few people stand together and not scattered.
        const cols = Math.max(1, Math.floor(width / CELL_W));
        const rows = Math.max(1, Math.floor((HEIGHT - DESK_ROOM - 8) / CELL_H));
        if (cols !== this.cols) {
            this.cols = cols;
            this.cells.clear();
            const centre = (cols - 1) / 2;
            this.order = [];
            for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) this.order.push({row, col});
            this.order.sort((one, other) =>
                Math.hypot((one.col - centre) * 0.8, one.row) - Math.hypot((other.col - centre) * 0.8, other.row));
        }

        for (const id of [...this.cells.keys()]) if (!people.has(id)) this.cells.delete(id);
        const taken = new Set(this.cells.values());
        for (const person of people.values()) {
            if (person.dj || this.cells.has(person.id)) continue;
            const among = Math.min(this.order.length, Math.max(10, taken.size * 2 + 6));
            let at = ((person.seed ^ (person.id * 2654435761)) >>> 0) % among;
            for (let tries = 0; tries < this.order.length && taken.has(this.order[at]); tries++) at = (at + 1) % this.order.length;
            if (taken.has(this.order[at])) continue; // The floor is full.
            taken.add(this.order[at]);
            this.cells.set(person.id, this.order[at]);
        }

        const left = (width - cols * CELL_W) / 2;
        return (person) => {
            if (person.dj) return {x: width / 2, y: 20};
            const cell = this.cells.get(person.id);
            if (!cell) return null;
            const jitter = (n) => (((person.seed >>> n) & 15) / 15 - 0.5) * 12;
            return {x: left + (cell.col + 0.5) * CELL_W + jitter(4), y: DESK_ROOM + (cell.row + 0.5) * CELL_H + jitter(8)};
        };
    }

    // ---------- drawing ----------

    beat() {
        // How far through a beat the music is, as this browser plays it: 0 on the beat. Null if nothing plays.
        const deck = desk.liveDeck;
        if (this.still || !deck.playing || !deck.piece || !deck.osc) return null;
        const beat = deck.piece.barLength / 4 / deck.rate;
        const beats = (deck.now() - deck.t0) / beat;
        return {phase: beats - Math.floor(beats), count: Math.floor(beats)};
    }

    draw = () => {
        this.frame = requestAnimationFrame(this.draw);
        const canvas = this.canvas.current;
        if (!canvas) return;
        const width = canvas.clientWidth;
        if (!width) return;
        const ratio = window.devicePixelRatio || 1;
        if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(HEIGHT * ratio)) {
            canvas.width = Math.round(width * ratio);
            canvas.height = Math.round(HEIGHT * ratio);
        }

        const style = getComputedStyle(canvas);
        const colour = (name, otherwise) => style.getPropertyValue(name).trim() || otherwise;
        const [text, line, panel] = [colour("--text-strong", "#fff"), colour("--line-strong", "#555"), colour("--raised", "#222")];
        const g = canvas.getContext("2d");
        g.setTransform(ratio, 0, 0, ratio, 0, 0);
        g.clearRect(0, 0, width, HEIGHT);

        const floor = this.props.room.floor;
        const where = this.place(floor.people, width);
        const beat = this.beat();
        const now = performance.now();

        // The desk: a table with two decks on it, and nothing more.
        g.fillStyle = panel;
        g.strokeStyle = line;
        g.lineWidth = 1.5;
        this.box(g, width / 2 - 38, 34, 76, 16, 4);
        g.fill();
        g.stroke();
        for (const x of [-20, 20]) {
            g.beginPath();
            g.arc(width / 2 + x, 42, 4.5, 0, Math.PI * 2);
            g.stroke();
        }

        let under = null;
        const places = new Map();
        for (const person of floor.people.values()) {
            const at = where(person);
            if (!at) continue;
            places.set(person.id, at);
            this.figure(g, person, at, beat, person.id === floor.me ? text : null);
            if (this.pointer && Math.hypot(this.pointer.x - at.x, this.pointer.y - at.y) < 15) under = {person, at};
        }

        // What has just been said, over whoever said it.
        g.font = "600 11px sans-serif";
        g.textBaseline = "middle";
        g.textAlign = "center";
        const drawn = []; // Bubbles already drawn this time: one that would cover another goes above it.
        for (const said of floor.said) {
            const at = places.get(said.id);
            const age = now - said.at;
            const reaction = REACTIONS.find((other) => other.key === said.key);
            if (!at || !reaction || age > BUBBLE_MS) continue;
            g.globalAlpha = Math.min(1, age / 120, (BUBBLE_MS - age) / 400);
            const w = g.measureText(reaction.words).width + 14;
            const x = Math.min(Math.max(at.x, w / 2 + 2), width - w / 2 - 2);
            let y = Math.max(at.y - 24, 11);
            for (let tries = 0; tries < 4 && drawn.some((other) => Math.abs(other.x - x) < (other.w + w) / 2 + 2 && Math.abs(other.y - y) < 19); tries++) {
                y = y - 20 < 11 ? y + 40 : y - 20;
            }
            drawn.push({x, y, w});
            g.fillStyle = text;
            this.box(g, x - w / 2, y - 9, w, 18, 9);
            g.fill();
            g.beginPath(); // The bubble's tail.
            g.moveTo(x - 3, y + 8);
            g.lineTo(x + 3, y + 8);
            g.lineTo(x, y + 13);
            g.fill();
            g.fillStyle = "#000";
            g.fillText(reaction.words, x, y + 0.5);
        }
        g.globalAlpha = 1;

        // What was said by people who are not shown: counted, at the foot.
        const counts = {};
        floor.more.forEach((more) => { if (now - more.at < BUBBLE_MS) counts[more.key] = (counts[more.key] || 0) + more.count; });
        const others = REACTIONS.filter((reaction) => counts[reaction.key]).map((reaction) => `${reaction.words} \u00d7${counts[reaction.key]}`);
        if (others.length) {
            g.fillStyle = text;
            g.fillText(others.join("   "), width / 2, HEIGHT - 10);
        }

        // The name of whoever is under the pointer, if they have one to show.
        if (under && under.person.handle) {
            const name = personName(under.person);
            const w = g.measureText(name).width + 12;
            const x = Math.min(Math.max(under.at.x, w / 2 + 2), width - w / 2 - 2);
            g.fillStyle = panel;
            g.strokeStyle = line;
            this.box(g, x - w / 2, under.at.y + 14, w, 18, 4);
            g.fill();
            g.stroke();
            g.fillStyle = text;
            g.fillText(name, x, under.at.y + 23.5);
        }
    };

    figure(g, person, at, beat, ring) {
        // Seen from above: shoulders and a head. Two colours, from the person's seed.
        const seed = person.seed >>> 0;
        const hue = seed % 360;
        const other = (hue + 40 + ((seed >>> 9) % 200)) % 360;
        // On each beat the figure dips and comes back; each sways a little in its own time.
        const pulse = beat ? Math.exp(-beat.phase * 4.5) : 0;
        const half = ((seed >>> 16) & 1) ? 2 : 1; // Some move on every beat, some on every other.
        const side = beat ? Math.sin((beat.count + beat.phase) * Math.PI / half + (seed & 7)) : 0;
        const strength = 0.6 + ((seed >>> 20) & 7) / 14;

        g.save();
        g.translate(at.x + side * 1.6 * strength, at.y);
        g.rotate(side * 0.12 * strength);
        g.fillStyle = `hsl(${hue}, 42%, 42%)`;
        g.beginPath();
        g.ellipse(0, 0, 11 + pulse * 1.2 * strength, 6.2 - pulse * 0.6 * strength, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = `hsl(${other}, 38%, 68%)`;
        g.beginPath();
        g.arc(0, -1 + pulse * 2.4 * strength, 5.4, 0, Math.PI * 2);
        g.fill();
        if (ring) {
            // The one who is looking has a thin ring, to find themselves by.
            g.strokeStyle = ring;
            g.lineWidth = 1;
            g.beginPath();
            g.ellipse(0, 0, 15, 10.5, 0, 0, Math.PI * 2);
            g.stroke();
        }
        g.restore();
    }

    box(g, x, y, w, h, r) {
        g.beginPath();
        g.moveTo(x + r, y);
        g.arcTo(x + w, y, x + w, y + h, r);
        g.arcTo(x + w, y + h, x, y + h, r);
        g.arcTo(x, y + h, x, y, r);
        g.arcTo(x, y, x + w, y, r);
        g.closePath();
    }
}
