export const actionTypes = {
    createdVisualizer: 'visuals/createdVisualizer',
    getPresetsList: 'visuals/getPresetsList',
    receivedPresetsList: 'visuals/receivedPresetsList',
    getRandomPresetID: 'visuals/getRandomPresetID',
    receivedRandomPresetID: 'visuals/receivedRandomPresetID',
    changePreset: 'visuals/changePreset',
    showPreset: 'visuals/showPreset',
    setDirected: 'visuals/setDirected',
    getPreset: 'visuals/getPreset',
    receivedPreset: 'visuals/receivedPreset',
    startRendering: 'visuals/startRendering',
    hideContents: 'visuals/hideContents',
    unhideContents: 'visuals/unhideContents',
    hideVisuals: 'visuals/hideVisuals',
    unhideVisuals: 'visuals/unhideVisuals',
    enableAutoPresetChange: 'visuals/enableAutoPresetChange',
    disableAutoPresetChange: 'visuals/disableAutoPresetChange',
    setVisualsOff: 'visuals/setVisualsOff',
    setFavouritesOnly: 'visuals/setFavouritesOnly',
    setPresetsSearch: 'visuals/setPresetsSearch',
    receivedFavourites: 'visuals/receivedFavourites',
    setFavourite: 'visuals/setFavourite',
    favouriteFailed: 'visuals/favouriteFailed',
};

export const createdVisualizer = (visualizer) => ({
    type: actionTypes.createdVisualizer,
    visualizer
});

export const getPresetsList = (offset, limit, orderBy, order) => ({
    type: actionTypes.getPresetsList,
    offset, limit, orderBy, order
});

export const receivedPresetsList = (data) => ({
    type: actionTypes.receivedPresetsList,
    data
});

export const getRandomPresetID = () => ({
    type: actionTypes.getRandomPresetID
});

export const receivedRandomPresetID = (preset) => ({
    type: actionTypes.receivedRandomPresetID,
    preset
});

export const changePreset = (id) => ({
    type: actionTypes.changePreset,
    id
});

// Show a preset without turning off the automatic changes, as choosing one from the list does.
export const showPreset = (id) => ({
    type: actionTypes.showPreset,
    id
});

// Whether the track that is playing is choosing the visuals, section by section.
export const setDirected = (directed) => ({
    type: actionTypes.setDirected,
    directed
});

export const getPreset = (id) => ({
    type: actionTypes.getPreset,
    id
});

export const receivedPreset = (name, preset) => ({
    type: actionTypes.receivedPreset,
    name, preset
});

export const startRendering = () => ({
    type: actionTypes.startRendering
});

export const hideContents = () => ({
    type: actionTypes.hideContents
});

export const unhideContents = () => ({
    type: actionTypes.unhideContents
});

export const hideVisuals = () => ({
    type: actionTypes.hideVisuals
});

export const unhideVisuals = () => ({
    type: actionTypes.unhideVisuals
});

export const setVisualsOff = (visualsOff) => ({
    type: actionTypes.setVisualsOff,
    visualsOff
});

export const enableAutoPresetChange = () => ({
    type: actionTypes.enableAutoPresetChange
});

export const disableAutoPresetChange = () => ({
    type: actionTypes.disableAutoPresetChange
});

export const setFavouritesOnly = (favouritesOnly) => ({
    type: actionTypes.setFavouritesOnly,
    favouritesOnly
});

export const setPresetsSearch = (search) => ({
    type: actionTypes.setPresetsSearch,
    search
});

export const receivedFavourites = (ids) => ({
    type: actionTypes.receivedFavourites,
    ids
});

export const setFavourite = (id, isFavourite) => ({
    type: actionTypes.setFavourite,
    id, isFavourite
});

export const favouriteFailed = (id, isFavourite) => ({
    type: actionTypes.favouriteFailed,
    id, isFavourite
});
