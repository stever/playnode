import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import classNames from "classnames";
import desk from "../desk";
import {decks, startFrom} from "../engine";
import {loadPlaylist, playTrack} from "../redux/actions/track";
import {getFormattedTrackTime} from "../functions";
import {PlayState} from "../PlayState";

// The track in the player from end to end, along the top of the bar. There is no recording to draw a
// waveform from, so it is drawn from the notes: a column for each bar, taller where more is played, with a
// gap where each section starts. What has been played is lit. A press goes to that bar.
// Before anything has been played it shows the first track on the page, and a press starts that track there.
const STEPS = 4; // Columns to a bar: one for each beat.

class SeekBar extends React.Component {

    static propTypes = {
        trackContext: PropTypes.object, // Redux track state - may be null
        playState: PropTypes.string.isRequired, // Redux track state
        pageTracks: PropTypes.array.isRequired, // Redux track state
        onLoadPlaylist: PropTypes.func.isRequired, // Redux track action
        onPlayTrack: PropTypes.func.isRequired, // Redux track action
        windowWidth: PropTypes.number.isRequired, // Redux window state
    };

    state = {
        hover: null, // {x, time, name}: what is under the pointer.
    };

    ref = React.createRef();
    canvas = React.createRef();
    shape = null; // The columns, and what they were made from.
    dragging = false;

    render() {
        const {hover} = this.state;
        const canSeek = this.canSeek();

        return (
            <div className={classNames("seek-bar noselect", {"can-seek": canSeek})} ref={this.ref}
                 onPointerDown={(e) => this.handleDown(e)}
                 onPointerMove={(e) => this.handleMove(e)}
                 onPointerUp={(e) => this.handleUp(e)}
                 onPointerCancel={() => this.handleLeave(true)}
                 onPointerLeave={() => this.handleLeave(false)}>
                <canvas ref={this.canvas}/>
                {hover && canSeek &&
                <div className="seek-label" style={{left: `clamp(70px, ${hover.x}px, calc(100% - 70px))`}}>
                    {getFormattedTrackTime(hover.time)}{hover.name ? ` \u00b7 ${hover.name}` : ""}
                </div>
                }
            </div>
        );
    }

    componentDidMount() {
        this.timer = setInterval(() => this.draw(), 100);
        this.offs = [decks.a.on(() => this.draw()), decks.b.on(() => this.draw()), desk.on(() => this.draw())];
        this.draw();
    }

    componentDidUpdate() {
        this.draw();
    }

    componentWillUnmount() {
        clearInterval(this.timer);
        this.offs.forEach((off) => off());
    }

    deck() {
        // The deck of the track that the player names.
        const {trackContext} = this.props;
        if (!trackContext) return null;
        const deck = desk.deckOf(trackContext.piece);
        return deck && deck.piece && deck.piece.url === trackContext.piece ? deck : null;
    }

    waiting() {
        // Before anything has been played: the first track on the page, which play would start.
        return this.props.playState === PlayState.Initial ? this.props.pageTracks[0] || null : null;
    }

    url() {
        // The track that is drawn: the one in the player, or else the one that is waiting. Null until its
        // sections have been fetched, which is asked for here.
        const track = this.props.trackContext || this.waiting();
        if (!track || !track.piece) return null;
        if (decks.a.pieces[track.piece]) return track.piece;
        if (this.fetching !== track.piece) {
            this.fetching = track.piece;
            decks.a.fetchPiece(track.piece).then(() => this.forceUpdate(), () => {});
        }

        return null;
    }

    canSeek() {
        // Not while the auto-mix is bringing a track in: its timing is worked out from where both tracks are.
        // And not while a mix is followed, which says where each track is.
        if (desk.following) return false;
        switch (this.props.playState) {
            case PlayState.Initial:
                return !!this.waiting() && !!this.url();
            case PlayState.Playing:
            case PlayState.Paused:
            case PlayState.Finished:
                return !!this.deck() && !desk.plan;
            default:
                return false;
        }
    }

    getShape(url) {
        // A column for each beat of the track as its sections play now: where it starts, as a part of the
        // whole, and how much is played in it. A track is the same on either deck.
        const deck = decks.a;
        const entries = deck.getEntries(url).filter((entry) => !entry.off);
        const sections = entries.map((entry) => deck.getSection(url, entry.source));
        if (this.shape && this.shape.url === url && this.shape.sections.length === sections.length
            && this.shape.sections.every((section, i) => section === sections[i])) {
            return this.shape;
        }

        const barLength = deck.pieces[url].barLength;
        const duration = sections.reduce((total, section) => total + section.length, 0) || 1;
        const columns = [];
        const starts = []; // Where each section starts, with its name.
        let before = 0;
        let most = 1;

        for (const section of sections) {
            starts.push({time: before, name: section.name});
            const step = barLength / STEPS;
            const steps = Math.max(1, Math.ceil(section.length / step - 0.000001));
            const counts = new Array(steps).fill(0);
            for (const event of section.events) {
                const at = Math.min(steps - 1, Math.floor(event.time / step + 0.000001));
                for (const message of event.messages) {
                    if (message.type === "new" && message.target === 1) counts[at]++;
                }
            }

            for (let at = 0; at < steps; at++) {
                const start = before + at * step;
                const end = Math.min(start + step, before + section.length);
                // A press goes to the start of the bar.
                const bar = before + Math.floor(at / STEPS) * barLength;
                columns.push({start: start / duration, end: end / duration, bar, count: counts[at], first: at === 0});
                most = Math.max(most, counts[at]);
            }

            before += section.length;
        }

        columns.forEach((column) => { column.height = column.count / most; });
        this.shape = {url, sections, columns, starts, duration};
        return this.shape;
    }

    draw() {
        const canvas = this.canvas.current;
        if (!canvas) return;
        const ratio = window.devicePixelRatio || 1;
        const width = Math.round(canvas.clientWidth * ratio);
        const height = Math.round(canvas.clientHeight * ratio);
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }

        const context = canvas.getContext("2d");
        context.clearRect(0, 0, width, height);
        const deck = this.deck();
        const url = this.url();
        if (!url || !width) return;

        const style = getComputedStyle(canvas);
        // The bar keeps to greys, so that it does not compete with the visuals: what has been played is the
        // text colour.
        const lit = style.getPropertyValue("--text").trim() || "#ccc";
        const dim = style.getPropertyValue("--inactive").trim() || "rgba(255, 255, 255, 0.3)";
        const shape = this.getShape(url);
        const position = deck ? deck.position() : null;
        const at = position ? Math.min(position.time / shape.duration, 1) : 0;
        const gap = Math.max(1, Math.round(ratio));
        const floor = Math.round(2 * ratio); // A beat on which nothing is played still shows.
        const split = Math.round(at * width);

        for (const column of shape.columns) {
            // As a waveform is drawn: about the middle line. A wider gap where a section starts.
            const left = Math.round(column.start * width) + (column.first ? gap * 3 : 0);
            const right = Math.round(column.end * width) - gap;
            if (right <= left) continue;
            const tall = Math.max(floor, Math.round(column.height * (height - 4 * gap)));
            const top = Math.round((height - tall) / 2);
            if (split > left) {
                context.fillStyle = lit;
                context.fillRect(left, top, Math.min(right, split) - left, tall);
            }
            if (split < right) {
                context.fillStyle = dim;
                context.fillRect(Math.max(left, split), top, right - Math.max(left, split), tall);
            }
        }

        // Where it is going, while that waits for its bar line; and where the pointer would take it.
        const marks = [];
        const target = deck ? deck.seekTarget() : null;
        if (target != null && deck.playing) marks.push(target / shape.duration);
        if (this.state.hover && this.canSeek()) marks.push(this.state.hover.time / shape.duration);
        context.fillStyle = style.getPropertyValue("--text-strong").trim() || "#fff";
        marks.forEach((mark) => context.fillRect(Math.round(mark * width), 0, Math.max(2, Math.round(2 * ratio)), height));
    }

    placeAt(e) {
        // The bar under the pointer: its time into the track and the section it is in.
        const url = this.url();
        if (!url) return null;
        const box = this.ref.current.getBoundingClientRect();
        const x = Math.min(Math.max(e.clientX - box.left, 0), box.width);
        const shape = this.getShape(url);
        const part = box.width ? Math.min(x / box.width, 0.999999) : 0;
        const column = shape.columns.find((other) => part < other.end) || shape.columns[shape.columns.length - 1];
        if (!column) return null;
        const time = column.bar;
        const section = [...shape.starts].reverse().find((start) => start.time <= time + 0.000001);
        return {x, time, name: section ? section.name : ""};
    }

    handleDown(e) {
        if (e.button !== 0 || !this.canSeek()) return;
        this.dragging = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        this.setState({hover: this.placeAt(e)});
    }

    handleMove(e) {
        if (!this.canSeek()) return;
        if (e.pointerType !== "mouse" && !this.dragging) return;
        this.setState({hover: this.placeAt(e)});
    }

    handleUp(e) {
        if (!this.dragging) return;
        this.dragging = false;
        const place = this.placeAt(e);
        const deck = this.deck();
        const waiting = this.waiting();
        if (place && waiting && this.canSeek()) {
            // Nothing has been played yet: start the page's first track from there.
            startFrom(waiting.piece, place.time + 0.001);
            this.props.onLoadPlaylist(this.props.pageTracks.map((track) => ({...track, isPlaying: false})));
            this.props.onPlayTrack(waiting);
        } else if (place && deck && this.canSeek()) {
            deck.seek(place.time + 0.001);
        }
        if (e.pointerType !== "mouse") this.setState({hover: null});
    }

    handleLeave(cancelled) {
        if (cancelled) this.dragging = false;
        if (!this.dragging) this.setState({hover: null});
    }
}

const mapReduxStateToProps = (state) => ({
    trackContext: state.track.trackContext,
    playState: state.track.playState,
    pageTracks: state.track.pageTracks,
    windowWidth: state.window.width,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onLoadPlaylist: (playlist) => dispatch(loadPlaylist(playlist)),
    onPlayTrack: (trackContext) => dispatch(playTrack(trackContext)),
});

export default connect(mapReduxStateToProps, mapReduxDispatchToProps)(SeekBar);
