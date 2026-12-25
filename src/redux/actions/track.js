export const actionTypes = {
    playTrack: 'track/playTrack',
    playMix: 'track/playMix',
    pause: 'track/pause',
    resume: 'track/resume',
    getTrackList: 'track/getTrackList',
    receivedTrackList: 'track/receivedTrackList',
    getTrackDetails: 'track/getTrackDetails',
    receivedTrackDetails: 'track/receivedTrackDetails',
    createdAudioContext: 'track/createdAudioContext',
    createdAudioSourceNode: 'track/createdAudioSourceNode',
    timeUpdated: 'track/timeUpdated',
    trackEnded: 'track/trackEnded',
    trackFailed: 'track/trackFailed',
    loadPlaylist: 'track/loadPlaylist',
    nowPlaying: 'track/nowPlaying',
    setPageTracks: 'track/setPageTracks',
    previous: 'track/previous',
    next: 'track/next',
};

export const playTrack = (trackContext, section, how) => ({
    type: actionTypes.playTrack,
    trackContext,
    section, // Where to start from. Leave out to start where the track was stopped, or at its beginning.
    how // What becomes of a track that is playing: "cut", "mix" or "join" (see desk.js). Leave out for the listener's choice.
});

// Play back a mix that was written down (see recording.js).
export const playMix = (mix) => ({
    type: actionTypes.playMix,
    mix
});

// The track that is heard is not the one the player has: a mix was given up, or made by hand.
export const nowPlaying = (trackContext) => ({
    type: actionTypes.nowPlaying,
    trackContext
});

export const pause = () => ({
    type: actionTypes.pause
});

export const resume = () => ({
    type: actionTypes.resume
});

export const getTrackList = () => ({
    type: actionTypes.getTrackList
});

export const receivedTrackList = (trackList) => ({
    type: actionTypes.receivedTrackList,
    trackList
});

export const getTrackDetails = (trackSlug) => ({
    type: actionTypes.getTrackDetails,
    trackSlug
});

export const receivedTrackDetails = (cachedTrackDetails) => ({
    type: actionTypes.receivedTrackDetails,
    cachedTrackDetails
});

export const createdAudioContext = (audioContext) => ({
    type: actionTypes.createdAudioContext,
    audioContext
});

export const createdAudioSourceNode = (audioSourceNode) => ({
    type: actionTypes.createdAudioSourceNode,
    audioSourceNode
});

export const timeUpdated = (time, duration) => ({
    type: actionTypes.timeUpdated,
    time,
    duration // How long the track lasts with its sections in the order they are in now.
});

export const trackEnded = () => ({
    type: actionTypes.trackEnded
});

export const trackFailed = () => ({
    type: actionTypes.trackFailed
});

export const loadPlaylist = (playlist) => ({
    type: actionTypes.loadPlaylist,
    playlist
});

export const setPageTracks = (tracks) => ({
    type: actionTypes.setPageTracks,
    tracks
});

// With `byTrack` these go to another track of the list that is playing; without, to another section of the track.
export const previous = (byTrack = false) => ({
    type: actionTypes.previous,
    byTrack
});

export const next = (byTrack = false) => ({
    type: actionTypes.next,
    byTrack
});
