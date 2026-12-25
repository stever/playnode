import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link} from "react-router-dom";
import Button from "@material-ui/core/Button";
import Slider from "@material-ui/core/Slider";
import PlayIcon from "@material-ui/icons/PlayArrow";
import StopIcon from "@material-ui/icons/Stop";
import CloseIcon from "@material-ui/icons/Close";
import axios from "axios";
import Pads from "./Pads";
import Choice from "./Choice";
import Knob from "./Knob";
import CrateButton from "./CrateButton";
import crate from "../crate";
import desk, {BLENDS, UNITY, BOOST_DB, faderGain} from "../desk";
import {limiterReduction} from "../engine";
import {personName} from "../functions";
import {PlayState} from "../PlayState";
import {getTrackList, playTrack, playMix, loadPlaylist, pause, resume, createdAudioContext} from "../redux/actions/track";
import {recorder, listMixes, removeMix} from "../recording";
import {saveMix} from "../mixes";
import {loadSettings} from "../trackSettings";

const FADE_STEP = 0.05; // How far an arrow key moves the crossfader: a twentieth of its length.

// Keys while the mixer is open: hold A or B to hear that deck alone; shift+A or shift+B is that deck's Play or
// Stop; left and right move the crossfader (with ctrl to the middle then the end, with shift right across).

// The mixer: the desk (see desk.js) opened up, as a panel that rises from the player bar over whatever page
// is open, so that tracks can be found and played while it is in view. Deck A is at the left and deck B at
// the right, with the crossfader between them. One deck is the current one, which is the track in the player; the other is free,
// and is where the next track goes. Nobody chooses a deck: a track is chosen to come next, and the desk puts
// it on the free one.
//
// A deck with nothing on it shows the listener's crate, and a track is loaded or played onto the deck whose
// Load or Play is pressed: so both decks can be loaded before anything is played. Only when the desk is left
// to choose (Auto-mix, or a track played elsewhere on the site) does it pick the deck itself.
//
// The crate is the tracks and remixes they have starred, in the order they have
// put them in (see crate.js). The one picked out comes next; left alone, that is the one after the track
// that is playing. Until anything is starred, the site's tracks are offered in its place.
// The range of the desk's tempo dial, in beats a minute.
const TEMPO_MIN = 60;
const TEMPO_MAX = 200;

// The decks' meters: the bottom of the scale in decibels (the top is full scale), how long the highest
// reading stays before it falls, how fast it falls in decibels a second, and how long the lamp stays lit.
// The decks' meters: a column of lamps, three decibels each, from METER_FLOOR up to the most a boosted deck
// can reach; 0 is full scale, which a track at its plain level comes just short of. How fast the level and
// the highest reading fall, in decibels a second, and how long the highest stays first.
const METER_FLOOR = -36;
const LAMP_DB = 3;
const LAMPS = [];
for (let db = METER_FLOOR; db < BOOST_DB; db += LAMP_DB) LAMPS.push({from: db, colour: db >= 0 ? "red" : db >= -9 ? "amber" : "green"});
const LEVEL_FALL = 30;
const PEAK_HOLD = 900;
const PEAK_FALL = 30;
const decibels = (level) => (level > 0 ? Math.max(METER_FLOOR, 20 * Math.log10(level)) : METER_FLOOR);
// How many lamps a level lights: a lamp is lit once the level is past half of its three decibels.
const lampsLit = (db) => Math.min(LAMPS.length, Math.max(0, Math.round((db - METER_FLOOR) / LAMP_DB)));
// The decibels taken off at which each of the limiter's lamps lights.
const LIMIT_STEPS = [0.5, 1.5, 3, 6];

const PAGE = "\u0000page"; // What desk.nextSlug holds when the track of the open page is picked to come next.

class Mix extends React.Component {

    static propTypes = {
        trackList: PropTypes.array, // Redux track state - may be null
        trackContext: PropTypes.object, // Redux track state - may be null
        pageTracks: PropTypes.array.isRequired, // Redux track state
        playState: PropTypes.string.isRequired, // Redux track state
        authToken: PropTypes.string, // Redux identity state - may be null
        audioContext: PropTypes.object, // Redux track state - may be null
        onCreatedAudioContext: PropTypes.func.isRequired, // Redux track action
        onLoadPlaylist: PropTypes.func.isRequired, // Redux track action
        onGetTrackList: PropTypes.func.isRequired, // Redux track action
        onPlayTrack: PropTypes.func.isRequired, // Redux track action
        onPause: PropTypes.func.isRequired, // Redux track action
        onResume: PropTypes.func.isRequired, // Redux track action
        onClose: PropTypes.func.isRequired, // React component attribute
        open: PropTypes.bool.isRequired, // React component attribute: false while it slides away
    };

    slot = React.createRef();

    // Each deck's meter: the level shown and the highest it reached lately, in decibels, and when.
    meters = {a: {level: METER_FLOOR, top: METER_FLOOR, at: 0, seen: 0}, b: {level: METER_FLOOR, top: METER_FLOOR, at: 0, seen: 0}};
    limited = {value: 0, seen: 0}; // What the limiter's lamps show, which falls back gradually.

    state = {
        loading: false, // A track is being loaded onto the free deck.
        slid: false, // It is put in the page slid away, and slides out on the next frame.
        mixes: listMixes(), // The mixes that have been recorded and are kept in the browser, the newest first.
        saved: null, // The mix last recorded, if it was saved to the account: {key, mix}.
    };

    render() {
        if (!this.props.trackList) return <div/>;
        const apart = desk.apart();

        return (
            <div ref={this.slot} className={"mix-slot" + (this.props.open && this.state.slid ? " open" : "")}>
            <div className="mix-panel">
                <div className="mix-close icon-button" title="Close the mixer" onClick={() => this.props.onClose()}>
                    <CloseIcon style={{width: "20px", height: "20px", display: "block"}}/>
                </div>
                <div className="page mix">
                    <div className="mix-desk">
                        {this.renderDeck("a")}
                        {this.renderStrip("a")}
                        <div className="mix-middle">
                            {this.renderTempo()}
                            {this.renderAuto()}
                            <div className={"mix-lamp" + (apart != null && Math.abs(apart) < 0.003 ? " on" : "")}
                                 title="How far apart the two decks' bar lines are">
                                {apart == null ? "\u00a0" : Math.abs(apart) < 0.0005 ? "Bars together"
                                    : `Bars ${Math.round(Math.abs(apart) * 1000)} ms apart`}
                            </div>
                            {this.renderLimiter()}
                            {this.renderRecord()}
                        </div>
                        {this.renderStrip("b")}
                        {this.renderDeck("b")}
                    </div>
                    <div className="mix-fader">
                        {this.renderCut("a")}
                        <Slider value={desk.fade} min={0} max={1} step={0.001} track={false}
                                aria-label="Crossfader" title="Left and right arrows move it; with ctrl, to the middle and then the end; with shift, right across"
                                onChange={(_, value) => desk.grab(value)}/>
                        {this.renderCut("b")}
                    </div>
                    {/* Each deck has its own punch pads. They are for the mouse or a finger: there are two sets,
                        so the number keys that hold the pads on a track's own page are not used here. */}
                    <div className="mix-pads">
                        {this.renderPads("a")}
                        <div className="mix-pads-gap"/>
                        {this.renderPads("b")}
                    </div>
                </div>
            </div>
            </div>
        );
    }

    renderPads(which) {
        const deck = desk.deck(which);
        const active = deck.playing && !!deck.piece && deck.hasPads(deck.piece);
        return (
            <div className={"mix-pads-card" + (active ? "" : " idle")}>
                <Pads active={active} deck={deck} keys={false}/>
            </div>
        );
    }

    renderCut(which) {
        const name = which.toUpperCase();
        return (
            <button className={"mix-end" + (desk.cut === which ? " held" : "")}
                    title={`Hold to hear deck ${name} alone (or hold the ${name} key)`}
                    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); desk.setCut(which); }}
                    onPointerUp={() => desk.setCut(null, which)}
                    onPointerCancel={() => desk.setCut(null, which)}
                    onContextMenu={(e) => e.preventDefault()}>
                {name}
            </button>
        );
    }

    renderRecord() {
        // A mix is written down as what the decks did, not as sound, and played back from the tracks' own
        // synths (see recording.js). The last one made can be played back from here.
        const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
        // A mix that was saved to the account has a page; one that was not is kept in the browser.
        const saved = this.state.saved;
        const last = saved ? saved.mix : this.state.mixes[0];
        const link = (label, title, action) => (
            <a role="button" tabIndex={0} title={title} onClick={action}
               onKeyDown={(e) => { if (e.key === "Enter") action(); }}>{label}</a>
        );

        return (
            <div className="mix-record">
                <Button variant="outlined" color="primary" className={recorder.active ? "recording" : ""}
                        title={recorder.active ? "Ends the recording and keeps the mix"
                            : "Writes down what the decks do from now on, to be played back later. Not kept as sound: it is played again from the tracks."}
                        onClick={() => (recorder.active ? this.endRecording() : this.beginRecording())}>
                    {recorder.active ? `Stop · ${clock(recorder.length())}` : "Record"}
                </Button>
                <div className="mix-kept">
                    {desk.following ? "Playing the mix back"
                        : last && !recorder.active ?
                            <>
                                Last mix {clock(last.length)}
                                {link("Replay", "Plays the mix back, as it was made", () => this.props.onPlayMix(last))}
                                {saved
                                    ? <Link to={`/mixes/${saved.key}`} title="Its page, where it can be named, given a picture and made public">Open</Link>
                                    : link("Discard", "Forgets the mix", () => removeMix(last.id))}
                            </>
                            : "\u00a0"}
                </div>
            </div>
        );
    }

    beginRecording() {
        this.setState({saved: null});
        recorder.start();
    }

    async endRecording() {
        // Logged in, the mix is kept on the account, where it has a page. Otherwise, or if the server keeps
        // no mixes, it stays in the browser.
        const mix = recorder.stop();
        if (!mix || !this.props.authToken) return;

        try {
            const when = new Date().toLocaleString(undefined, {day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"});
            const kept = await saveMix(this.props.authToken, mix, `Live set, ${when}`);
            if (!kept || !kept.key) return;
            removeMix(mix.id);
            this.setState({saved: {key: kept.key, mix: {...mix, id: kept.key}}});
        } catch (error) {
            console.warn("The mix was not saved to the account, and is kept in the browser:", error);
        }
    }

    renderStrip(which) {
        // A deck's own fader, with a meter of what the deck puts into the mix after the fader and the
        // crossfader. The meter is a column of lamps: lit up to the level the deck is at, which falls back
        // gradually, with the one lamp of the highest level it reached lately staying a moment longer.
        // Green, then amber towards a track's plain full level, then red above it, where only a boosted
        // deck gets and where the limiter starts to work.
        const name = which.toUpperCase();
        const deck = desk.deck(which);
        const loud = deck.playing ? deck.loudness() : null;
        const now = performance.now();
        const peak = loud ? decibels(loud.peak) : METER_FLOOR;
        const meter = this.meters[which];
        const passed = Math.min(now - meter.seen, 250) / 1000;
        meter.seen = now;
        // The level: up at once, down gradually.
        meter.level = Math.max(peak, meter.level - passed * LEVEL_FALL);
        // The highest it reached: kept a moment, then it falls too.
        if (meter.level >= meter.top) {
            meter.top = meter.level;
            meter.at = now;
        } else if (now - meter.at > PEAK_HOLD) {
            meter.top = Math.max(meter.level, meter.top - passed * PEAK_FALL);
        }
        const lit = lampsLit(meter.level);
        const top = lampsLit(meter.top);
        const volume = desk.volume[which];
        const gain = faderGain(volume);
        const reading = gain <= 0 ? "silent" : `${gain >= 1 ? "+" : "\u2212"}${Math.abs(20 * Math.log10(gain)).toFixed(1)} dB`;

        return (
            <div className={`mix-strip mix-strip-${which}`}>
                <div className="mix-strip-in">
                    <div className="mix-meter" role="img" aria-label={`Deck ${name}'s level in the mix`}
                         title={`Deck ${name} in the mix, after its fader and the crossfader. Red is above a track's plain full level, where the limiter works.`}>
                        {LAMPS.map((lamp, i) =>
                            <div key={i} className={`mix-lamp-${lamp.colour}` + (i < lit || (i === top - 1 && top > 0) ? " on" : "")}/>
                        ).reverse()}
                    </div>
                    <div className="mix-volume"
                         title={`Deck ${name}'s volume \u00b7 ${reading}. Above the mark it boosts a quiet track, by up to ${BOOST_DB} dB. Double click to put it back on the mark.`}
                         onDoubleClick={() => desk.setVolume(which, UNITY)}>
                        <Slider orientation="vertical" value={volume} min={0} max={1} step={0.01} track={false}
                                marks={[{value: UNITY}]}
                                aria-label={`Deck ${name}'s volume`} aria-valuetext={reading}
                                onChange={(_, value) => desk.setVolume(which, Math.abs(value - UNITY) < 0.015 ? UNITY : value)}/>
                    </div>
                </div>
            </div>
        );
    }

    renderLimiter() {
        // What the limiter after the two decks is taking off: nothing while what is heard stays under full
        // scale, more the further two decks together, or a boosted one, would go over it.
        const now = performance.now();
        const taken = limiterReduction();
        const held = this.limited;
        const passed = Math.min(now - held.seen, 250) / 1000;
        held.seen = now;
        held.value = Math.max(taken, held.value - passed * 12);
        return (
            <div className="mix-limiter" role="img" aria-label="How much the limiter is taking off"
                 title={`The limiter keeps what is heard under full scale. Lit: how much it is taking off (${LIMIT_STEPS.join(", ")} dB). Turn a deck down if it stays lit.`}>
                <span>Limiter</span>
                <div className="mix-limiter-lamps">
                    {LIMIT_STEPS.map((step, i) =>
                        <div key={i} className={"mix-lamp-" + (i < 2 ? "amber" : "red") + (held.value >= step ? " on" : "")}/>
                    )}
                </div>
            </div>
        );
    }

    renderTempo() {
        // One tempo for the desk. Untouched, each track plays at its own and the dial shows the current
        // deck's; turned, both decks and whatever is put on them are held to it. A double click lets go.
        const held = desk.tempo;
        const own = desk.liveDeck.piece ? desk.liveDeck.tempo() : null;
        const shown = held != null ? held : own;
        return (
            <div className="mix-tempo noselect">
                {/* A long way to drag from end to end: about a fifth of a beat a minute for each pixel. */}
                <Knob label="Tempo" small size={44} min={TEMPO_MIN} max={TEMPO_MAX} travel={700}
                      value={held} rest={own != null ? Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, own)) : 120}
                      text={shown != null ? `${shown.toFixed(1)} BPM` : "\u2014"}
                      title={desk.plan ? "The tempo cannot be changed while the auto-mix is bringing a track in"
                          : held != null ? "Both decks are held to this tempo. Double click to let each track have its own again."
                          : "Turn to hold both decks to one tempo. Left alone, each track plays at its own."}
                      onChange={(to) => desk.setTempo(Math.round(to * 10) / 10)}
                      onReset={() => desk.setTempo(null)}/>
            </div>
        );
    }

    renderAuto() {
        const plan = desk.plan;
        // What is mixed in: the track that is loaded and waiting, or else the one picked out in the crate.
        const cued = ["a", "b"].find((which) => desk.cued[which] && !desk.deck(which).playing);
        const next = cued ? null : this.nextTrack();
        let status = "\u00a0";

        if (plan) {
            const now = desk.liveDeck.now();
            const bars = (until) => Math.max(0, Math.ceil((until - now) / plan.bar - 0.02));
            const count = (n) => `${n} ${n === 1 ? "bar" : "bars"}`;
            const [out, into] = [plan.out.toUpperCase(), plan.into.toUpperCase()];
            if (now < plan.start) status = `${into} comes in in ${count(bars(plan.start))}`;
            else if (now < plan.swap) status = `Low end to ${into} in ${count(bars(plan.swap))}`;
            else if (now < plan.end) status = `${out} is out in ${count(bars(plan.end))}`;
            else status = `${into} has the low end`;
            if (plan.manual) status = `By hand \u00b7 ${status}`;
        }

        // It mixes from the deck that is playing into the free one.
        const one = desk.anyPlaying() && !desk.bothPlaying();

        return (
            <div className="mix-auto">
                <div className="mix-auto-buttons">
                    {/* Always there, so that nothing moves when it shows: seen only while the operator has the crossfader. */}
                    <Button variant="contained" color="primary"
                            style={{visibility: plan && plan.manual ? undefined : "hidden"}}
                            title="Hands the crossfader back to the auto-mix, which carries on from where it has got to"
                            onClick={() => desk.resumeAuto()}>Resume</Button>
                    {plan ?
                        <Button variant="outlined" color="primary"
                                title="Ends the auto-mix and leaves things as they are heard now"
                                onClick={() => desk.cancelAuto()}>Cancel</Button>
                        :
                        <Button variant="outlined" color="primary" disabled={!one || !(next || cued) || this.state.loading}
                                title="Mixes the next track in over the one that is playing, on the bars and sections of the music"
                                onClick={() => (cued ? this.props.onPlayTrack(desk.tracks[cued], undefined, "mix") : this.playNext(next, "mix"))}>Auto-mix</Button>
                    }
                    <Choice value={desk.blend} disabled={!!plan} ariaLabel="Bars the auto-mix may take to bring a track in"
                            title="How many bars the auto-mix may take to bring a track in"
                            options={BLENDS.map((bars) => ({value: bars, label: `${bars} bars`}))}
                            onChange={(value) => desk.setBlend(value)}/>
                </div>
                <div className="mix-status">{status}</div>
                <label className="mix-option" title="Whenever a track is played while another is playing, and when a track of a list is coming to its end, the new track is mixed in. Otherwise it cuts in.">
                    <input type="checkbox" checked={desk.autoMix} onChange={(e) => desk.setAutoMix(e.target.checked)}/>
                    Always mix tracks in
                </label>
            </div>
        );
    }

    renderDeck(which) {
        const name = which.toUpperCase();
        const deck = desk.deck(which);
        const isLive = desk.live === which;
        const coming = desk.plan && desk.plan.into === which;
        // A deck shows its track while that plays or is loaded and waiting, and the current deck when nothing
        // plays. Otherwise it is free, and shows the crate, to choose what comes next.
        const cued = desk.cued[which] && !deck.playing;
        // A track that is on the deck and not heard can be taken off, which shows the crate again.
        const resting = !deck.playing && !coming;
        const holds = deck.playing || coming || cued || (isLive && !desk.anyPlaying() && !!desk.tracks[which]);
        const onDeck = holds ? desk.tracks[which] : null;
        const next = holds ? null : this.nextTrack();
        const piece = deck.playing && deck.piece ? deck.piece : null;
        const position = piece ? deck.position() : null;
        // The deck's track once it is set up there: its sections can then be listed and chosen from.
        const ready = onDeck && deck.piece && deck.setUpUrl === onDeck.piece ? deck.piece : null;
        const entries = ready ? deck.getEntries(ready.url) : [];
        // The section that is playing, or the one it is about to go to; stopped, the one it will start on.
        const stopped = Math.min(Math.max(deck.section || 0, 0), Math.max(entries.length - 1, 0));
        const at = deck.playing ? (deck.pending ? deck.pending.section : (deck.heard.section >= 0 ? deck.heard.section : stopped)) : stopped;
        const startBars = ready && !deck.playing && entries[at] ? Math.ceil(deck.getSection(ready.url, entries[at].source).bars) : null;
        const waiting = coming && deck.now() < desk.plan.start;
        const loading = this.props.playState === PlayState.Loading;

        return (
            <div className={"mix-deck" + (isLive ? " live" : "")}>
                <h2>
                    Deck {name} <span className="mix-role">{coming ? "coming in" : cued ? "loaded" : isLive ? "current" : deck.playing ? "playing" : "next"}</span>
                    {/* The track's sounds and dials are on its own page, which works on whichever deck it is on. */}
                    {onDeck && <Link className="mix-project" to={`/${onDeck.trackSlug}/project`} title="Open this track's sounds and dials">Play with it</Link>}
                </h2>
                {/* As tall whether it holds a track or shows the crate, so that the mixer does not change size. */}
                <div className="mix-top">
                    {holds ?
                        <div className="mix-track mix-title ellipsis">
                            {onDeck ? <Link to={`/${onDeck.trackSlug}`}>{onDeck.title}</Link> : "\u00a0"}
                        </div>
                        :
                        this.renderCrate(next, which)
                    }
                    {/* The section on a row of its own: the one that is playing, or that Play will start on. Choosing
                        another goes to it, on the next bar line if the deck is playing. */}
                    {holds &&
                    <label className="mix-section">
                        <span>{deck.playing ? "Section" : "Starts on"}</span>
                        <Choice value={ready ? at : null} disabled={!ready || !!desk.plan}
                                ariaLabel={`Deck ${name}'s section`}
                                title={desk.plan ? "The auto-mix chooses the sections while it is mixing"
                                    : deck.playing ? "Choose another to go to it on the next bar line" : "The section that Play starts on"}
                                options={entries.map((entry, i) => ({value: i, disabled: !!entry.off,
                                    label: `${i + 1}. ${deck.getSection(ready.url, entry.source).name}`}))}
                                onChange={(value) => { deck.jump(value); this.forceUpdate(); }}/>
                    </label>
                    }
                    {holds && resting &&
                    <div className="mix-crate-note">
                        {cued ? "Loaded and ready." : "Stopped."} <a role="button" tabIndex={0} title="Takes it off the deck, to choose another"
                                             onClick={() => desk.eject(which)}
                                             onKeyDown={(e) => { if (e.key === "Enter") desk.eject(which); }}>Take it off</a>
                    </div>
                    }
                </div>
                <div className="mix-where">
                    {waiting ? "waiting for its bar" : position ? `bar ${position.bar} of ${position.bars}`
                        : startBars != null ? `${startBars} ${startBars === 1 ? "bar" : "bars"}` : "\u00a0"}
                    {(piece || startBars != null) && !waiting ? ` \u00b7 ${deck.tempo().toFixed(1)} BPM` : ""}
                </div>
                <div className="mix-controls">
                    {deck.playing ?
                        <Button variant="contained" color="primary" startIcon={<StopIcon/>}
                                title={`Shift+${name}`}
                                onClick={() => this.stop(which)}>Stop</Button>
                        :
                        <Button variant="contained" color="primary" startIcon={<PlayIcon/>}
                                disabled={loading || this.state.loading || !(onDeck || next)}
                                title={((next || cued) && desk.anyPlaying() ? "Starts it on the other deck's next bar line, at its tempo; the rest is yours. " : "") + `Shift+${name}`}
                                onClick={() => this.play(onDeck, next, cued, which)}>Play</Button>
                    }
                    {!holds &&
                    <Button variant="outlined" color="primary" disabled={loading || this.state.loading || !next}
                            title="Puts it on this deck without starting it, ready to start at once"
                            onClick={() => this.load(next, which)}>{this.state.loading ? "Loading" : "Load"}</Button>
                    }
                    <label className="mix-lowcut" title="Takes out this deck's kick and bass, to make room for the other's">
                        <input type="checkbox" checked={deck.lowCutOn} disabled={!!desk.plan && !desk.plan.manual}
                               onChange={(e) => { deck.setLowCut(e.target.checked); this.forceUpdate(); }}/>
                        Low cut
                    </label>
                </div>
            </div>
        );
    }

    renderCrate(next, which) {
        // The crate, or the site's tracks until anything is starred. A click picks what comes next and a
        // double click loads it onto this deck; the crate's rows can be dragged into order, and the star
        // takes one out.
        const own = crate.items.length > 0;
        const tracks = this.candidates();
        const {trackContext} = this.props;
        const page = this.pageTrack();
        // The crate can be dragged into order only when all of it is shown, in its own order.
        const arranging = own && desk.crateOrder === "own" && !desk.crateSearch.trim();

        return (
            <div className="mix-crate-box">
                {/* Ways to find a track among many: by words in its name or its maker's, and by tempo. */}
                <div className="mix-crate-find">
                    <input type="search" value={desk.crateSearch} placeholder="Search" aria-label="Search the list of tracks"
                           onChange={(e) => { desk.crateSearch = e.target.value; this.forceUpdate(); }}/>
                    <Choice value={desk.crateOrder} ariaLabel="The order the tracks are listed in"
                            title="The order the tracks are listed in. Nearest tempo puts first the tracks closest to the tempo that is playing."
                            options={[{value: "own", label: own ? "My order" : "Site order"}, {value: "bpm", label: "By BPM"}, {value: "near", label: "Nearest tempo"}]}
                            onChange={(value) => { desk.crateOrder = value; this.forceUpdate(); }}/>
                </div>
                <div className="mix-crate" role="listbox" aria-label="The track to come next">
                    {/* The track whose page is open, first, whether or not it is in the crate. */}
                    {page &&
                    <div role="option" aria-selected={!!next && next === page}
                         className={"mix-crate-row" + (next === page ? " next" : "")
                             + (trackContext && trackContext.trackSlug === page.slug ? " on-air" : "")}
                         title="The track on this page. Click to have it come next, double click to load it onto this deck"
                         onDoubleClick={() => this.load(page, which)}
                         onClick={() => { desk.nextSlug = PAGE; this.forceUpdate(); }}>
                        <span className="mix-crate-title ellipsis">{page.title}</span>
                        <span className="mix-crate-by">this page</span>
                    </div>
                    }
                    {tracks.length === 0 && !page && <div className="mix-crate-none">Nothing matches.</div>}
                    {tracks.map((track, i) =>
                        <div key={track.slug} role="option" aria-selected={!!next && next.slug === track.slug}
                             className={"mix-crate-row" + (next && next.slug === track.slug ? " next" : "")
                                 + (trackContext && trackContext.trackSlug === track.slug ? " on-air" : "")}
                             title={arranging ? "Click to have it come next, double click to load it onto this deck. Drag to put the crate in order."
                                 : "Click to have it come next, double click to load it onto this deck"}
                             onDoubleClick={() => this.load(track, which)}
                             draggable={arranging}
                             onDragStart={(e) => {
                                 this.dragged = i;
                                 e.dataTransfer.effectAllowed = "move";
                                 e.dataTransfer.setData("text/plain", track.title); // Some browsers will not drag without it.
                             }}
                             onDragOver={(e) => { if (this.dragged != null) e.preventDefault(); }}
                             onDrop={(e) => {
                                 e.preventDefault();
                                 if (this.dragged != null && arranging) crate.move(this.dragged, i);
                                 this.dragged = null;
                             }}
                             onDragEnd={() => { this.dragged = null; }}
                             onClick={() => { desk.nextSlug = track.slug; this.forceUpdate(); }}>
                            <span className="mix-crate-title ellipsis">{track.title}</span>
                            {track.remix && track.remix.by && <span className="mix-crate-by">{personName(track.remix.by)}</span>}
                            {track.bpm != null && <span className="mix-crate-bpm" title="Beats a minute, as the track was written">{Math.round(track.bpm)}</span>}
                            {own && <CrateButton track={track} size={16}/>}
                        </div>
                    )}
                </div>
                <div className="mix-crate-note">
                    {!own ? "The site's tracks \u00b7 star tracks and remixes to fill your crate"
                        : arranging ? "Your crate \u00b7 click for what comes next \u00b7 drag to put in order"
                        : `Your crate \u00b7 ${tracks.length} of ${crate.items.length} \u00b7 click for what comes next`}
                </div>
            </div>
        );
    }

    componentDidMount() {
        this.offCrate = crate.on(() => this.forceUpdate());
        // It is in the page slid away. Once the browser has taken that in, it slides out.
        if (this.slot.current) void this.slot.current.offsetHeight;
        this.setState({slid: true});
        if (!this.props.trackList) this.props.onGetTrackList();
        this.timer = setInterval(() => this.forceUpdate(), 50);
        this.off = desk.on(() => this.forceUpdate());
        this.offRecorder = recorder.on(() => this.setState({mixes: listMixes()}));
        document.addEventListener("keydown", this.handleKey);
        document.addEventListener("keyup", this.handleKey);
        // Heard before the player bar hears it: while the mixer is open the left and right arrows are the
        // crossfader's, not previous and next.
        document.addEventListener("keydown", this.handleArrow, true);
        window.addEventListener("blur", this.handleBlur);
    }

    handleArrow = (e) => {
        // Left and right move the crossfader a step; with shift, right across; with ctrl, to the middle and
        // then to the end.
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        if (e.altKey || e.metaKey) return;
        if (e.target.closest && e.target.closest("input:not([type=checkbox]):not([type=range]), textarea, select, [contenteditable], .MuiDialog-root")) return;
        e.preventDefault();
        e.stopPropagation(); // The crossfader's own handle, if it has the keyboard, would move it again.
        const by = e.key === "ArrowLeft" ? -1 : 1;
        let fade;
        if (e.shiftKey) fade = by < 0 ? 0 : 1;
        else if (e.ctrlKey) fade = by < 0 ? (desk.fade > 0.5 + 0.0005 ? 0.5 : 0) : (desk.fade < 0.5 - 0.0005 ? 0.5 : 1);
        else fade = Math.min(1, Math.max(0, desk.fade + by * FADE_STEP));
        desk.grab(fade);
    };

    componentWillUnmount() {
        // The desk carries on when the page is left, as a track does. Only a held cut is let go.
        this.gone = true;
        clearInterval(this.timer);
        this.off();
        this.offRecorder();
        this.offCrate();
        document.removeEventListener("keydown", this.handleKey);
        document.removeEventListener("keyup", this.handleKey);
        document.removeEventListener("keydown", this.handleArrow, true);
        window.removeEventListener("blur", this.handleBlur);
        desk.setCut(null);
    }

    handleKey = (e) => {
        // Hold the A or B key to cut to that deck.
        const which = e.key.toLowerCase();
        if (which !== "a" && which !== "b") return;
        if (e.type === "keyup") {
            desk.setCut(null, which);
            return;
        }

        if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
        if (e.target.closest && e.target.closest("input:not([type=checkbox]):not([type=range]), textarea, select, [contenteditable], .MuiDialog-root")) return;
        e.preventDefault();

        // With shift, the key is that deck's Play or Stop button, which leaves the mouse free for the crossfader.
        if (e.shiftKey) this.toggleDeck(which);
        else desk.setCut(which);
    };

    toggleDeck(which) {
        // Press a deck's Play button, or its Stop button if it is playing.
        const deck = desk.deck(which);
        if (deck.playing) {
            this.stop(which);
            return;
        }

        if (this.state.loading || this.props.playState === PlayState.Loading) return;
        const cued = desk.cued[which];
        const coming = desk.plan && desk.plan.into === which;
        const holds = coming || cued || (desk.live === which && !desk.anyPlaying() && !!desk.tracks[which]);
        const onDeck = holds ? desk.tracks[which] : null;
        const next = holds ? null : this.nextTrack();
        if (onDeck || next) this.play(onDeck, next, cued, which);
    }

    handleBlur = () => desk.setCut(null);

    candidates() {
        // What may come next: the crate, or the site's tracks until anything is starred, narrowed to what
        // is searched for and in the order asked for.
        let tracks = crate.items.length > 0 ? crate.items : (this.props.trackList || []);

        const words = desk.crateSearch.toLowerCase().split(/\s+/).filter(Boolean);
        if (words.length > 0) {
            tracks = tracks.filter((track) => {
                const text = `${track.title} ${track.remix && track.remix.by ? `${track.remix.by.handle} ${track.remix.by.name || ""}` : ""} ${track.remix && track.remix.source ? track.remix.source.title : ""}`.toLowerCase();
                return words.every((word) => text.includes(word));
            });
        }

        const bpm = (track) => (typeof track.bpm === "number" ? track.bpm : Infinity);
        if (desk.crateOrder === "bpm") {
            tracks = tracks.slice().sort((a, b) => bpm(a) - bpm(b));
        } else if (desk.crateOrder === "near") {
            // Nearest the tempo that is heard, counting a track at half or twice the tempo as near too,
            // since it can be played at either. With nothing playing, slowest first.
            const playing = desk.liveDeck.playing ? desk.liveDeck.tempo() : null;
            const apart = (track) => (playing == null ? bpm(track)
                : Math.min(...[0.5, 1, 2].map((times) => Math.abs(Math.log2(bpm(track) * times / playing)))));
            tracks = tracks.slice().sort((a, b) => apart(a) - apart(b));
        }

        return tracks;
    }

    pageTrack() {
        // The track whose own page or project page is open, as something to load: kept as one object while
        // the page is the same, so that it can be told apart from the crate's rows.
        const {pageTracks} = this.props;
        const context = pageTracks.length === 1 ? pageTracks[0] : null;
        const path = window.location.pathname.replace(/\/+$/, "");
        if (!context || (path !== `/${context.trackSlug}` && path !== `/${context.trackSlug}/project`)) return null;
        if (!this.paged || this.paged.page !== context) this.paged = {slug: context.trackSlug, title: context.title, page: context};
        return this.paged;
    }

    contextOf(track) {
        if (track.page) return track.page;
        // A track as the player takes one. What a remix changes about its piece is fetched when it is played;
        // a site track's own settings are in the site's list of tracks.
        if (track.remix) return {trackSlug: track.slug, title: track.title, piece: track.piece, time: track.time, remixKey: track.remix.key};
        const listed = (this.props.trackList || []).find((other) => other.slug === track.slug) || track;
        return {trackSlug: listed.slug, title: listed.title, piece: listed.piece, time: listed.time, settings: listed.settings};
    }

    nextTrack() {
        // The track to come next: the one picked out, or the one after the track in the player, or else the
        // first that is not the track in the player.
        const tracks = this.candidates();
        if (desk.nextSlug === PAGE) {
            const page = this.pageTrack();
            if (page) return page;
        }
        const chosen = tracks.find((track) => track.slug === desk.nextSlug);
        if (chosen) return chosen;

        const {trackContext} = this.props;
        const at = trackContext ? tracks.findIndex((track) => track.slug === trackContext.trackSlug) : -1;
        if (at >= 0 && tracks[at + 1]) return tracks[at + 1];
        return tracks.find((track) => !trackContext || track.slug !== trackContext.trackSlug) || tracks[0] || null;
    }

    async wholeContextOf(track) {
        // A track as the player takes one, with what a remix changes about its piece, which is fetched.
        const context = this.contextOf(track);
        if (!context.remixKey) return context;
        const headers = this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
        const response = await axios.get(`/api/remixes/${encodeURIComponent(context.remixKey)}`, {headers});
        return {...context, settings: response.data.settings};
    }

    audioContext() {
        // The engines and the visuals share one, made the first time anything is played or loaded.
        if (this.props.audioContext) return this.props.audioContext;
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        const audioContext = new AudioContext({sampleRate: 48000, latencyHint: "interactive"}); // The tracks were made at this rate.
        this.props.onCreatedAudioContext(audioContext);
        return audioContext;
    }

    async load(next, which) {
        // Put the track that is to come next on a deck without starting it. Answers whether it is there.
        if (this.state.loading) return false;
        this.setState({loading: true});
        let loaded = false;

        try {
            const context = await this.wholeContextOf(next);
            const audioContext = this.audioContext();
            // The track as it should be for this listener, as when it is played.
            await desk.deck("a").fetchPiece(context.piece);
            await loadSettings(context.piece, context.trackSlug, this.props.authToken, context.settings);
            loaded = (await desk.cue(context, audioContext, which)) != null;
            this.props.onLoadPlaylist(this.candidates().map((track) => ({...this.contextOf(track), isPlaying: false})));
            desk.nextSlug = null;
        } catch (error) {
            console.error("Unable to load the track:", error);
        }

        if (!this.gone) this.setState({loading: false});
        return loaded;
    }

    async playNext(next, how) {
        // Play the track that is to come next. The list it came from is what the player's next and previous
        // buttons then move through, and what is mixed from as tracks end.
        let context;
        try {
            context = await this.wholeContextOf(next);
        } catch (error) {
            console.error("Unable to play the remix:", error);
            return;
        }

        this.props.onLoadPlaylist(this.candidates().map((track) => ({...this.contextOf(track), isPlaying: false})));
        this.props.onPlayTrack(context, undefined, how);
        desk.nextSlug = null;
    }

    async play(onDeck, next, cued, which) {
        if (onDeck && cued) {
            // A track that was loaded and is waiting. With another playing it joins on a bar line, and the
            // mixing is by hand.
            this.props.onPlayTrack(onDeck, undefined, desk.anyPlaying() ? "join" : undefined);
        } else if (onDeck) {
            // The track that is on the current deck: carried on with, as the player's own button does.
            const {trackContext, playState} = this.props;
            if (trackContext && trackContext.trackSlug === onDeck.trackSlug && playState === PlayState.Paused) this.props.onResume();
            else this.props.onPlayTrack(onDeck);
        } else if (next) {
            // The next track, onto the deck whose Play was pressed: loaded there, then started. With another
            // playing it joins on a bar line, and the mixing is by hand.
            if (await this.load(next, which)) {
                this.props.onPlayTrack(desk.tracks[which], undefined, desk.anyPlaying() ? "join" : undefined);
            }
        }
    }

    stop(which) {
        // The last deck to stop is the player pausing.
        if (desk.bothPlaying()) desk.stopDeck(which); else this.props.onPause();
    }
}

const mapReduxStateToProps = (state) => ({
    trackList: state.track.trackList,
    trackContext: state.track.trackContext,
    pageTracks: state.track.pageTracks,
    playState: state.track.playState,
    authToken: state.identity.authToken,
    audioContext: state.track.audioContext,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onGetTrackList: () => dispatch(getTrackList()),
    onPlayTrack: (trackContext, section, how) => dispatch(playTrack(trackContext, section, how)),
    onPlayMix: (mix) => dispatch(playMix(mix)),
    onLoadPlaylist: (playlist) => dispatch(loadPlaylist(playlist)),
    onCreatedAudioContext: (audioContext) => dispatch(createdAudioContext(audioContext)),
    onPause: () => dispatch(pause()),
    onResume: () => dispatch(resume()),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(Mix);
