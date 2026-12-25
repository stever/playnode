// A listener's favourite live sets and rooms: the ones they have starred. Unlike the crate (tracks and remixes,
// which the mixer plays from), these are kept only with an account: the star asks someone who is not logged in
// to log in. Only the user sees what they have starred.

import axios from "axios";
import {store} from "./redux/store";
import {openLogin} from "./redux/actions/identity";

class Starred {

    keys = {mixes: new Set(), rooms: new Set()};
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
        this.keys = {mixes: new Set(), rooms: new Set()};
        this.emit();
        if (!token) return;
        try {
            const {data} = await axios.get("/api/me/starred", {headers: this.headers()});
            if (this.token !== token) return;
            this.keys = {mixes: new Set(data.mixes || []), rooms: new Set(data.rooms || [])};
            this.emit();
        } catch (error) {
            // The server may keep no favourites: then nothing is starred.
        }
    }

    // kind is "mixes" (live sets) or "rooms".
    has(kind, key) {
        return this.keys[kind].has(key);
    }

    async toggle(kind, key) {
        if (!this.token) {
            store.dispatch(openLogin());
            return;
        }
        const on = !this.has(kind, key);
        const set = (value) => {
            if (value) this.keys[kind].add(key);
            else this.keys[kind].delete(key);
            this.emit();
        };
        set(on);
        try {
            await axios({method: on ? "put" : "delete", url: `/api/me/starred/${kind}/${encodeURIComponent(key)}`, headers: this.headers()});
        } catch (error) {
            set(!on); // It did not take: as it was.
        }
    }
}

const starred = new Starred();
export default starred;
