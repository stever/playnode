// The theme that the page wears, changed without loading the page again, so that what is playing carries
// on. A theme is a stylesheet after the player's own (see server/themes.go). It is the site's, unless whoever
// is logged in has chosen another for themselves from those the site offers. The theme builder shows a
// theme that is being changed as a stylesheet of its own, in place of either, while it is open.
//
// Whoever takes colours from the theme by script (the dialogs do) hears of a change as the window's
// "playnode-theme" event.

const DRAFT = "site-theme-draft";

// A user's own choice is remembered here, so that the page can wear it before it has asked who is logged in
// (the script in the page's head does that).
const OWN = "playnode-own-theme";

const worn = () => document.querySelector("link[data-site-theme]");
const draft = () => document.getElementById(DRAFT);

// The page is marked (data-plain) while it wears the default theme: no theme of a site's, and none being
// worked on. Only then do the default theme's two looks apply (see static/theme/theme.css).
const mark = () => document.documentElement.toggleAttribute("data-plain", !worn() && !draft());
const told = () => {
    mark();
    window.dispatchEvent(new Event("playnode-theme"));
};

// The site's theme, or null for the default look: as the page says, or else (a page from a server that does
// not say) as the page was sent.
let siteHref = window.SITE && "themeCss" in window.SITE
    ? window.SITE.themeCss || null
    : (worn() && worn().getAttribute("href")) || null;
// The theme the user chose for themselves: its stylesheet, PLAIN for the default look, or null for the site's.
let ownHref = null;
export const PLAIN = "default";
const now = () => ownHref === PLAIN ? null : ownHref || siteHref;

// wear makes the site's theme the stylesheet at `href`; with none, the player's default look. A user who has
// chosen a theme for themselves goes on seeing theirs.
export function wear(href) {
    siteHref = href || null;
    put(now());
}

// wearOwn makes the user's own choice the stylesheet at `href`, or the default look for PLAIN; with none, they
// see the site's.
export function wearOwn(href) {
    ownHref = href || null;
    try {
        if (ownHref) window.localStorage.setItem(OWN, ownHref);
        else window.localStorage.removeItem(OWN);
    } catch (error) {
        // Not remembered: the site's theme shows for a moment when the page is next loaded.
    }
    put(now());
}

// changed says that the theme of that key has a new stylesheet: whoever wears it gets the new one.
export function changed(key, href) {
    const of = (now) => now && now.startsWith(`/themes/${key}/`);
    if (of(siteHref)) siteHref = href;
    if (of(ownHref)) wearOwn(href);
    else put(now());
}

function put(href) {
    const old = worn();
    if (!href) {
        if (old) old.remove();
        told();
        return;
    }
    if (old && old.getAttribute("href") === href) return;
    const added = document.createElement("link");
    added.rel = "stylesheet";
    added.href = href;
    added.setAttribute("data-site-theme", "");
    // The one before stays until the new one has come, so that the page is never without either.
    added.onload = () => {
        if (old) old.remove();
        added.disabled = !!draft();
        told();
    };
    added.onerror = () => added.remove();
    const after = old || document.querySelector('link[rel="stylesheet"][href="/static/theme/theme.css"]');
    if (after) after.insertAdjacentElement("afterend", added);
    else document.head.appendChild(added);
    mark();
}

// ---------- the default theme's two looks ----------

// The default theme is light or dark. Until the visitor chooses, their machine decides. The choice is kept in
// the browser, and the script in the page's head puts it on before anything is drawn.
const LOOK = "playnode-look";
const machine = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
const machineLook = () => machine && machine.matches ? "dark" : "light";

// plain says whether the page wears the default theme, which is when the looks apply.
export const plain = () => document.documentElement.hasAttribute("data-plain");

// look is the look that the default theme shows now: "light" or "dark".
export const look = () => document.documentElement.getAttribute("data-look") || machineLook();

// setLook chooses a look. A choice that is what the machine asks for anyway is not kept, so that the page
// goes on following the machine.
export function setLook(chosen) {
    const same = chosen === machineLook();
    if (same) document.documentElement.removeAttribute("data-look");
    else document.documentElement.setAttribute("data-look", chosen);
    try {
        if (same) window.localStorage.removeItem(LOOK);
        else window.localStorage.setItem(LOOK, chosen);
    } catch (error) {
        // Not remembered: the machine's look shows when the page is next loaded.
    }
    told();
}

// The machine changing its mind is a change of theme for whoever follows it.
if (machine && machine.addEventListener) machine.addEventListener("change", told);

// showDraft puts a theme that is being worked on over the page, in place of the site's.
export function showDraft(css) {
    let style = draft();
    if (!style) {
        style = document.createElement("style");
        style.id = DRAFT;
        document.head.appendChild(style);
    }
    style.textContent = css;
    const link = worn();
    if (link) link.disabled = true;
    told();
}

export function clearDraft() {
    const style = draft();
    if (style) style.remove();
    const link = worn();
    if (link) link.disabled = false;
    told();
}

// ---------- colours ----------

// A colour as a theme keeps it ("#rrggbb", or "rgba(r, g, b, a)" where it is not solid), taken apart.
export function parseColour(text) {
    const value = String(text || "").trim();
    let match = /^#([0-9a-f]{3,8})$/i.exec(value);
    if (match && [3, 4, 6, 8].includes(match[1].length)) {
        let hex = match[1];
        if (hex.length < 6) hex = hex.split("").map((c) => c + c).join("");
        const part = (i) => parseInt(hex.slice(i, i + 2), 16);
        return {r: part(0), g: part(2), b: part(4), a: hex.length === 8 ? Math.round(part(6) / 2.55) / 100 : 1};
    }
    match = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([0-9.]+)\s*)?\)$/i.exec(value);
    if (match) {
        const part = (i) => Math.min(255, parseInt(match[i], 10));
        const a = match[4] === undefined ? 1 : Math.max(0, Math.min(1, parseFloat(match[4])));
        if (!Number.isNaN(a)) return {r: part(1), g: part(2), b: part(3), a};
    }
    return null;
}

export function hexOf({r, g, b}) {
    return "#" + [r, g, b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
}

export function formatColour(colour) {
    if (colour.a >= 1) return hexOf(colour);
    return `rgba(${Math.round(colour.r)}, ${Math.round(colour.g)}, ${Math.round(colour.b)}, ${Math.round(colour.a * 100) / 100})`;
}

const WHITE = {r: 255, g: 255, b: 255, a: 1};
const BLACK = {r: 0, g: 0, b: 0, a: 1};

const mix = (from, to, by) => ({r: from.r + (to.r - from.r) * by, g: from.g + (to.g - from.g) * by, b: from.b + (to.b - from.b) * by, a: 1});
const clear = (colour, a) => ({...colour, a});

// How light a colour looks, from 0 to 1.
export function lightness({r, g, b}) {
    const part = (n) => {
        const c = n / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
}

// A whole set of colours from two: the page's and the one that stands out. A place to start from: each
// can then be changed by itself. Answers {scheme, colors}.
export function paletteFrom(pageText, accentText, favourite) {
    const page = {...parseColour(pageText), a: 1};
    const accent = {...parseColour(accentText), a: 1};
    const dark = lightness(page) < 0.35;
    const ink = dark ? WHITE : BLACK; // What stands out from the page.
    const deep = dark ? BLACK : WHITE; // What sinks into it.
    const solid = mix(page, deep, dark ? 0.35 : 0.6);
    const colors = {
        "text": mix(page, ink, 0.78),
        "text-strong": ink,
        "text-dim": mix(page, ink, 0.5),
        "icon": mix(page, ink, 0.6),
        "inactive": clear(ink, 0.3),
        "link": accent,
        "link-visited": mix(accent, dark ? BLACK : WHITE, 0.14),
        "accent": accent,
        "outline": page,
        "page": page,
        "panel": clear(solid, 0.88),
        "panel-clear": clear(solid, 0.55),
        "panel-solid": solid,
        "panel-alt": mix(page, deep, dark ? 0.18 : 0.35),
        "raised": mix(page, ink, 0.06),
        "table-head": mix(page, ink, 0.06),
        "bar": solid,
        "header-top": clear(solid, 0.9),
        "header-bottom": clear(solid, 0.25),
        "scroll-thumb": mix(page, ink, 0.28),
        "line": mix(page, ink, 0.1),
        "line-strong": mix(page, ink, 0.18),
        "rule": mix(page, ink, 0.18),
        "dialog": clear(solid, 0.92),
    };
    if (dark) {
        // A button is the accent sunk into the dark, with words in a pale tint of it.
        colors["button"] = mix(accent, BLACK, 0.5);
        colors["button-hover"] = mix(accent, BLACK, 0.62);
        colors["button-text"] = mix(accent, WHITE, 0.7);
    } else {
        colors["button"] = accent;
        colors["button-hover"] = mix(accent, BLACK, 0.14);
        colors["button-text"] = lightness(accent) > 0.45 ? BLACK : WHITE;
    }
    const out = {favourite};
    Object.keys(colors).forEach((name) => { out[name] = formatColour(colors[name]); });
    return {scheme: dark ? "dark" : "light", colors: out};
}
