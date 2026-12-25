// The mixing desk: the site's player. It has two decks, A and B, each an engine of its own (see engine.js),
// which take turns. One of them is the current deck: the one that is heard. A track that is asked for goes to
// the deck that is free, and either cuts in or is mixed in over the current one; nobody has to choose a deck.
// The player bar is the desk's transport, and the mixer page (components/Mix.js) is the desk opened up.
//
// Because a track is its notes and not a recording, the track coming in is given the tempo of the one that
// is playing without any loss, and started on one of its bar lines exactly.
//
// The auto-mix goes by the music, not by the clock. It brings the other deck in on a quiet section of its
// track, without its low end, timed so that the section ends just as a section of the playing track ends.
// On that line the low end changes decks: the new track's kick and bass come in as the old one's go out, so
// that there are never two of either. The old track's other sounds then fade away, and its deck is free.
//
// The operator can step in. Cutting to a deck (holding A or B on the mixer page) plays that deck alone, low
// end and all, for as long as it is held. Moving the crossfader by hand during an auto-mix takes it over: the
// fader stays where it is put, while the low end still changes decks on its line. Handing it back lets the
// fader glide from where it was left to where the mix has got to.

import {decks, setFocus, setMasterTempo, masterTempo} from "./engine";

export const BLENDS = [8, 16, 32]; // How many bars the auto-mix may take to bring a track in.
const TICK_MS = 50;
// A deck's fader. Up to UNITY of its travel it goes from silent to the track's plain level, squared so that
// the travel is nearer to how loudness is heard; above it, it boosts, by up to BOOST_DB at the top.
export const UNITY = 0.8;
export const BOOST_DB = 6;
export function faderGain(at) {
    if (at <= UNITY) return (at / UNITY) * (at / UNITY);
    return Math.pow(10, (at - UNITY) / (1 - UNITY) * BOOST_DB / 20);
}

const SETTLE_BARS = 16; // After a mix, the new track goes back to its own tempo over this many bars.

const other = (which) => (which === "a" ? "b" : "a");

class Desk {

    live = "a"; // The current deck: the one that is heard, or was last.
    crateSearch = ""; // What the mixer's list of tracks is narrowed to, and the order it is shown in:
    crateOrder = "own"; // "own" (as the crate was arranged), "bpm" (slowest first) or "near" (nearest the tempo playing).
    cued = {a: false, b: false}; // Whether a deck has a track loaded that has not been started.
    tracks = {a: null, b: null}; // What is on each deck: {trackSlug, title, piece, ...}, as the player knows a track.
    fade = 0; // The crossfader: 0 is all A, 1 is all B.
    cut = null; // The deck that is cut to while its button is held: "a" or "b".
    volume = {a: UNITY, b: UNITY}; // Each deck's own fader, from 0 to 1 along its travel (see faderGain). The crossfader works on what it lets through.
    // The auto-mix that is under way: {out, into, start, swap, end, bar}, with `manual` while the operator has
    // the crossfader and `glide` ({at, from}) while it is being handed back.
    plan = null;
    swapped = false;
    settle = null; // {which, from, at, length}: a deck going back to its own tempo after a mix.
    blend = BLENDS.includes(Number(window.localStorage.mixBlend)) ? Number(window.localStorage.mixBlend) : 16;
    autoMix = window.localStorage.autoMix === "true"; // Whether a track that is asked for is mixed in, not cut in.
    focusUrl = null; // The track of the page that is open, if it is a track's own page.
    audioContext = null;
    ticker = null;
    listeners = new Set();
    busy = 0; // How many tracks are being made ready to play.
    wereBoth = false; // Whether both decks were playing when last looked at.
    following = null; // The recorded mix that is being played back, if one is (see recording.js).
    visual = null; // The visual that the mix being followed last asked for.

    constructor() {
        // The pages work with the deck of the track they are showing, or else the current deck.
        setFocus(() => {
            if (this.focusUrl) {
                const which = [this.live, other(this.live)].find((name) => decks[name].setUpUrl === this.focusUrl);
                if (which) return decks[which];
            }

            return decks[this.live];
        });
    }

    on(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    emit(type) {
        this.listeners.forEach((listener) => listener(type));
    }

    deck(which) {
        return decks[which];
    }

    get liveDeck() {
        return decks[this.live];
    }

    anyPlaying() {
        return decks.a.playing || decks.b.playing;
    }

    bothPlaying() {
        return decks.a.playing && decks.b.playing;
    }

    deckOf(url) {
        // The deck a track is playing on, or else the current deck.
        const which = [this.live, other(this.live)].find((name) => decks[name].playing && decks[name].setUpUrl === url);
        return decks[which || this.live];
    }

    focusOn(url) {
        this.focusUrl = url;
    }

    unfollow() {
        // Anything done at the desk while a recorded mix plays takes it over: the decks carry on as they
        // are, and the recording is followed no further.
        if (!this.following) return;
        this.following.leave();
        this.following = null;
        this.emit("change");
    }

    setAutoMix(autoMix) {
        this.autoMix = autoMix;
        window.localStorage.autoMix = autoMix;
        this.emit("change");
    }

    setBlend(blend) {
        this.blend = blend;
        window.localStorage.mixBlend = blend;
        this.emit("change");
    }

    // ---------- playing ----------

    async cue(context, audioContext, which = other(this.live)) {
        // Load a track without starting it, where it waits, ready to start at once: onto the deck named,
        // or else the one that is not the current deck. Answers which deck, or null if it is not free.
        this.unfollow();
        if (this.plan || this.bothPlaying()) return null;
        this.audioContext = audioContext;
        this.startTicker();
        const deck = decks[which];
        if (deck.playing) return null;

        this.busy++;
        try {
            await deck.fetchPiece(context.piece);
            await deck.load(context.piece, audioContext);
            deck.setLowCut(false);
            this.tracks[which] = context;
            this.cued[which] = true;
        } finally {
            this.busy--;
        }

        this.emit("change");
        return which;
    }

    cuedTrack() {
        // The track that is loaded and waiting on a deck, if there is one.
        const which = ["a", "b"].find((name) => this.cued[name] && !decks[name].playing);
        return which ? this.tracks[which] : null;
    }

    eject(which) {
        // Take a track off a deck that is not playing, which is then free again and shows the crate.
        this.cued[which] = false;
        this.tracks[which] = null;
        this.emit("change");
    }

    async play(context, audioContext, section, how) {
        // Play a track. It goes to the deck that already has it, or else to the one that is free. If another
        // track is playing, `how` says what becomes of it: "cut" stops it as this one starts, "mix" brings
        // this one in with the auto-mix, "mixout" does the same as the playing track nears its end, and
        // "join" starts this one on the other's next bar line and leaves the rest to the operator. Left out,
        // it is "mix" or "cut" as the auto-mix option says.
        this.unfollow();
        this.audioContext = audioContext;
        this.startTicker();
        this.busy++;
        try {
            await this.playOn(context, audioContext, section, how);
        } finally {
            this.busy--;
        }

        this.emit("change");
    }

    async playOn(context, audioContext, section, how) {
        const url = context.piece;

        // A mix that is under way is settled first, unless this is the track it is bringing in.
        if (this.plan) {
            if (this.tracks[this.plan.into] && this.tracks[this.plan.into].piece === url && section == null) return;
            await this.settlePlan();
        }

        const liveDeck = decks[this.live];
        let which = [this.live, other(this.live)].find((name) => decks[name].setUpUrl === url);
        if (which == null) which = liveDeck.playing ? other(this.live) : this.live;
        const deck = decks[which];
        const otherDeck = decks[other(which)];
        this.cued[which] = false; // Whatever was loaded there is now played, or replaced.

        if (!otherDeck.playing) {
            // Nothing else is playing: it is simply played, and its deck is the current one.
            this.settle = null;
            deck.setSync(1);
            deck.setLowCut(false);
            this.tracks[which] = context;
            this.setLive(which, true);
            await deck.start(url, audioContext, section);
            return;
        }

        if (deck.playing) {
            // It is one of two that are playing: started again from the section asked for.
            await deck.start(url, audioContext, section);
            return;
        }

        if (!how || section != null) how = this.autoMix && section == null ? "mix" : "cut";
        await deck.fetchPiece(url);
        this.tracks[which] = context;
        this.settle = null;

        if (how === "cut") {
            deck.setSync(1);
            deck.setLowCut(false);
            await deck.load(url, audioContext);
            await otherDeck.stop();
            otherDeck.setLowCut(false);
            this.setLive(which, true);
            await deck.start(url, audioContext, section);
        } else if (how === "join") {
            this.matchTempo(deck, url, otherDeck);
            await deck.start(url, audioContext, null, () => (otherDeck.playing ? otherDeck.nextBar() : undefined));
        } else {
            await this.startMix(which, url, audioContext, how === "mixout");
        }
    }

    async pause() {
        // Stop everything that is heard. A mix that is under way is given up.
        this.unfollow();
        if (this.plan) this.dropPlan();
        await Promise.all([decks.a.stop(), decks.b.stop()]);
        this.emit("change");
    }

    async resume() {
        // Carry on with the current deck, heard in full.
        this.setLive(this.live, true);
        await decks[this.live].resume();
        this.emit("change");
    }

    async stopDeck(which) {
        // Stop one deck of two that are playing. The other is then the current one. The track that was
        // stopped stays on its deck, loaded, to be started again from the section it was stopped in.
        this.unfollow();
        if (this.plan) this.dropPlan();
        await decks[which].stop();
        decks[which].setLowCut(false);
        if (this.tracks[which]) this.cued[which] = true;
        this.emit("change");
    }

    setLive(which, heardAlone) {
        // Make a deck the current one. `heardAlone` puts the crossfader at its end.
        const changed = this.live !== which;
        this.live = which;
        if (heardAlone) this.setFade(which === "a" ? 0 : 1);
        if (changed) this.emit("live");
    }

    matchTempo(deck, url, toDeck) {
        // Give a deck's track the tempo that another deck is playing at.
        const piece = deck.pieces[url];
        if (piece && toDeck.piece) deck.setSync(toDeck.tempo() / (piece.bpm * deck.base(url)));
    }

    get tempo() {
        // What the tempo dial holds every track to, in beats a minute, or null while each has its own.
        return masterTempo();
    }

    setTempo(bpm) {
        // Turn the tempo dial: both decks play at this tempo, and so does whatever is put on them. Null lets
        // go: each track has its own tempo again, and of two that are playing the other keeps to the current
        // deck's. Not while the auto-mix is bringing a track in, whose timing is worked out ahead.
        if (this.plan) return;
        setMasterTempo(bpm);
        this.settle = null;
        const live = decks[this.live];
        const second = decks[other(this.live)];
        if (bpm != null) {
            live.sync = 1;
            second.sync = 1;
            live.applyMaster();
            second.applyMaster();
        } else {
            live.setSync(1);
            if (live.playing && second.playing && second.piece) this.matchTempo(second, second.piece.url, live);
            else second.setSync(1);
        }
        this.emit("change");
    }

    // ---------- the crossfader ----------

    setFade(fade) {
        this.fade = fade;
        this.applyFade();
    }

    applyFade() {
        // Equal power: the two together are as loud in the middle as either is at its end.
        // A deck that is cut to is heard alone, wherever the crossfader is.
        const fade = this.cut ? (this.cut === "a" ? 0 : 1) : this.fade;
        decks.a.setLevel(Math.cos(fade * Math.PI / 2) * faderGain(this.volume.a));
        decks.b.setLevel(Math.sin(fade * Math.PI / 2) * faderGain(this.volume.b));
    }

    setVolume(which, volume) {
        // A deck's own fader. It is the operator's, and the auto-mix leaves it where it is.
        this.volume[which] = Math.min(1, Math.max(0, volume));
        this.applyFade();
        this.emit("change");
    }

    applyCut() {
        this.applyFade();
        decks.a.letLowThrough(this.cut === "a");
        decks.b.letLowThrough(this.cut === "b");
    }

    setCut(cut, only) {
        // Cut to a deck while its button or key is held. Letting go of one that is not the one held does nothing.
        if (cut === this.cut || (cut == null && only && only !== this.cut)) return;
        if (cut != null) this.unfollow();
        this.cut = cut;
        this.applyCut();
        this.emit("change");
    }

    grab(fade) {
        // The crossfader moved by hand. During an auto-mix that takes it over, until it is handed back.
        this.unfollow();
        if (this.plan && (!this.plan.manual || this.plan.glide)) this.plan = {...this.plan, manual: true, glide: null};
        this.setFade(fade);
        this.emit("change");
    }

    // ---------- the auto-mix ----------

    async startMix(into, url, audioContext, onSection) {
        // From the deck that is playing into the other. The plan is made when the other deck's track is
        // ready, which may take a moment, so that its times are counted from then.
        const out = other(into);
        const outDeck = decks[out];
        const inDeck = decks[into];
        const inPiece = inDeck.pieces[url];
        this.matchTempo(inDeck, url, outDeck);

        const at = () => {
            // If the playing track was stopped meanwhile, this one is simply played.
            if (!outDeck.playing) {
                inDeck.setSync(1);
                this.setLive(into, true);
                return undefined;
            }

            const bar = outDeck.piece.barLength / outDeck.rate;

            // The track comes in on its quiet section. If that is shorter than the blend asked for, it comes
            // in on the sections before it, as far back as it takes.
            const entries = inDeck.getEntries(url);
            const sectionAt = (slot) => inDeck.getSection(url, entries[slot].source);
            let entry = this.quietEntry(inDeck, url);
            let run = Math.floor(sectionAt(entry).bars); // Bars from the start of the section it starts in to the swap.
            while (run < this.blend) {
                let before = entry - 1;
                while (before >= 0 && entries[before].off) before--;
                if (before < 0 || !Number.isInteger(sectionAt(before).bars)) break;
                entry = before;
                run += sectionAt(before).bars;
            }
            const bars = Math.min(this.blend, run);

            // The low end changes decks on a line of the playing track, far enough ahead for the other track
            // to come in first; that is also where the quiet section coming in ends. The line is the end of
            // a section or, so that a long section is not waited out, of a phrase of eight bars in it. A
            // track that is ending is mixed out of where its last section starts.
            const ahead = outDeck.now() + bars * bar + 0.5;
            const swap = onSection ? outDeck.sectionEnd(ahead) : outDeck.phraseEnd(ahead);
            const start = swap - bars * bar;
            const end = swap + Math.max(2, bars / 2) * bar;
            const from = (run - bars) * inPiece.barLength; // How far into the section it starts in.

            this.setFade(out === "a" ? 0 : 1);
            inDeck.setLowCut(true);
            outDeck.setLowCut(false);
            inDeck.setLowCut(false, swap);
            outDeck.setLowCut(true, swap);
            inDeck.lowCutOn = true; // As they are heard now; they change over at the swap (see step).
            outDeck.lowCutOn = false;
            this.swapped = false;
            this.plan = {out, into, start, swap, end, bar};
            this.emit("change");
            return {at: start, section: entry, from};
        };

        await inDeck.start(url, audioContext, null, at);
    }

    quietEntry(deck, url) {
        // Where in a track's order to come in: the first section that is a good deal thinner than the one
        // after it, or failing that the one that is thinnest beside its successor. Notes for each bar is
        // the measure. Sections that are turned off, or that end part of the way through a bar, are passed over.
        const entries = deck.getEntries(url);
        const density = (slot) => {
            const section = deck.getSection(url, entries[slot].source);
            return section.events.length / section.bars;
        };

        let best = null;
        for (let slot = 0; slot < entries.length; slot++) {
            if (entries[slot].off) continue;
            const section = deck.getSection(url, entries[slot].source);
            let next = slot + 1;
            while (next < entries.length && entries[next].off) next++;
            if (next >= entries.length || !Number.isInteger(section.bars) || section.bars < 4) continue;
            const ratio = density(slot) / Math.max(density(next), 0.001);
            if (ratio <= 0.7) return slot;
            if (!best || ratio < best.ratio) best = {slot, ratio};
        }

        if (best) return best.slot;
        const first = entries.findIndex((entry) => !entry.off);
        return Math.max(first, 0);
    }

    dueForNext() {
        // Whether it is time to bring in the next track of a list, with the auto-mix on: the playing track is
        // near enough to its last section for the swap to land where that section starts, so that its ending
        // plays out under the new track.
        const deck = decks[this.live];
        if (!this.autoMix || this.following || this.plan || this.busy || !deck.playing || !deck.piece || deck.loop || decks[other(this.live)].playing) return false;
        const url = deck.piece.url;
        const position = deck.position();
        const entries = deck.getEntries(url).filter((entry) => !entry.off);
        if (!position || entries.length < 2) return false;
        const last = deck.getSection(url, entries[entries.length - 1].source);
        const untilLast = (deck.duration(url) - last.length - position.time) / deck.rate;
        // A few seconds are allowed for the next track to be made ready.
        return untilLast <= this.blend * deck.piece.barLength / deck.rate + 4;
    }

    resumeAuto() {
        // Hand the crossfader back. It glides over a bar from where it was left to where the mix has got to.
        // If the old track should have been out by now, it is given two bars to go.
        const plan = this.plan;
        if (!plan) return;
        const now = decks.a.now();
        const along = plan.out === "a" ? this.fade : 1 - this.fade;
        this.plan = {...plan, manual: false, glide: {at: now, from: along}, end: Math.max(plan.end, now + 2 * plan.bar)};
        this.emit("change");
    }

    cancelAuto() {
        // End the auto-mix and leave things as they are heard now, with the low end of both decks back.
        if (!this.plan) return;
        this.dropPlan();
        this.emit("live"); // The track in the player may not be the one that is heard.
        this.emit("change");
    }

    dropPlan() {
        this.plan = null;
        [decks.a, decks.b].forEach((deck) => {
            deck.clearLowCut();
            deck.setLowCut(false);
        });
    }

    async settlePlan() {
        // End a mix at once, keeping whichever deck is the louder.
        const keep = this.fade < 0.5 ? "a" : "b";
        this.dropPlan();
        if (decks[keep].playing) await decks[other(keep)].stop();
        this.setLive(decks[keep].playing ? keep : other(keep), true);
    }

    finishPlan() {
        // The old track is out. Its deck is free for the next one.
        const plan = this.plan;
        const outDeck = decks[plan.out];
        const inDeck = decks[plan.into];
        this.plan = null;
        // Any punch pad still on, on either deck, is let go: the mix is over.
        outDeck.releasePads();
        inDeck.releasePads();
        outDeck.stop();
        setTimeout(() => { if (!this.plan) outDeck.setLowCut(false); }, 300);
        this.setLive(plan.into, true);

        // The new track kept the old one's tempo to come in. It goes back to its own, gradually.
        if (Math.abs(inDeck.sync - 1) > 0.0001) {
            this.settle = {which: plan.into, from: inDeck.sync, at: inDeck.now(), length: SETTLE_BARS * plan.bar};
        }

        this.emit("change");
    }

    // ---------- keeping time ----------

    startTicker() {
        // A timer in a worker keeps time when the page is in the background, where the page's own timers slow down.
        if (this.ticker) return;
        const source = `setInterval(() => postMessage(0), ${TICK_MS});`;
        this.ticker = new Worker(URL.createObjectURL(new Blob([source], {type: "text/javascript"})));
        this.ticker.onmessage = () => this.step();
    }

    step() {
        if (this.following) {
            // A recorded mix says what the decks do. The current deck is still the louder of two, or the one.
            this.following.step();
            const [a, b] = [decks.a.playing, decks.b.playing];
            if (a && b) this.setLive(this.fade < 0.5 ? "a" : "b");
            else if (a !== b) this.setLive(a ? "a" : "b");
            this.wereBoth = a && b;
            return;
        }

        this.stepPlan();
        this.stepSettle();

        // Of two decks playing by hand, the current one is the louder; of one, it is that one.
        const [a, b] = [decks.a.playing, decks.b.playing];
        if (!this.plan) {
            if (a && b) {
                this.setLive(this.fade < 0.5 ? "a" : "b");
            } else if (a !== b) {
                // One of two has stopped: the one that is left is heard in full, low end and all.
                const left = a ? "a" : "b";
                if (this.wereBoth) {
                    [decks.a, decks.b].forEach((deck) => {
                        deck.clearLowCut();
                        deck.setLowCut(false);
                    });
                    this.setLive(left, true);
                    this.emit("live"); // The track in the player may have been the one that stopped.
                    this.emit("change");
                } else {
                    this.setLive(left);
                }
            }
        }

        this.wereBoth = a && b;
    }

    stepSettle() {
        const settle = this.settle;
        if (!settle) return;
        const deck = decks[settle.which];
        if (this.plan || !deck.playing || decks[other(settle.which)].playing) {
            // Nothing to keep in time with, and nobody to hear the change: its own tempo at once.
            if (!this.plan && !deck.playing) deck.setSync(1);
            this.settle = null;
            return;
        }

        const along = Math.min((deck.now() - settle.at) / settle.length, 1);
        deck.setSync(settle.from + (1 - settle.from) * along);
        if (along >= 1) this.settle = null;
    }

    stepPlan() {
        // Move the crossfader as the plan says: to the middle while the new track comes in, held there
        // until the low end changes decks, then on to the new track's end.
        const plan = this.plan;
        if (!plan) return;
        const outDeck = decks[plan.out];
        const inDeck = decks[plan.into];
        const now = outDeck.now();

        // If the new track was stopped, the plan is off. If the old one has ended or been stopped, the mix
        // is over: after the swap the new track simply has it, before the swap it is cut to.
        if (now > plan.start + 0.5 && !inDeck.playing) {
            this.cancelAuto();
            return;
        }

        if (!outDeck.playing) {
            if (!inDeck.playing) {
                this.cancelAuto();
            } else {
                [outDeck, inDeck].forEach((deck) => deck.clearLowCut());
                inDeck.setLowCut(false);
                this.finishPlan();
            }
            return;
        }

        if (now >= plan.swap && !this.swapped) {
            this.swapped = true;
            inDeck.lowCutOn = false;
            outDeck.lowCutOn = true;
            if (this.cut) this.applyCut(); // A deck that is cut to keeps its low end across the line.
            this.setLive(plan.into); // The new track has the low end: it is the current one from here.
            this.emit("change");
        }

        // While the operator has the crossfader it stays where they put it, and the old track is not stopped.
        if (plan.manual) return;

        const half = (plan.swap - plan.start) / 2;
        let along; // 0 is all the old track, 1 all the new.
        if (now < plan.start) along = 0;
        else if (now < plan.swap) along = Math.min((now - plan.start) / half, 1) * 0.5;
        else along = 0.5 + Math.min((now - plan.swap) / (plan.end - plan.swap), 1) * 0.5;

        // Handed back, the fader glides to its place over a bar.
        const glided = plan.glide ? Math.min((now - plan.glide.at) / plan.bar, 1) : 1;
        if (plan.glide) along = plan.glide.from + (along - plan.glide.from) * glided;
        const fade = plan.out === "a" ? along : 1 - along;
        if (Math.abs(fade - this.fade) > 0.0005) this.setFade(fade);

        if (now >= plan.end && glided >= 1) this.finishPlan();
    }

    apart() {
        // How far deck B's bar lines are from deck A's, in seconds, when both play at one tempo.
        const [a, b] = [decks.a, decks.b];
        if (!a.playing || !b.playing || !a.piece || !b.piece) return null;
        if (Math.abs(a.tempo() - b.tempo()) > 0.001) return null;
        const bar = a.piece.barLength / a.rate;
        const from = a.now() + 1;
        let apart = (b.nextBar(from) - a.nextBar(from)) % bar;
        if (apart > bar / 2) apart -= bar;
        if (apart < -bar / 2) apart += bar;
        return apart;
    }
}

const desk = new Desk();

// For looking at the desk from the browser's console.
window.playnodeDesk = desk;
export default desk;
