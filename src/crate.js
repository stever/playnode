// The crate: the tracks and remixes a listener has starred, in the order they have put them in. It is what
// the mixer offers to play next. For a logged-in user it is kept on the server; without a login, in the
// browser. What was starred before logging in is carried into an account whose crate is empty.
//
// An item is a track as a list has it: {slug, title, piece, time, cover, remix}. What a track's maker has
// changed about its piece (its settings) is not kept here: it is fetched when the track is played.

import axios from "axios";
import {store} from "./redux/store";

const LOCAL = "crate";

const refOf = (track) => (track.remix ? {remix: track.remix.key} : {track: track.slug});
const sameAs = (track) => (other) => (track.remix
    ? !!other.remix && other.remix.key === track.remix.key
    : !other.remix && other.slug === track.slug);

function readLocal() {
    try {
        const items = JSON.parse(window.localStorage[LOCAL] || "[]");
        return Array.isArray(items) ? items : [];
    } catch (error) {
        return [];
    }
}

class Crate {

    items = readLocal();
    token = null;
    listeners = new Set();

    constructor() {
        // Follow the login.
        const follow = () => {
            const token = store.getState().identity.authToken || null;
            if (token !== this.token) this.setToken(token);
        };
        store.subscribe(follow);
        follow();
    }

    on(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    emit() {
        this.listeners.forEach((listener) => listener());
    }

    headers() {
        return {'Authorization': `Bearer ${this.token}`};
    }

    async setToken(token) {
        this.token = token;

        if (!token) {
            this.items = readLocal();
            this.emit();
            return;
        }

        try {
            const response = await axios.get("/api/me/crate", {headers: this.headers()});
            if (this.token !== token) return;
            const local = readLocal();

            if (response.data.length === 0 && local.length > 0) {
                // What was starred before logging in goes into the account.
                this.items = local;
                this.emit();
                await this.save();
                window.localStorage.removeItem(LOCAL);
            } else {
                this.items = response.data;
                this.emit();
            }
        } catch (error) {
            console.error("Unable to get the crate:", error);
        }
    }

    async save() {
        if (!this.token) {
            window.localStorage[LOCAL] = JSON.stringify(this.items.map(({settings, ...track}) => track));
            return;
        }

        try {
            await axios.put("/api/me/crate", this.items.map(refOf), {headers: this.headers()});
        } catch (error) {
            console.error("Unable to keep the crate:", error);
        }
    }

    has(track) {
        return this.items.some(sameAs(track));
    }

    toggle(track) {
        // Star a track, which puts it at the end of the crate, or take it out.
        if (this.has(track)) this.items = this.items.filter((other) => !sameAs(track)(other));
        else this.items = [...this.items, track];
        this.emit();
        this.save();
    }

    reorder(tracks) {
        // Put the crate in the order of these, which are some or all of it; any others stay after them.
        const first = tracks.map((track) => this.items.find(sameAs(track))).filter(Boolean);
        const rest = this.items.filter((item) => !first.includes(item));
        this.items = [...first, ...rest];
        this.emit();
        this.save();
    }

    move(from, to) {
        // Move the item at one place to another.
        if (from === to || from < 0 || to < 0 || from >= this.items.length || to >= this.items.length) return;
        const items = this.items.slice();
        items.splice(to, 0, items.splice(from, 1)[0]);
        this.items = items;
        this.emit();
        this.save();
    }
}

const crate = new Crate();
export default crate;
