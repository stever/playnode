import {actionTypes} from "../actions/visuals";
import {actionTypes as identityActionTypes} from "../actions/identity";

// Kept in the browser, so that they are still there when the page is loaded again: the preset that was
// chosen (only while the presets are not changing by themselves), and where the list of presets was left.
const SELECTED_PRESET = 'selectedPreset';
const PRESETS_POSITION = 'presetsPosition';
const PRESETS_SEARCH = 'presetsSearch';

function getStoredPreset() {
    const id = parseInt(window.localStorage[SELECTED_PRESET]);
    return Number.isInteger(id) ? id : null;
}

function getStoredPosition() {
    try {
        const {offset, limit, orderBy, order} = JSON.parse(window.localStorage[PRESETS_POSITION]);
        if (Number.isInteger(offset) && offset >= 0 && Number.isInteger(limit) && limit > 0
            && typeof orderBy === 'string' && (order === 'asc' || order === 'desc')) {
            return {offset, limit, orderBy, order};
        }
    } catch (error) {
        // Nothing kept, or not as expected.
    }

    return null;
}

function keepPreset(id) {
    if (id == null) {
        window.localStorage.removeItem(SELECTED_PRESET);
    } else {
        window.localStorage[SELECTED_PRESET] = id;
    }
}

const initialState = {
    visualizer: null,
    presetsList: null,
    presetsPosition: getStoredPosition(), // Where the list was left: {offset, limit, orderBy, order}, or null.
    currentPresetID: getStoredPreset(),
    currentPreset: null,
    currentPresetName: null,
    isRendering: false,
    isHidden: true, // Follows playback, e.g. hidden when paused.
    visualsOff: window.localStorage.visualsOff === 'true', // Chosen by the user. Stays off during playback.
    contentsHidden: false,
    autoPresetChange: getStoredPreset() == null, // A preset that was chosen stays until this is turned on again.
    directed: false, // The section that is playing has visuals chosen for it, so none are picked at random.
    favouritesOnly: window.localStorage.favouritesOnly === 'true', // Applies to the list and automatic changes.
    favourites: [], // Preset IDs. Always empty unless logged in.
    presetsSearch: window.localStorage[PRESETS_SEARCH] || '', // Applies to the presets list only.
};

function createdVisualizer(state, action) {
    return {
        ...state,
        visualizer: action.visualizer
    };
}

function receivedPresetsList(state, action) {
    const {offset, limit, orderBy, order} = action.data;
    const presetsPosition = {offset, limit, orderBy, order};
    window.localStorage[PRESETS_POSITION] = JSON.stringify(presetsPosition);
    return {
        ...state,
        presetsList: action.data,
        presetsPosition
    };
}

function receivedRandomPresetID(state, action) {
    // Skipping to another while they are not changing by themselves is a choice too.
    if (!state.autoPresetChange) keepPreset(action.preset);
    return {
        ...state,
        currentPresetID: action.preset
    };
}

function changePreset(state, action) {
    keepPreset(action.id);
    return {
        ...state,
        currentPresetID: action.id,
        autoPresetChange: false
    };
}

function showPreset(state, action) {
    return {
        ...state,
        currentPresetID: action.id
    };
}

function setDirected(state, action) {
    return {
        ...state,
        directed: action.directed
    };
}

function receivedPreset(state, action) {
    return {
        ...state,
        currentPreset: action.preset,
        currentPresetName: action.name
    };
}

function startRendering(state, action) {
    return {
        ...state,
        isRendering: true
    };
}

function hideContents(state, action) {
    return {
        ...state,
        contentsHidden: true
    };
}

function unhideContents(state, action) {
    return {
        ...state,
        contentsHidden: false
    };
}

function hideVisuals(state, action) {
    return {
        ...state,
        isHidden: true
    };
}

function unhideVisuals(state, action) {
    return {
        ...state,
        isHidden: false
    };
}

function setVisualsOff(state, action) {
    window.localStorage.visualsOff = action.visualsOff;
    return {
        ...state,
        visualsOff: action.visualsOff
    };
}

function enableAutoPresetChange(state, action) {
    keepPreset(null);
    return {
        ...state,
        autoPresetChange: true
    };
}

function disableAutoPresetChange(state, action) {
    keepPreset(state.currentPresetID);
    return {
        ...state,
        autoPresetChange: false
    };
}

function setFavouritesOnly(state, action) {
    window.localStorage.favouritesOnly = action.favouritesOnly;
    return {
        ...state,
        favouritesOnly: action.favouritesOnly
    };
}

function setPresetsSearch(state, action) {
    if (action.search) {
        window.localStorage[PRESETS_SEARCH] = action.search;
    } else {
        window.localStorage.removeItem(PRESETS_SEARCH);
    }

    return {
        ...state,
        presetsSearch: action.search
    };
}

function receivedFavourites(state, action) {
    return {
        ...state,
        favourites: action.ids
    };
}

function setFavourite(state, action) {
    const favourites = state.favourites.filter(id => id !== action.id);
    if (action.isFavourite) favourites.push(action.id);
    return {
        ...state,
        favourites
    };
}

function favouriteFailed(state, action) {
    return setFavourite(state, {id: action.id, isFavourite: !action.isFavourite});
}

function loggedOut(state, action) {
    window.localStorage.removeItem('favouritesOnly');
    return {
        ...state,
        favourites: [],
        favouritesOnly: false
    };
}

const actionsMap = {
    [actionTypes.createdVisualizer]: createdVisualizer,
    [actionTypes.receivedPresetsList]: receivedPresetsList,
    [actionTypes.receivedRandomPresetID]: receivedRandomPresetID,
    [actionTypes.changePreset]: changePreset,
    [actionTypes.showPreset]: showPreset,
    [actionTypes.setDirected]: setDirected,
    [actionTypes.receivedPreset]: receivedPreset,
    [actionTypes.startRendering]: startRendering,
    [actionTypes.hideContents]: hideContents,
    [actionTypes.unhideContents]: unhideContents,
    [actionTypes.hideVisuals]: hideVisuals,
    [actionTypes.unhideVisuals]: unhideVisuals,
    [actionTypes.setVisualsOff]: setVisualsOff,
    [actionTypes.enableAutoPresetChange]: enableAutoPresetChange,
    [actionTypes.disableAutoPresetChange]: disableAutoPresetChange,
    [actionTypes.setFavouritesOnly]: setFavouritesOnly,
    [actionTypes.setPresetsSearch]: setPresetsSearch,
    [actionTypes.receivedFavourites]: receivedFavourites,
    [actionTypes.setFavourite]: setFavourite,
    [actionTypes.favouriteFailed]: favouriteFailed,
    [identityActionTypes.loggedOut]: loggedOut,
};

export default function reducer(state = initialState, action) {
    const reducerFunction = actionsMap[action.type];
    return reducerFunction ? reducerFunction(state, action) : state;
}
