import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link, Redirect} from "react-router-dom";
import classNames from "classnames";
import Button from "@material-ui/core/Button";
import Dialog from "@material-ui/core/Dialog";
import DialogTitle from "@material-ui/core/DialogTitle";
import DialogContent from "@material-ui/core/DialogContent";
import DialogActions from "@material-ui/core/DialogActions";
import PlayIcon from "@material-ui/icons/PlayArrow";
import EditIcon from "@material-ui/icons/EditOutlined";
import StarButton from "./StarButton";
import ContentContainer from "./ContentContainer";
import Cover from "./Cover";
import CoverDialog from "./CoverDialog";
import desk from "../desk";
import {personName} from "../functions";
import {getMix, changeMix, removeMix, setMixCover, mixTime} from "../mixes";
import {playMix} from "../redux/actions/track";
import {watch, leave} from "../unsaved";

// The page of a recorded mix, which the site calls a live set: what it is called, who made it, the tracks in it, and a button that plays it.
// A mix is played from its tracks' own synths, as it was mixed (see recording.js). How it was mixed is not
// shown. Its maker has a pencil on the header that opens a form, and chooses its picture by pressing it.
class MixInfo extends React.Component {

    static propTypes = {
        mixKey: PropTypes.string.isRequired,
        authToken: PropTypes.string, // Redux identity state - may be null
        onPlayMix: PropTypes.func.isRequired,
    };

    state = {
        mix: null, // What the server says of it, with the mix itself.
        missing: false,
        editOpen: false,
        removeOpen: false,
        coverOpen: false, // Where its picture is chosen.
        removed: false,
        newTitle: null,
        newAbout: null, // What it says about itself, while that is being written.
        failed: null,
    };

    render() {
        const {mix} = this.state;

        if (this.state.removed) {
            return <Redirect to="/"/>;
        }

        if (this.state.missing) {
            return (
                <ContentContainer>
                    <div className="page">
                        <p className="empty">This is private, or it is not there. If it is yours, log in to see it.</p>
                    </div>
                </ContentContainer>
            );
        }

        if (!mix) {
            return <div/>;
        }

        const playing = !!desk.following && desk.following.mix.id === mix.key;
        const openEdit = () => this.setState({editOpen: true, newTitle: null, newAbout: null, failed: null});

        return (
            <ContentContainer>
                <div className="site-header-title">
                    <h1>{mix.title}</h1>
                    <div className="credit">
                        a live set
                        {mix.by && <span> by <Link to={`/${mix.by.handle}`} title={`@${mix.by.handle}`}>{personName(mix.by)}</Link></span>}
                    </div>
                </div>
                <div className="site-header-actions noselect">
                    {mix.mine &&
                    <div className="icon-button" role="button" tabIndex={0}
                         title="Change this live set: its title, what it says about itself and who can see it"
                         onClick={openEdit} onKeyDown={(e) => { if (e.key === "Enter") openEdit(); }}>
                        <EditIcon style={{width: "26px", height: "26px"}}/>
                    </div>
                    }
                </div>
                <div className="page about-track">
                    <div className="hero">
                        {/* Its owner chooses its picture by pressing it. */}
                        {mix.mine
                            ? <div className="hero-cover can-change" role="button" tabIndex={0} title="Choose the picture"
                                   onClick={() => this.setState({coverOpen: true})}
                                   onKeyDown={(e) => { if (e.key === "Enter") this.setState({coverOpen: true}); }}>
                                <Cover cover={mix.cover} name={mix.title} size={148}/>
                                <span className="hero-cover-hint">Change</span>
                            </div>
                            : <div className="hero-cover"><Cover cover={mix.cover} name={mix.title} size={148}/></div>
                        }
                        <div className="hero-what">
                            <div className="hero-stats">
                                <span className="stat"><b>{mixTime(mix.length)}</b></span>
                                <span className="stat"><b>{mix.tracklist.length}</b> {mix.tracklist.length === 1 ? "track" : "tracks"}</span>
                                {!mix.public && <span className="stat badge">Private</span>}
                            </div>
                            <p className="hero-text">
                                Played live in your browser from the tracks themselves, as it was mixed.
                            </p>
                            <div className="hero-buttons">
                                <Button variant="contained" color="primary" startIcon={<PlayIcon/>}
                                        className={classNames({current: playing})}
                                        onClick={() => this.props.onPlayMix(mix.mix)}>
                                    Play
                                </Button>
                                <StarButton kind="mixes" id={mix.key} size={30}/>
                            </div>
                        </div>
                    </div>

                    {mix.mine && mix.coverPending &&
                    <p className="note">Only you see the image you chose as its picture until a moderator has looked at it. Others see a pattern.</p>
                    }
                    {mix.mine && mix.coverRefused &&
                    <p className="note">The image you chose as its picture was not accepted. Press the picture to choose another.</p>
                    }
                    <div className="cards">
                        {mix.about &&
                        <div className="card">
                            <h2>About</h2>
                            <p className="room-about">{mix.about}</p>
                        </div>
                        }
                        <div className="card">
                            <h2>Tracks</h2>
                            <ol className="mix-tracklist">
                                {mix.tracklist.map((track, i) => (
                                    <li key={i}>
                                        <span className="mix-track-at">{mixTime(track.at)}</span>
                                        <span className="mix-track-title">{track.title}</span>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    </div>
                </div>

                {mix.mine &&
                <Dialog open={this.state.editOpen} onClose={() => this.closeEdit()}
                        maxWidth="sm" fullWidth aria-labelledby="mix-edit-title">
                    <DialogTitle id="mix-edit-title">Change this live set</DialogTitle>
                    <DialogContent className="track-info">
                        <div className="remix-title">
                            <label>
                                Title
                                <input type="text" maxLength={100}
                                       value={this.state.newTitle != null ? this.state.newTitle : mix.title}
                                       onChange={(e) => this.setState({newTitle: e.target.value})}
                                       onKeyDown={(e) => { if (e.key === "Enter") this.rename(); }}/>
                            </label>
                            <Button disabled={this.state.newTitle == null || !this.state.newTitle.trim() || this.state.newTitle.trim() === mix.title}
                                    onClick={() => this.rename()}>
                                Rename
                            </Button>
                        </div>
                        <div className="remix-title tall">
                            <label>
                                About
                                <textarea rows={4} maxLength={400} placeholder="Something about it, if you like"
                                          value={this.state.newAbout != null ? this.state.newAbout : (mix.about || "")}
                                          onChange={(e) => this.setState({newAbout: e.target.value})}/>
                            </label>
                            <Button disabled={this.state.newAbout == null || this.state.newAbout.trim() === (mix.about || "")}
                                    onClick={() => this.change({about: this.state.newAbout.trim()})}>
                                Save
                            </Button>
                        </div>
                        <div className="remix-title">
                            <label className="tick">
                                <input type="checkbox" checked={mix.public}
                                       onChange={(e) => this.change({public: e.target.checked})}/>
                                Public
                            </label>
                        </div>
                        <p className="dim">
                            {!mix.public
                                ? "Only you can see this live set."
                                : mix.by
                                    ? "It is listed on your profile, and anyone with its link can open it."
                                    : "Anyone with its link can open this live set. It does not say whose it is, as your profile is not public."}
                        </p>
                        {this.state.failed && <p className="failed">{this.state.failed}</p>}
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => this.setState({editOpen: false, removeOpen: true, failed: null})}>Remove this live set</Button>
                        <Button onClick={() => this.closeEdit()}>Done</Button>
                    </DialogActions>
                </Dialog>
                }

                {mix.mine &&
                <CoverDialog open={this.state.coverOpen} title={mix.title} picture={mix.cover}
                             onSave={(cover) => this.saveCover(cover)}
                             onClose={() => this.setState({coverOpen: false})}/>
                }

                {mix.mine &&
                <Dialog open={this.state.removeOpen} onClose={() => this.setState({removeOpen: false})}
                        aria-labelledby="mix-remove-title">
                    <DialogTitle id="mix-remove-title">Remove “{mix.title}”?</DialogTitle>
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
        this.off = desk.on(() => this.forceUpdate());
        this.unwatch = watch(() => this.unsaved());
    }

    unsaved() {
        // Whether a title or a description has been written in the form and not saved.
        const {mix, editOpen, newTitle, newAbout} = this.state;
        return !!mix && editOpen && ((newTitle != null && newTitle.trim() !== mix.title) ||
            (newAbout != null && newAbout.trim() !== (mix.about || "")));
    }

    closeEdit() {
        leave(this.unsaved(), () => { if (!this.gone) this.setState({editOpen: false, newTitle: null, newAbout: null}); });
    }

    componentDidUpdate(prevProps) {
        if (prevProps.mixKey !== this.props.mixKey || prevProps.authToken !== this.props.authToken) this.fetch();
        if (this.state.mix) document.title = `${this.state.mix.title} - ${window.SITE.name}`;
    }

    componentWillUnmount() {
        this.gone = true;
        this.off();
        this.unwatch();
    }

    async fetch() {
        const key = this.props.mixKey;
        try {
            const mix = await getMix(key, this.props.authToken);
            if (!this.gone && key === this.props.mixKey) this.setState({mix, missing: false});
        } catch (error) {
            if (!this.gone && key === this.props.mixKey) this.setState({mix: null, missing: true});
        }
    }

    async change(changes) {
        try {
            const changed = await changeMix(this.props.authToken, this.props.mixKey, changes);
            if (!this.gone) {
                // Whatever was not saved by this stays as it is being written.
                this.setState({mix: {...this.state.mix, ...changed}, failed: null,
                    ...("title" in changes ? {newTitle: null} : {}), ...("about" in changes ? {newAbout: null} : {})});
            }
        } catch (error) {
            if (!this.gone) this.setState({failed: "That could not be saved."});
        }
    }

    async saveCover(cover) {
        const saved = await setMixCover(this.props.authToken, this.props.mixKey, cover);
        if (!this.gone) {
            this.setState({mix: {...this.state.mix, cover: saved.cover, coverPending: !!saved.coverPending, coverRefused: false}});
        }
    }

    rename() {
        const title = (this.state.newTitle || "").trim();
        if (title && title !== this.state.mix.title) this.change({title});
    }

    async remove() {
        try {
            await removeMix(this.props.authToken, this.props.mixKey);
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
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(MixInfo);
