import axios from "axios";

// Presets that have been fetched, by ID, so that one chosen for a section of a track is ready to show
// the moment the section starts.
const presetCache = {};

export function fetchPreset(id) {
    // An id is a whole number. It comes from a remix's settings, a mix or a room, and goes into an address:
    // anything else could ask for some other address of the site and have its answer treated as a preset.
    if (!/^[0-9]{1,15}$/.test(String(id))) return Promise.reject(new Error("Not a preset"));
    if (!presetCache[id]) {
        presetCache[id] = axios.get(`/api/presets/${id}`).then((response) => response.data).catch((error) => {
            delete presetCache[id];
            throw error;
        });
    }

    return presetCache[id];
}
