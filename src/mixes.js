// Recorded mixes that are kept by the server, on the account of whoever made them (see recording.js for what
// a mix is). A mix is private until its maker makes it public; then anyone with its address can open it.
import axios from "axios";

const headers = (token) => (token ? {'Authorization': `Bearer ${token}`} : {});
const address = (key) => `/api/me/mixes/${encodeURIComponent(key)}`;

export async function saveMix(token, mix, title) {
    // Answers what the server says of it: {key, title, length, tracklist, public, ...}.
    return (await axios.post("/api/me/mixes", {title, mix}, {headers: headers(token)})).data;
}

export async function myMixes(token) {
    return (await axios.get("/api/me/mixes", {headers: headers(token)})).data;
}

export async function getMix(key, token) {
    // The mix with what the server says of it. The mix is known by its key from here on, so that its tracks
    // are the same ones each time it is played.
    const data = (await axios.get(`/api/mixes/${encodeURIComponent(key)}`, {headers: headers(token)})).data;
    return {...data, mix: {...data.mix, id: data.key}};
}

export async function userMixes(handle, token) {
    // Those that a user has made public, for anyone who may see their profile.
    return (await axios.get(`/api/users/${encodeURIComponent(handle)}/mixes`, {headers: headers(token)})).data;
}

export async function setMixCover(token, key, cover) {
    // Answers {cover, coverPending}: an image of the owner's own waits for a moderator.
    return (await axios.put(`${address(key)}/cover`, {cover}, {headers: headers(token)})).data;
}

export async function changeMix(token, key, changes) {
    return (await axios.put(address(key), changes, {headers: headers(token)})).data;
}

export async function removeMix(token, key) {
    await axios.delete(address(key), {headers: headers(token)});
}

export function mixTime(seconds) {
    // 3:07, or 1:02:07 for an hour or more.
    const whole = Math.floor(seconds);
    const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
    const two = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
