import {actionTypes} from "../actions/track";
import {PlayState} from "../../PlayState";

const initialState = {
    trackList: null, // Every track on the site. Null until it has loaded.
    cachedTrackDetails: {},
    selectedTrackDetailsKey: null,
    playState: PlayState.Initial,
    trackContext: null,
    audioContext: null,
    audioSourceNode: null,
    trackTimeElapsed: 0,
    trackDuration: null, // Null until the track has been played.
    playlist: [],
    pageTracks: [], // Tracks on the current page, for when play is pressed before choosing one.
    hasNext: false,
};

function playTrack(state, action) {
    const playlist = state.playlist;
    for (let i = 0; i < playlist.length; i++) {
        const track = playlist[i];
        track.isPlaying = track.trackSlug === action.trackContext.trackSlug;
    }

    return {
        ...state,
        playState: PlayState.Loading,
        trackContext: action.trackContext,
        hasNext: true // There is always a next section; whether there is a next track, the player works out.
    };
}

function nowPlaying(state, action) {
    return {
        ...state,
        trackContext: action.trackContext,
        playlist: state.playlist.map((track) => ({...track, isPlaying: track.trackSlug === action.trackContext.trackSlug})),
    };
}

function pause(state, action) {
    return {
        ...state,
        playState: PlayState.Paused,
    };
}

function resume(state, action) {
    return {
        ...state,
        playState: PlayState.Playing,
    };
}

function receivedTrackList(state, action) {
    return {...state, trackList: action.trackList};
}

function receivedTrackDetails(state, action) {
    // A new object each time, so that a page showing the track is drawn again when its details change.
    const key = action.cachedTrackDetails.slug;
    return {
        ...state,
        selectedTrackDetailsKey: key,
        cachedTrackDetails: {...state.cachedTrackDetails, [key]: action.cachedTrackDetails}
    };
}

function createdAudioContext(state, action) {
    return {
        ...state,
        audioContext: action.audioContext
    };
}

function createdAudioSourceNode(state, action) {
    return {
        ...state,
        audioSourceNode: action.audioSourceNode,
        playState: PlayState.Playing,
    };
}

function timeUpdated(state, action) {
    return {
        ...state,
        trackTimeElapsed: action.time,
        trackDuration: action.duration,
    };
}

function trackEnded(state, action) {
    return {
        ...state,
        playState: PlayState.Finished,
        trackTimeElapsed: 0,
    };
}

function trackFailed(state, action) {
    return {
        ...state,
        playState: PlayState.Error,
        trackTimeElapsed: 0,
    };
}

function loadPlaylist(state, action) {
    return {
        ...state,
        playlist: action.playlist
    };
}

function setPageTracks(state, action) {
    return {
        ...state,
        pageTracks: action.tracks
    };
}

const actionsMap = {
    [actionTypes.playTrack]: playTrack,
    [actionTypes.nowPlaying]: nowPlaying,
    [actionTypes.pause]: pause,
    [actionTypes.resume]: resume,
    [actionTypes.receivedTrackList]: receivedTrackList,
    [actionTypes.receivedTrackDetails]: receivedTrackDetails,
    [actionTypes.createdAudioContext]: createdAudioContext,
    [actionTypes.createdAudioSourceNode]: createdAudioSourceNode,
    [actionTypes.timeUpdated]: timeUpdated,
    [actionTypes.trackEnded]: trackEnded,
    [actionTypes.trackFailed]: trackFailed,
    [actionTypes.loadPlaylist]: loadPlaylist,
    [actionTypes.setPageTracks]: setPageTracks,
};

export default function reducer(state = initialState, action) {
    const reducerFunction = actionsMap[action.type];
    return reducerFunction ? reducerFunction(state, action) : state;
}
