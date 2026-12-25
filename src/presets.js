import axios from "axios";

// Presets that have been fetched, by ID, so that one chosen for a section of a track is ready to show
// the moment the section starts.
const presetCache = {};

export function fetchPreset(id) {
    if (!presetCache[id]) {
        presetCache[id] = axios.get(`/api/presets/${id}`).then((response) => response.data).catch((error) => {
            delete presetCache[id];
            throw error;
        });
    }

    return presetCache[id];
}
