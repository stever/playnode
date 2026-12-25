// What a track is, over the notes and sounds of its piece, comes in two layers.
// The track's own settings are what its maker changed about the piece: every listener starts from them.
// A listener's settings are what they have changed in turn. For a logged-in user they are kept on the server
// and put back when they return; without a login they last only until the page is closed.
// The reset button puts a track back to its own settings.
import axios from "axios";
import engine from "./engine";
import {snapshot, startHistory, stepHistory} from "./history";

const SAVE_DELAY_MS = 800;

const bases = {}; // Track URL to its own settings: {json, settings, snapshot}.
const loaded = {}; // Track URL to the login whose settings were last fetched for it.
let applying = false; // True while settings from the server are being applied, which is not a change to keep.
let timer = null;

const headers = (token) => ({'Authorization': `Bearer ${token}`});
const address = (slug) => `/api/me/tracks/${encodeURIComponent(slug)}`;

// A remix is a track of a user's own. What its maker changes about it is kept as the remix itself, not as
// something of theirs laid over it. Nothing is kept for anyone else who changes it.
// A remix's files are served under an address of its own, which holds the key that the server knows it by.
const isRemix = (url) => url.startsWith("/remixes/");
const remixAddress = (url) => `/api/me/remixes/${encodeURIComponent(url.split("/")[2])}`;

function apply(url, settings) {
    applying = true;
    try {
        engine.applySettings(url, settings);
    } finally {
        applying = false;
    }
}

function differs(url) {
    // Whether the listener has changed anything about the track, other than which sounds are open.
    return !bases[url] || snapshot(url) !== bases[url].snapshot;
}

export async function loadSettings(url, slug, token, base) {
    // Make a track as it should be for this listener. Its piece must have been fetched.
    // First the track's own settings, once for each time the page is opened (and again if they have been
    // changed since): what the listener has done since is not lost by coming back to the track.
    const json = JSON.stringify(base || {});
    if (!bases[url] || bases[url].json !== json) {
        apply(url, base || {});
        bases[url] = {json, settings: base || {}, snapshot: snapshot(url)};
        startHistory(url); // Undo goes back as far as the track's own settings, not past them.
        delete loaded[url];
    }

    // Then the user's settings for the track, once for each login.
    // Changes made before logging in are kept if the user has nothing saved for the track.
    if (!token || loaded[url] === token || isRemix(url)) return;
    loaded[url] = token;

    try {
        const response = await axios.get(address(slug), {headers: headers(token)});
        const mine = response.data;
        const keys = Object.keys(mine);

        if (keys.length === 1 && keys[0] === "open") {
            // Only which sounds were open was kept: the track is otherwise as its maker has it now.
            apply(url, {...bases[url].settings, open: mine.open});
            startHistory(url);
        } else if (keys.length > 0) {
            apply(url, engine.withoutIdleCopies(url, mine));
            startHistory(url); // Undo goes back as far as what was saved, not past it.
        } else if (differs(url)) {
            await saveSettings(url, slug, token);
        }
    } catch (error) {
        delete loaded[url];
        console.error('Unable to get the saved settings of the track:', error);
    }
}

async function saveSettings(url, slug, token, own) {
    if (isRemix(url)) {
        if (!own) return;
        try {
            await axios.put(remixAddress(url), {settings: engine.getSettings(url)}, {headers: headers(token)});
        } catch (error) {
            console.error('Unable to save the remix:', error);
        }
        return;
    }

    // A track that the listener has not changed has nothing kept for it but which sounds are open, so that
    // it follows the track's own settings when its maker changes them.
    const settings = engine.getSettings(url);
    const kept = differs(url) ? settings : (settings.open ? {open: settings.open} : {});

    try {
        await axios.put(address(slug), kept, {headers: headers(token)});
    } catch (error) {
        console.error('Unable to save the settings of the track:', error);
    }
}

export function watchSettings(url, slug, getToken, own) {
    // Save a little after each change, while logged in. Answers a function that stops watching.
    // `own` says that the track is a remix of the listener's own, which is then what is saved.
    return engine.on((type) => {
        if (type !== "settings" || applying) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
            const token = getToken();
            if (token) saveSettings(url, slug, token, own);
        }, SAVE_DELAY_MS);
    });
}

export async function resetSettings(url, slug, token) {
    // Put the track back to its own settings, and forget what was saved for the listener.
    clearTimeout(timer);
    apply(url, bases[url] ? bases[url].settings : {});
    stepHistory(url); // Putting everything back is one step, which undo takes back.

    if (token) {
        try {
            await axios.delete(address(slug), {headers: headers(token)});
        } catch (error) {
            console.error('Unable to remove the saved settings of the track:', error);
        }
    }
}
