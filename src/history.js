// Undo and redo for what a listener changes about a track: its dials, tempo, mutes, effects, visuals, the
// order of its sections and the sections they have made. Every change can be taken back, one at a time, as
// far as the track as it was when the page was opened (or as it was last fetched for a login), and put on
// again. A change made after taking some back clears what could have been put on again.
// It is kept only while the page is open. Which sounds are open on the page is not a change to undo.
import engine from "./engine";

const QUIET_MS = 400; // A dial that is being turned makes many changes; they count as one once it rests.

const histories = {}; // Track URL to {undo: [snapshot, ...], redo: [...], current: snapshot, timer}.
const listeners = new Set();
let restoring = false; // True while a step is being taken back or put on, which is not itself a change.

export function snapshot(url) {
    // Everything that has been changed about a track, as text to compare. Which sounds are open is left out.
    const settings = engine.getSettings(url);
    delete settings.open;
    return JSON.stringify(settings);
}

function history(url) {
    return histories[url] = histories[url] || {undo: [], redo: [], current: snapshot(url), timer: null};
}

function tell() {
    listeners.forEach((listener) => listener());
}

function commit(url) {
    // Keep the track as it is now as a step, if it differs from the last.
    const h = history(url);
    clearTimeout(h.timer);
    h.timer = null;
    const now = snapshot(url);
    if (now === h.current) return;
    h.undo.push(h.current);
    h.redo = [];
    h.current = now;
    tell();
}

function restore(url, from, to) {
    const h = history(url);
    if (h.timer) commit(url);
    if (h[from].length === 0) return;
    h[to].push(h.current);
    h.current = h[from].pop();

    restoring = true;
    engine.applySettings(url, {...JSON.parse(h.current), open: (engine.ui[url] || {}).open});
    engine.emit("settings"); // So that it is saved for a login, as any other change is.
    restoring = false;
    tell();
}

export function watchHistory(url) {
    // Follow a track's changes. Answers a function that stops following.
    history(url);
    return engine.on((type) => {
        if (type !== "settings" || restoring) return;
        const h = history(url);
        clearTimeout(h.timer);
        h.timer = setTimeout(() => commit(url), QUIET_MS);
    });
}

export function startHistory(url) {
    // The track as it is now is where undo stops: nothing before it can be taken back.
    if (histories[url]) clearTimeout(histories[url].timer);
    delete histories[url];
    history(url);
    tell();
}

export function stepHistory(url) {
    // The track was changed all at once (put back as made): keep that as one step.
    commit(url);
}

export const undo = (url) => restore(url, "undo", "redo");
export const redo = (url) => restore(url, "redo", "undo");
export const canUndo = (url) => !!histories[url] && (histories[url].undo.length > 0 || histories[url].timer != null);
export const canRedo = (url) => !!histories[url] && histories[url].redo.length > 0;

export function onHistory(listener) {
    // Hear when what can be undone or redone has changed. Answers a function that stops listening.
    listeners.add(listener);
    return () => listeners.delete(listener);
}
