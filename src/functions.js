/**
 * This function simply returns the width of the scrollbar.
 * @returns {number} Width of the scrollbar as px.
 */
export function getScrollbarWidth() {

    // Creating invisible container
    const outer = document.createElement('div');
    outer.style.visibility = 'hidden';
    outer.style.overflow = 'scroll'; // forcing scrollbar to appear
    outer.style.msOverflowStyle = 'scrollbar'; // needed for WinJS apps
    document.body.appendChild(outer);

    // Creating inner element and placing it in the container
    const inner = document.createElement('div');
    outer.appendChild(inner);

    // Calculating difference between container's full width and the child width
    const scrollbarWidth = (outer.offsetWidth - inner.offsetWidth);

    // Removing temporary elements from the DOM
    outer.parentNode.removeChild(outer);

    return scrollbarWidth;
}

/**
 * Searches the element sub-tree for node with the 'ellipsis' class.
 * For each matching node it will set the element title attribute to show the
 * full content on mouse-over.
 * @param elem
 */
export function addEllipsisTitles(elem) {
    elem.querySelectorAll('.ellipsis').forEach((e) => {
        if (e.offsetWidth < e.scrollWidth) {
            e.setAttribute('title', e.textContent);
        } else {
            e.removeAttribute('title');
        }
    });
}

/**
 * Formats a number of seconds for display in the format hh:mm:ss.
 * @param time Time as number of seconds.
 * @returns {string} Formatted time.
 */
export function getFormattedTrackTime(time) {
    time = time || 0;
    const hr = Math.floor(time / 3600);
    const min = Math.floor((time - (hr * 3600)) / 60);
    let sec = Math.floor(time - (hr * 3600) - (min * 60));
    if (sec < 10) sec = "0" + sec;
    return min + ':' + sec;
}

// A person is shown by the name they have chosen, or else by their handle with an @ before it, which is how
// a handle is always written where it is not in an address.
export function hasOwnName(person) {
    return !!person.name && person.name !== person.handle;
}

export function personName(person) {
    return hasOwnName(person) ? person.name : `@${person.handle}`;
}
