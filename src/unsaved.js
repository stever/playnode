// What has been written and not saved is not lost without asking.
//
// A page or a dialog with something to save says so here (`watch`). While any of them has something
// unsaved, going to another page asks first, and so does the browser when the tab is closed or loaded
// again (in the browser's own words: a page cannot use its own there). A dialog asks for itself when it is
// closed (`leave`). The question is the one dialog of components/UnsavedGuard.js.

const checks = new Set();
let asker = null; // Shows the question; answers a promise of true for "discard".

export function watch(check) {
    // `check` answers whether there is something unsaved now. Answers a function that stops the watching.
    checks.add(check);
    return () => checks.delete(check);
}

export function anyUnsaved() {
    for (const check of checks) {
        try {
            if (check()) return true;
        } catch (error) {
            // A page that cannot say is taken to have nothing to lose.
        }
    }
    return false;
}

export function setAsker(ask) {
    asker = ask;
}

export function confirmDiscard() {
    // With nothing to ask through, nothing is held up.
    return asker ? asker() : Promise.resolve(true);
}

export async function leave(unsaved, go) {
    // Does `go` at once if there is nothing unsaved, and otherwise only if the user says to discard it.
    if (!unsaved || await confirmDiscard()) go();
}

// Asked by the router before it goes to another page: see redux/store.js and UnsavedGuard.js.
export function routerConfirmation(message, callback) {
    confirmDiscard().then(callback);
}
