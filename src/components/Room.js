import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link, Redirect} from "react-router-dom";
import Button from "@material-ui/core/Button";
import Dialog from "@material-ui/core/Dialog";
import DialogTitle from "@material-ui/core/DialogTitle";
import DialogContent from "@material-ui/core/DialogContent";
import DialogActions from "@material-ui/core/DialogActions";
import EditIcon from "@material-ui/icons/EditOutlined";
import StarButton from "./StarButton";
import ContentContainer from "./ContentContainer";
import Cover from "./Cover";
import CoverDialog from "./CoverDialog";
import Floor from "./Floor";
import {personName} from "../functions";
import {getRoom, changeRoom, removeRoom, setRoomCover, current, onRooms, Broadcast, Listening} from "../rooms";
import {saveMix} from "../mixes";
import {watch, leave} from "../unsaved";
import {removeMix as forgetLocalMix} from "../recording";
import {playMix, pause} from "../redux/actions/track";

const REFRESH_MS = 5000;

// A listening room. Its owner mixes in it: once they go live, what they play anywhere on the site is heard
// by whoever is listening, a few seconds later, played by each listener's own browser from the tracks' own
// synths. Listeners see nothing of how it is mixed.
class Room extends React.Component {

    static propTypes = {
        roomKey: PropTypes.string.isRequired,
        authToken: PropTypes.string, // Redux identity state - may be null
        onPlayMix: PropTypes.func.isRequired,
        onPause: PropTypes.func.isRequired,
    };

    state = {
        room: null,
        missing: false,
        editOpen: false,
        removeOpen: false,
        coverOpen: false, // Where its picture is chosen.
        removed: false,
        newName: null,
        newAbout: null, // What it says about itself, while that is being written.
        failed: null,
        kept: null, // The session just ended, kept as a mix: its key.
    };

    render() {
        const {room} = this.state;

        if (this.state.removed) {
            return <Redirect to="/"/>;
        }

        if (this.state.missing) {
            return (
                <ContentContainer>
                    <div className="page">
                        <p className="empty">There is no room here.</p>
                    </div>
                </ContentContainer>
            );
        }

        if (!room) {
            return <div/>;
        }

        // What this window is doing in this room, if anything.
        const broadcast = current.broadcast && current.broadcast.key === room.key ? current.broadcast : null;
        const listening = current.listening && current.listening.key === room.key ? current.listening : null;
        const live = broadcast ? broadcast.state === "live" : room.live;
        const count = broadcast ? broadcast.listeners : listening ? listening.listeners : room.listeners;
        const openEdit = () => this.setState({editOpen: true, newName: null, newAbout: null, failed: null});

        let words;
        if (broadcast) {
            words = broadcast.state === "live"
                ? "You are live. What you play, anywhere on the site, is heard here a few seconds later. Open the mixer to mix."
                : "Connecting…";
        } else if (listening) {
            words = listening.state === "waiting" ? "Waiting for the DJ to start."
                : listening.state === "connecting" ? "Connecting…"
                    : "You are listening. It is played by your own browser, from the tracks themselves.";
        } else if (room.mine) {
            words = "This is your room. Go live, and what you play is heard by whoever is listening.";
        } else {
            words = live ? "Someone is mixing here now." : "Nobody is mixing here at the moment.";
        }

        return (
            <ContentContainer>
                <div className="site-header-title">
                    <h1>{room.name}</h1>
                    <div className="credit">
                        a room
                        {room.by && <span> by <Link to={`/${room.by.handle}`} title={`@${room.by.handle}`}>{personName(room.by)}</Link></span>}
                    </div>
                </div>
                <div className="site-header-actions noselect">
                    {room.mine &&
                    <div className="icon-button" role="button" tabIndex={0} title="Change this room: its name, what it says about itself and whether it is listed"
                         onClick={openEdit} onKeyDown={(e) => { if (e.key === "Enter") openEdit(); }}>
                        <EditIcon style={{width: "26px", height: "26px"}}/>
                    </div>
                    }
                </div>
                <div className="page about-track">
                    <div className="hero">
                        {/* Its owner chooses its picture by pressing it. */}
                        {room.mine
                            ? <div className="hero-cover can-change" role="button" tabIndex={0} title="Choose the picture"
                                   onClick={() => this.setState({coverOpen: true})}
                                   onKeyDown={(e) => { if (e.key === "Enter") this.setState({coverOpen: true}); }}>
                                <Cover cover={room.cover} name={room.name} size={148}/>
                                <span className="hero-cover-hint">Change</span>
                            </div>
                            : <div className="hero-cover"><Cover cover={room.cover} name={room.name} size={148}/></div>
                        }
                        <div className="hero-what">
                            <div className="hero-stats">
                                <span className={"stat badge" + (live ? " live" : "")}>{live ? "Live" : "Not live"}</span>
                                {live && <span className="stat"><b>{count}</b> listening</span>}
                                {!room.public && <span className="stat badge">Private</span>}
                            </div>
                            <p className="hero-text">{words}</p>
                            <div className="hero-buttons">
                                {room.mine && !broadcast &&
                                <Button variant="contained" color="primary" onClick={() => this.goLive()}>Go live</Button>
                                }
                                {broadcast &&
                                <Button variant="outlined" color="primary" onClick={() => this.endSession(broadcast)}>End the session</Button>
                                }
                                {!room.mine && !listening &&
                                <Button variant="contained" color="primary" onClick={() => this.listen()}>Listen</Button>
                                }
                                {listening &&
                                <Button variant="outlined" color="primary" onClick={() => this.leave(listening)}>Leave</Button>
                                }
                                <StarButton kind="rooms" id={room.key} size={30}/>
                            </div>
                        </div>
                    </div>

                    {room.mine && room.coverPending &&
                    <p className="note">Only you see the image you chose as its picture until a moderator has looked at it. Others see a pattern.</p>
                    }
                    {room.mine && room.coverRefused &&
                    <p className="note">The image you chose as its picture was not accepted. Press the picture to choose another.</p>
                    }

                    {room.about &&
                    <div className="cards">
                        <div className="card">
                            <h2>About</h2>
                            <p className="room-about">{room.about}</p>
                        </div>
                    </div>
                    }

                    {/* Whoever is in the room, for those who are in it. */}
                    {(broadcast || listening) && <Floor room={broadcast || listening}/>}

                    {this.state.kept &&
                    <p className="note">The session was kept as a live set: <Link to={`/mixes/${this.state.kept}`}>open it</Link>.</p>
                    }
                    {this.state.failed && !this.state.editOpen && !this.state.removeOpen &&
                    <p className="note">{this.state.failed}</p>
                    }
                </div>

                {room.mine &&
                <Dialog open={this.state.editOpen} onClose={() => this.closeEdit()}
                        maxWidth="sm" fullWidth aria-labelledby="room-edit-title">
                    <DialogTitle id="room-edit-title">Change this room</DialogTitle>
                    <DialogContent className="track-info">
                        <div className="remix-title">
                            <label>
                                Name
                                <input type="text" maxLength={100}
                                       value={this.state.newName != null ? this.state.newName : room.name}
                                       onChange={(e) => this.setState({newName: e.target.value})}
                                       onKeyDown={(e) => { if (e.key === "Enter") this.rename(); }}/>
                            </label>
                            <Button disabled={this.state.newName == null || !this.state.newName.trim() || this.state.newName.trim() === room.name}
                                    onClick={() => this.rename()}>
                                Rename
                            </Button>
                        </div>
                        <div className="remix-title tall">
                            <label>
                                About
                                <textarea rows={4} maxLength={400} placeholder="What it is for, if you like"
                                          value={this.state.newAbout != null ? this.state.newAbout : (room.about || "")}
                                          onChange={(e) => this.setState({newAbout: e.target.value})}/>
                            </label>
                            <Button disabled={this.state.newAbout == null || this.state.newAbout.trim() === (room.about || "")}
                                    onClick={() => this.change({about: this.state.newAbout.trim()})}>
                                Save
                            </Button>
                        </div>
                        <div className="remix-title">
                            <label className="tick">
                                <input type="checkbox" checked={room.public}
                                       onChange={(e) => this.change({public: e.target.checked})}/>
                                Public
                            </label>
                        </div>
                        <p className="dim">
                            {room.public
                                ? "It is listed on the front page for everyone."
                                : "It is not listed. Whoever you give this page's address to can come in."}
                        </p>
                        {this.state.failed && <p className="failed">{this.state.failed}</p>}
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => this.setState({editOpen: false, removeOpen: true, failed: null})}>Remove this room</Button>
                        <Button onClick={() => this.closeEdit()}>Done</Button>
                    </DialogActions>
                </Dialog>
                }

                {room.mine &&
                <CoverDialog open={this.state.coverOpen} title={room.name} picture={room.cover}
                             onSave={(cover) => this.saveCover(cover)}
                             onClose={() => this.setState({coverOpen: false})}/>
                }

                {room.mine &&
                <Dialog open={this.state.removeOpen} onClose={() => this.setState({removeOpen: false})}
                        aria-labelledby="room-remove-title">
                    <DialogTitle id="room-remove-title">Remove “{room.name}”?</DialogTitle>
                    <DialogContent>
                        <p>It cannot be brought back.</p>
                        {this.state.failed && <p className="failed">{this.state.failed}</p>}
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => this.setState({removeOpen: false})}>Keep it</Button>
                        <Button color="primary" onClick={() => this.remove()}>Remove</Button>
                    </DialogActions>
                </Dialog>
                }
            </ContentContainer>
        );
    }

    componentDidMount() {
        this.fetch();
        this.timer = setInterval(() => this.fetch(), REFRESH_MS);
        this.off = onRooms(() => { if (!this.gone) this.forceUpdate(); });
        this.unwatch = watch(() => this.unsaved());
    }

    unsaved() {
        // Whether a name or a description has been written in the form and not saved.
        const {room, editOpen, newName, newAbout} = this.state;
        return !!room && editOpen && ((newName != null && newName.trim() !== room.name) ||
            (newAbout != null && newAbout.trim() !== (room.about || "")));
    }

    closeEdit() {
        leave(this.unsaved(), () => { if (!this.gone) this.setState({editOpen: false, newName: null, newAbout: null}); });
    }

    componentDidUpdate(prevProps) {
        if (prevProps.roomKey !== this.props.roomKey || prevProps.authToken !== this.props.authToken) this.fetch();
        if (this.state.room) document.title = `${this.state.room.name} - ${window.SITE.name}`;
    }

    componentWillUnmount() {
        this.gone = true;
        clearInterval(this.timer);
        this.off();
        this.unwatch();
    }

    async fetch() {
        const key = this.props.roomKey;
        try {
            const room = await getRoom(key, this.props.authToken);
            if (!this.gone && key === this.props.roomKey) this.setState({room, missing: false});
        } catch (error) {
            const missing = error.response && error.response.status === 404;
            if (!this.gone && key === this.props.roomKey && (missing || !this.state.room)) this.setState({room: null, missing: true});
        }
    }

    goLive() {
        this.setState({kept: null, failed: null});
        new Broadcast(this.props.roomKey, this.props.authToken).start();
    }

    async endSession(broadcast) {
        // The session is kept as a mix on the account, if anything was played.
        const mix = broadcast.stop();
        this.fetch();
        if (!mix || !this.props.authToken) return;

        try {
            const when = new Date().toLocaleString(undefined, {day: "numeric", month: "short", year: "numeric"});
            const kept = await saveMix(this.props.authToken, mix, `${this.state.room.name}, ${when}`);
            forgetLocalMix(mix.id);
            if (!this.gone) this.setState({kept: kept.key});
        } catch (error) {
            if (!this.gone) this.setState({failed: "The session could not be kept on your account. It is in this browser: the mixer can play it back."});
        }
    }

    listen() {
        // The player follows the room: see rooms.js.
        this.setState({failed: null});
        this.props.onPlayMix(new Listening(this.props.roomKey, this.props.authToken));
    }

    leave(listening) {
        listening.leave(true);
        this.props.onPause();
    }

    async change(changes) {
        try {
            const room = await changeRoom(this.props.authToken, this.props.roomKey, changes);
            if (!this.gone) {
                // Whatever was not saved by this stays as it is being written.
                this.setState({room, failed: null, ...("name" in changes ? {newName: null} : {}), ...("about" in changes ? {newAbout: null} : {})});
            }
        } catch (error) {
            if (!this.gone) this.setState({failed: "That could not be saved."});
        }
    }

    async saveCover(cover) {
        const saved = await setRoomCover(this.props.authToken, this.props.roomKey, cover);
        if (!this.gone && this.state.room) {
            this.setState({room: {...this.state.room, cover: saved.cover, coverPending: !!saved.coverPending, coverRefused: false}});
        }
    }

    rename() {
        const name = (this.state.newName || "").trim();
        if (name && name !== this.state.room.name) this.change({name});
    }

    async remove() {
        try {
            if (current.broadcast && current.broadcast.key === this.props.roomKey) current.broadcast.stop();
            await removeRoom(this.props.authToken, this.props.roomKey);
            if (!this.gone) this.setState({removed: true});
        } catch (error) {
            if (!this.gone) this.setState({failed: "It could not be removed."});
        }
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onPlayMix: (mix) => dispatch(playMix(mix)),
    onPause: () => dispatch(pause()),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(Room);
