import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import axios from "axios";
import classNames from "classnames";
import Button from "@material-ui/core/Button";
import Dialog from "@material-ui/core/Dialog";
import DialogActions from "@material-ui/core/DialogActions";
import DialogContent from "@material-ui/core/DialogContent";
import DialogTitle from "@material-ui/core/DialogTitle";
import engine from "../engine";
import crate from "../crate";
import {personName} from "../functions";
import {dialsOf, soundsOf, takeSound, takeUpload, MOST_SOUNDS} from "../sounds";

const UPLOADS = "uploads"; // What `chosen` is while the user's uploaded sounds are shown, in place of a track.

// Adds a sound of another track to this one. On the left the tracks there are to take from: the site's, the
// listener's own tracks and remixes, and what is in their crate. On the right the sounds of the one chosen.
// A sound comes with its dials, its place in its own track's mixer and the notes it plays there, which new
// notes of it are copies of; it plays nothing here until notes are put into a section.
// A user who may upload sounds (the role "uploader") has their uploaded synths first in the list: there they
// send a compiled SuperCollider synth, say how far its dials go, and add it to the track.
class SoundPicker extends React.Component {

    static propTypes = {
        url: PropTypes.string.isRequired, // React component attribute: the track that sounds are added to
        onClose: PropTypes.func.isRequired, // React component attribute
        authToken: PropTypes.string, // Redux identity state - may be null
        userInfo: PropTypes.object, // Redux identity state - may be null
    };

    state = {
        tracks: null, // The tracks to take from: [{title, by, path, files, allowed}, ...]. Null until fetched.
        search: "",
        chosen: null, // The address of the files of the track whose sounds are shown.
        piece: null, // That track's sections and sounds, once fetched.
        failed: false,
        uploads: null, // The user's uploaded sounds, as the server gives them. Null until fetched.
        problem: null, // Why the last file sent was refused.
        sending: false,
        dialsOpen: null, // The key of the uploaded sound whose dials' ranges are shown.
    };

    fileRef = React.createRef();

    render() {
        const {url} = this.props;
        const {tracks, chosen, piece, failed} = this.state;
        const words = this.state.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const shown = (tracks || []).filter((track) =>
            words.every((word) => `${track.title} ${track.by || ""}`.toLowerCase().includes(word)));
        const track = (tracks || []).find((other) => other.files === chosen);
        const added = engine.getSounds(url);
        const full = added.length >= MOST_SOUNDS;

        return (
            <Dialog open onClose={this.props.onClose} maxWidth="md" fullWidth aria-labelledby="sound-picker-title">
                <DialogTitle id="sound-picker-title">Add a sound</DialogTitle>
                <DialogContent className="sound-picker">
                    <div className="picker-tracks">
                        <input type="search" placeholder="Find a track" value={this.state.search} autoFocus
                               onChange={(e) => this.setState({search: e.target.value})}/>
                        <div className="picker-list noselect">
                            {this.mayUpload() &&
                            <div role="button" tabIndex={0}
                                 className={classNames("picker-track", {on: chosen === UPLOADS})}
                                 title="Synths of your own, compiled in SuperCollider"
                                 onClick={() => this.chooseUploads()}
                                 onKeyDown={(e) => {
                                     if (e.key === "Enter") this.chooseUploads();
                                 }}>
                                <span className="picker-title">Your uploaded sounds</span>
                            </div>
                            }
                            {tracks == null && <div className="dim">Fetching the tracks…</div>}
                            {tracks != null && shown.length === 0 && <div className="dim">No track of that name.</div>}
                            {shown.map((other) =>
                                <div key={other.files} role="button" tabIndex={0}
                                     className={classNames("picker-track", {on: other.files === chosen, barred: !other.allowed})}
                                     title={other.allowed ? "Show this track's sounds" : "Its licence does not let others build on it"}
                                     onClick={() => this.choose(other)}
                                     onKeyDown={(e) => {
                                         if (e.key === "Enter") this.choose(other);
                                     }}>
                                    <span className="picker-title">{other.title}</span>
                                    {other.by && <span className="picker-by">{other.by}</span>}
                                </div>
                            )}
                        </div>
                    </div>
                    <div className="picker-sounds">
                        {chosen === UPLOADS && this.renderUploads(added, full)}
                        {!track && chosen !== UPLOADS &&
                        <div className="dim">
                            Choose a track to see its sounds. A sound comes with its dials and the notes it plays in
                            its own track. It is silent here until you put notes of it into a section: open a section
                            with the pencil in Sections, and it has a row there.
                        </div>
                        }
                        {track && !track.allowed &&
                        <div className="dim">The licence of {track.title} does not let others build on it, so its sounds cannot be taken.</div>
                        }
                        {track && track.allowed && failed &&
                        <div className="dim">This track could not be fetched.</div>
                        }
                        {track && track.allowed && !failed && !piece &&
                        <div className="dim">Fetching its sounds…</div>
                        }
                        {track && track.allowed && piece && soundsOf(piece).map(({def, title}) => {
                            const times = added.filter((sound) => sound.from === (piece.files || piece.url) && sound.name === def).length;
                            return (
                                <div key={def} className="picker-sound">
                                    <span className="picker-title">{title}</span>
                                    {times > 0 && <span className="picker-by">added{times > 1 ? ` ${times} times` : ""}</span>}
                                    <Button size="small" variant="outlined" disabled={full}
                                            title={full ? `A track can have ${MOST_SOUNDS} added sounds` : "Add this sound to the track"}
                                            onClick={() => this.add(piece, def, track)}>
                                        Add
                                    </Button>
                                </div>
                            );
                        })}
                    </div>
                </DialogContent>
                <DialogActions>
                    <Button onClick={this.props.onClose}>Done</Button>
                </DialogActions>
            </Dialog>
        );
    }

    renderUploads(added, full) {
        const {uploads, problem, sending, dialsOpen} = this.state;
        return (
            <React.Fragment>
                <div className="picker-upload">
                    <input type="file" accept=".scsyndef" ref={this.fileRef} style={{display: "none"}}
                           onChange={(e) => this.sendFile(e.target.files[0])}/>
                    <Button size="small" variant="contained" color="primary" disabled={sending}
                            onClick={() => this.fileRef.current.click()}>
                        {sending ? "Sending…" : "Upload a synth…"}
                    </Button>
                    <span className="dim">
                        A .scsyndef file holding one synth, written from SuperCollider with writeDefFile. It must
                        play into the bus its control "out" names. Controls called freq, amp, len and gate are
                        each note's pitch, level and length; the rest become dials.
                    </span>
                </div>
                {problem && <div className="picker-problem">{problem}</div>}
                {uploads == null && <div className="dim">Fetching your sounds…</div>}
                {uploads != null && uploads.length === 0 && <div className="dim">Nothing uploaded yet.</div>}
                {(uploads || []).map((item) => {
                    const times = added.filter((sound) => sound.from === item.files).length;
                    return (
                        <React.Fragment key={item.key}>
                            <div className="picker-sound">
                                <span className="picker-title">{item.title}</span>
                                {times > 0 && <span className="picker-by">added{times > 1 ? ` ${times} times` : ""}</span>}
                                <Button size="small" onClick={() => this.setState({dialsOpen: dialsOpen === item.key ? null : item.key})}
                                        title="How far each of its dials goes">
                                    Dials
                                </Button>
                                <Button size="small" onClick={() => this.removeUpload(item)}
                                        title="Take it off this list. Tracks that already have it go on playing it.">
                                    Remove
                                </Button>
                                <Button size="small" variant="outlined" disabled={full}
                                        title={full ? `A track can have ${MOST_SOUNDS} added sounds` : "Add this sound to the track"}
                                        onClick={() => this.addUpload(item)}>
                                    Add
                                </Button>
                            </div>
                            {dialsOpen === item.key &&
                            <div className="picker-dials">
                                {dialsOf(item).length === 0 && <div className="dim">This synth has no dials of its own.</div>}
                                {dialsOf(item).map(([control, low, high]) =>
                                    <label key={`${control} ${low} ${high}`}>
                                        <span>{control}</span>
                                        <input type="number" step="any" defaultValue={low} title="The lowest the dial goes"
                                               onBlur={(e) => this.setRange(item, control, 0, e.target.value)}/>
                                        <input type="number" step="any" defaultValue={high} title="The highest the dial goes"
                                               onBlur={(e) => this.setRange(item, control, 1, e.target.value)}/>
                                    </label>
                                )}
                                {dialsOf(item).length > 0 &&
                                <div className="dim">These are taken when the sound is added: a sound already in a track keeps the ranges it was added with.</div>
                                }
                            </div>
                            }
                        </React.Fragment>
                    );
                })}
            </React.Fragment>
        );
    }

    componentDidMount() {
        this.fetchTracks();
    }

    mayUpload() {
        return !!this.props.authToken && ((this.props.userInfo || {}).roles || []).includes("uploader");
    }

    headers() {
        return {'Authorization': `Bearer ${this.props.authToken}`};
    }

    chooseUploads() {
        this.setState({chosen: UPLOADS, piece: null, failed: false});
        if (this.state.uploads != null) return;
        axios.get("/api/me/sounds", {headers: this.headers()}).then((response) => {
            if (!this.gone) this.setState({uploads: response.data});
        }).catch(() => {
            if (!this.gone) this.setState({uploads: [], problem: "Your sounds could not be fetched."});
        });
    }

    async sendFile(file) {
        if (!file) return;
        this.fileRef.current.value = ""; // So that the same file can be chosen again.
        this.setState({sending: true, problem: null});
        try {
            const title = file.name.replace(/\.scsyndef$/i, "");
            const response = await axios.post(`/api/me/sounds?title=${encodeURIComponent(title)}`, await file.arrayBuffer(),
                {headers: {...this.headers(), 'Content-Type': 'application/octet-stream'}});
            if (this.gone) return;
            this.setState(({uploads}) => ({uploads: [response.data, ...(uploads || [])], sending: false, dialsOpen: response.data.key}));
        } catch (error) {
            if (this.gone) return;
            const status = error.response && error.response.status;
            const said = error.response && error.response.data && error.response.data.error;
            this.setState({
                sending: false,
                problem: said || (status === 413 ? "The file is too large: a synth can be up to 200 kB." : "The file could not be sent."),
            });
        }
    }

    setRange(item, control, end, text) {
        // Keep one end of a dial's range, if with the other end it still makes a range.
        const value = Number(text);
        const current = dialsOf(item).find(([name]) => name === control);
        if (text === "" || !Number.isFinite(value) || !current || current[1 + end] === value) return;
        const range = [current[1], current[2]];
        range[end] = value;
        if (range[0] >= range[1]) {
            this.setState({problem: `The lowest that ${control} goes must be below the highest.`});
            return;
        }

        const settings = {...item.settings, ranges: {...((item.settings || {}).ranges || {}), [control]: range}};
        this.setState(({uploads}) => ({problem: null, uploads: uploads.map((other) => (other.key === item.key ? {...other, settings} : other))}));
        axios.put(`/api/me/sounds/${item.key}`, {settings}, {headers: this.headers()}).catch(() => {
            if (!this.gone) this.setState({problem: "The dials could not be kept."});
        });
    }

    removeUpload(item) {
        axios.delete(`/api/me/sounds/${item.key}`, {headers: this.headers()}).then(() => {
            if (!this.gone) this.setState(({uploads}) => ({uploads: uploads.filter((other) => other.key !== item.key)}));
        }).catch(() => {
            if (!this.gone) this.setState({problem: "It could not be removed."});
        });
    }

    addUpload(item) {
        engine.addSound(this.props.url, takeUpload(item));
        this.forceUpdate();
    }

    componentWillUnmount() {
        this.gone = true;
    }

    async fetchTracks() {
        // The site's tracks, then the listener's own tracks and remixes, then their crate; each once.
        const headers = this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
        const get = async (address, read) => {
            try {
                return read((await axios.get(address, {headers})).data) || [];
            } catch (error) {
                return [];
            }
        };

        const lists = await Promise.all([
            get("/api/tracks", (data) => data),
            this.props.authToken ? get("/api/me/tracks?limit=100", (data) => data.items) : [],
            this.props.authToken ? get("/api/me/remixes?limit=100", (data) => data.items) : [],
        ]);
        if (this.gone) return;

        const tracks = [];
        lists.flat().concat(crate.items).forEach((item) => {
            if (!item || !item.piece) return;
            // A remix is fetched from its piece's own address, which stays if the remix is renamed or removed.
            const files = item.files || item.piece;
            if (files === this.props.url || item.piece === this.props.url || tracks.some((other) => other.files === files)) return;
            const mine = !!(item.remix && item.remix.mine);
            tracks.push({
                title: item.title,
                by: item.remix && item.remix.by ? personName(item.remix.by) : (mine ? "yours" : null),
                path: `/${item.slug}`,
                files,
                // What may be remixed may be taken from. Its maker always may.
                allowed: mine || !!(item.licence && item.licence.canRemix),
            });
        });
        this.setState({tracks});
    }

    choose(track) {
        this.setState({chosen: track.files, piece: null, failed: false});
        if (!track.allowed) return;
        engine.fetchPiece(track.files).then((piece) => {
            if (!this.gone && this.state.chosen === track.files) this.setState({piece});
        }).catch(() => {
            if (!this.gone && this.state.chosen === track.files) this.setState({failed: true});
        });
    }

    add(piece, def, track) {
        const taken = takeSound(piece, def, {title: track.title, path: track.path});
        if (taken) engine.addSound(this.props.url, taken);
        this.forceUpdate();
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
    userInfo: state.identity.userInfo,
});

export default connect(mapReduxStateToProps)(SoundPicker);
