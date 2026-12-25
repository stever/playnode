import {eventChannel} from "redux-saga";
import {take, takeLatest, put, select, call} from "redux-saga/effects";
import axios from "axios";
import {
    actionTypes,
    receivedTrackList,
    receivedTrackDetails,
    playTrack,
    pause,
    nowPlaying,
    timeUpdated,
    createdAudioContext,
    createdAudioSourceNode,
    trackEnded,
    trackFailed,
} from "../actions/track";
import {
    unhideVisuals,
    hideVisuals,
    showPreset,
    setDirected,
} from "../actions/visuals";
import {PlayState} from "../../PlayState";
import engine, {forgetStart} from "../../engine";
import desk from "../../desk";
import {fetchPreset} from "../../presets";
import {Replay} from "../../recording";
import {loadSettings} from "../../trackSettings";

// NOTE: A track is not an audio file. It is played by a synth engine (see engine.js). There are two, the
// decks of the mixing desk (see desk.js), which is what the player controls: play and pause start and stop
// what is heard, and previous and next move between a track's sections or between tracks.

export function* watchForGetTrackListActions() {
    yield takeLatest(actionTypes.getTrackList, handleGetTrackListAction);
}

export function* watchForGetTrackDetailsActions() {
    yield takeLatest(actionTypes.getTrackDetails, handleGetTrackDetailsAction);
}

export function* watchForPlayTrackActions() {
    yield takeLatest(actionTypes.playTrack, handlePlayTrackAction);
}

export function* watchForPlayMixActions() {
    yield takeLatest(actionTypes.playMix, handlePlayMixAction);
}

export function* watchForCreatedAudioSourceNodeActions() {
    yield takeLatest(actionTypes.createdAudioSourceNode, handleCreatedAudioSourceNodeAction);
}

export function* watchForPauseActions() {
    yield takeLatest(actionTypes.pause, handlePauseAction);
}

export function* watchForResumeActions() {
    yield takeLatest(actionTypes.resume, handleResumeAction);
}

export function* watchForNextActions() {
    yield takeLatest(actionTypes.next, handleNextAction);
}

export function* watchForPreviousActions() {
    yield takeLatest(actionTypes.previous, handlePreviousAction);
}

export function* watchForTrackEndedActions() {
    yield takeLatest(actionTypes.trackEnded, handleTrackEndedAction);
}

function* handleGetTrackListAction() {
    const response = yield axios.get('/api/tracks');
    yield put(receivedTrackList(response.data));
}

function* handleGetTrackDetailsAction(action) {
    // A track is asked for with the login: a remix may be private to its maker, and what may be done with
    // any track (remix it, choose its licence) depends on who asks.
    const slug = action.trackSlug;
    try {
        const {authToken} = yield select((state) => state.identity);
        const headers = authToken ? {'Authorization': `Bearer ${authToken}`} : {};
        let response;
        const parts = slug.split("/");
        if (parts.length === 1) {
            response = yield axios.get(`/api/tracks/${encodeURIComponent(slug)}`, {headers});
        } else if (parts[0] === "remix") {
            // A remix by the key that the server knows it by: one whose user has no handle, or an old link.
            response = yield axios.get(`/api/remixes/${encodeURIComponent(parts[1])}`, {headers});
        } else {
            // A remix by its address: its user's handle and its own name.
            response = yield axios.get(`/api/users/${encodeURIComponent(parts[0])}/remixes/${encodeURIComponent(parts[1])}`, {headers});
        }
        // It may have been asked for by an address that is not its address now: the page goes on to that.
        if (response.data.slug !== slug) {
            yield put(receivedTrackDetails({slug, movedTo: response.data.slug}));
        }

        yield put(receivedTrackDetails(response.data));
    } catch (error) {
        // NOTE: An uncaught error here would end the saga, and no more tracks could be shown.
        yield put(receivedTrackDetails({slug, missing: true}));
    }
}

function* theAudioContext() {
    // Create audio context first time a track is played. The engine and the visuals share it.
    const track = yield select((state) => state.track);
    let audioContext = track.audioContext;
    if (!audioContext) {
        const AudioContext = window.AudioContext // Default
            || window.webkitAudioContext // Safari and old versions of Chrome
            || false;
        console.assert(AudioContext);
        // The tracks were made at this sample rate.
        audioContext = new AudioContext({sampleRate: 48000, latencyHint: 'interactive'});
        yield(put(createdAudioContext(audioContext)));
    }

    return audioContext;
}

function* handlePlayMixAction(action) {
    // A mix that was written down is played back by the desk, which does what the mix says.
    const audioContext = yield* theAudioContext();

    try {
        // What is given is a mix that was kept, or something that follows a room's mix as it is made
        // (see rooms.js), which starts and names its first track in the same way.
        const replay = typeof action.mix.start === "function" ? action.mix : new Replay(action.mix);
        yield call([replay, replay.start], audioContext);
        const first = replay.firstTrack();
        if (first) yield put(nowPlaying(first));
        yield put(createdAudioSourceNode(engine.outputNode));
    } catch (error) {
        console.error('Unable to play the mix:', error);
        desk.unfollow();
        yield put(trackFailed());
        yield put(hideVisuals());
    }
}

function* handlePlayTrackAction(action) {
    const audioContext = yield* theAudioContext();

    // A remix started from the page's tracks has not had its own changes fetched: get them, then play it.
    if (action.trackContext.remixKey && action.trackContext.settings === undefined) {
        try {
            const {authToken} = yield select((state) => state.identity);
            const headers = authToken ? {'Authorization': `Bearer ${authToken}`} : {};
            const response = yield axios.get(`/api/remixes/${encodeURIComponent(action.trackContext.remixKey)}`, {headers});
            yield put(playTrack({...action.trackContext, settings: response.data.settings}, action.section, action.how));
        } catch (error) {
            console.error('Unable to play the remix:', error);
        }
        return;
    }

    try {
        // The track as it should be for this listener: its own settings over its piece, then theirs.
        // The track's page does this too; a track started from a list has not been through it.
        const {piece, trackSlug, settings} = action.trackContext;
        yield call([engine, engine.fetchPiece], piece);
        const {authToken} = yield select((state) => state.identity);
        yield call(loadSettings, piece, trackSlug, authToken, settings);

        // The desk puts it on the deck that is free, and cuts or mixes it in over a track that is playing.
        try {
            yield call([desk, desk.play], action.trackContext, audioContext, action.section, action.how);
        } finally {
            forgetStart();
        }
        yield put(createdAudioSourceNode(engine.outputNode));

        // A track started by hand beside one that is playing is not yet the one that is heard: the player
        // goes on naming the current deck's track until the crossfader says otherwise.
        const onAir = desk.tracks[desk.live];
        if (!desk.plan && desk.bothPlaying() && onAir && onAir.trackSlug !== action.trackContext.trackSlug) {
            yield put(nowPlaying(onAir));
        }
    } catch (error) {
        // NOTE: An uncaught error here would end the saga, and no more tracks could be played.
        console.error('Unable to play track:', action.trackContext.piece, error);
        yield put(trackFailed());
        yield put(hideVisuals());
    }
}

function* handleCreatedAudioSourceNodeAction() {
    yield put(unhideVisuals());

    // Follow the engine: where it is in the track, and when the track has played to its end.
    const chan = yield eventChannel(emitter => {
        const timer = setInterval(() => emitter({type: 'time'}), 250);
        const off = engine.on((type) => emitter({type}));
        const offDesk = desk.on((type) => { if (type === 'live' || type === 'followed' || type === 'visual') emitter({type}); });

        return () => {
            clearInterval(timer);
            off();
            offDesk();
        };
    });

    // The visual last asked for by the track's sections. A visual chosen by hand in the meantime stays
    // until the track asks for a different one.
    let directedID = null;
    let broughtInAfter = null; // The track after which the next one has been asked for, with the auto-mix on.

    try {
        while (true) {
            const event = yield take(chan);

            // Show the visual chosen for the section that is sounding, if it has any. A section with
            // several shows each for an equal share of its bars.
            // The deck that is heard: the current one.
            const heard = desk.liveDeck;
            // A mix that is followed says what is shown, if its visuals were written down: then neither the
            // tracks' sections nor chance choose them.
            const followed = !!(desk.following && desk.following.hasVisuals);
            const visual = followed ? null : heard.visualNow();
            const visuals = yield select((state) => state.visuals);
            if ((followed || visual != null) !== visuals.directed) {
                yield put(setDirected(followed || visual != null));
            }
            if (event.type === 'visual' && desk.visual != null && desk.visual !== visuals.currentPresetID) {
                yield put(showPreset(desk.visual));
            }
            if (visual == null) {
                directedID = null;
            } else if (visual.id !== directedID) {
                // Have the visuals of every section ready, so that each cuts in on its bar.
                Object.values(heard.visuals[heard.piece.url] || {}).forEach((list) =>
                    list.forEach((other) => fetchPreset(other.id).catch(() => {})));

                directedID = visual.id;
                if (visual.id !== visuals.currentPresetID) yield put(showPreset(visual.id));
            }

            const track = yield select((state) => state.track);

            if (event.type === 'ended') {
                // A track that ends while another plays was mixed out of: the list has already moved on.
                // While a recorded mix is followed, the mix says what comes next.
                if (!desk.anyPlaying() && !desk.following) yield put(trackEnded());
            } else if (event.type === 'followed') {
                // A recorded mix has played to its end: the player rests on its last track.
                if (!desk.anyPlaying()) yield put(pause());
            } else if (event.type === 'live') {
                // The player names the track that is heard. It may not be the one last asked for, if a mix
                // was given up or made by hand.
                const onAir = desk.tracks[desk.live];
                const named = track.trackContext;
                if (desk.anyPlaying() && onAir && track.playState === PlayState.Playing
                    && (named ? onAir.trackSlug !== named.trackSlug || (desk.following && onAir.piece !== named.piece) : !!desk.following)) {
                    yield put(nowPlaying(onAir));
                }
            } else {
                // The time shown is of the track that the player names, which may still be coming in.
                const shown = track.trackContext ? desk.deckOf(track.trackContext.piece) : heard;
                const position = shown.position();
                const duration = shown.piece ? shown.duration(shown.piece.url) : null;
                if (position && (shown.playing || event.type === 'change') && (Math.floor(position.time) !== Math.floor(track.trackTimeElapsed)
                    || duration !== track.trackDuration)) {
                    yield put(timeUpdated(position.time, duration));
                }

                // With the auto-mix on, the next track of the list is brought in before this one ends.
                // A track that is loaded and waiting on the other deck comes before the list.
                const next = neighbourInPlaylist(track, 1);
                const waiting = desk.cuedTrack();
                if ((next || waiting) && track.trackContext && broughtInAfter !== track.trackContext.trackSlug
                    && track.playState === PlayState.Playing && desk.dueForNext()) {
                    broughtInAfter = track.trackContext.trackSlug;
                    if (waiting) yield put(playTrack(waiting, undefined, "mixout"));
                    else yield* playFromList(next, "mixout");
                } else if (track.trackContext && broughtInAfter && broughtInAfter !== track.trackContext.trackSlug
                    && !desk.plan) {
                    broughtInAfter = null;
                }
            }
        }
    } finally {
        chan.close();
    }
}

function* handlePauseAction() {
    yield put(hideVisuals());
    yield call([desk, desk.pause]);
}

function* handleResumeAction() {
    yield put(unhideVisuals());
    // The track was taken off its deck while paused: it is put back on and played.
    if (!desk.tracks[desk.live]) {
        const {trackContext} = yield select((state) => state.track);
        if (trackContext) {
            yield put(playTrack(trackContext));
            return;
        }
    }
    yield call([desk, desk.resume]);
}

function* handleNextAction(action) {
    // On a track's project page the buttons move between its sections; anywhere else, between the tracks
    // of the list that it was started from.
    if (!action.byTrack) {
        engine.step(1);
        return;
    }

    const track = yield select((state) => state.track);
    if (track.playState === PlayState.Loading) return;
    yield* playFromList(neighbourInPlaylist(track, 1));
}

function* handlePreviousAction(action) {
    if (!action.byTrack) {
        engine.step(-1);
        return;
    }

    const track = yield select((state) => state.track);
    if (track.playState === PlayState.Loading) return;
    const before = neighbourInPlaylist(track, -1);
    if (before) {
        yield* playFromList(before);
    } else if (desk.liveDeck.piece) {
        // The first of the list: back to the start of it.
        desk.liveDeck.jump(Math.max(desk.liveDeck.nextEnabled(-1), 0));
    }
}

function* handleTrackEndedAction() {
    // Play the next track on the list, if there is one.
    const track = yield select((state) => state.track);
    const next = neighbourInPlaylist(track, 1);
    if (next != null) {
        yield* playFromList(next);
    } else if (track.playState !== PlayState.Playing) {
        yield put(hideVisuals());
    }
}

function neighbourInPlaylist(state, by) {
    // The track after the one in the player (or before it, with -1) in the list that is playing, if any.
    const {playlist, trackContext} = state;
    if (!trackContext) return null;
    const at = playlist.findIndex((track) => track.trackSlug === trackContext.trackSlug);
    return at < 0 ? null : (playlist[at + by] || null);
}

function* playFromList(entry, how) {
    // A list does not carry what each remix changes about its piece, which is most of what it is: that is
    // fetched when its turn comes.
    let trackContext = entry;
    if (entry.remixKey && entry.settings === undefined) {
        try {
            const {authToken} = yield select((state) => state.identity);
            const headers = authToken ? {'Authorization': `Bearer ${authToken}`} : {};
            const response = yield axios.get(`/api/remixes/${encodeURIComponent(entry.remixKey)}`, {headers});
            trackContext = {...entry, settings: response.data.settings};
        } catch (error) {
            console.error('Unable to play the remix:', error);
            return;
        }
    }

    // From its start, unless it is mixed in over a track that is playing, which chooses where it comes in.
    const mixedIn = desk.autoMix && desk.anyPlaying();
    yield put(playTrack(trackContext, mixedIn ? undefined : 0, how));
}
