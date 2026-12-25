import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {withRouter, Link, Redirect} from "react-router-dom";
import axios from "axios";
import Dialog from "@material-ui/core/Dialog";
import DialogTitle from "@material-ui/core/DialogTitle";
import DialogContent from "@material-ui/core/DialogContent";
import DialogActions from "@material-ui/core/DialogActions";
import CrateButton from "./CrateButton";
import Button from "@material-ui/core/Button";
import PlayIcon from "@material-ui/icons/PlayArrow";
import EditIcon from "@material-ui/icons/EditOutlined";
import classNames from "classnames";
import {getFormattedTrackTime} from "../functions";
import {getTrackDetails, receivedTrackDetails, playTrack, loadPlaylist, setPageTracks} from "../redux/actions/track";
import {PlayState} from "../PlayState";
import {addressName, typedName, NO_LICENCE} from "../remixNames";
import ContentContainer from "./ContentContainer";
import Cover from "./Cover";
import CoverDialog from "./CoverDialog";
import RemixList from "./RemixList";
import TrackHeader from "./TrackHeader";
import {watch, leave} from "../unsaved";
import Profile from "./Profile";
import {startFromTop} from "../engine";

// The page about a track or a remix, at its address (where it is played and changed is the page under it,
// /<its address>/project): what it is, what it was made from, its
// licence, and the public remixes made from it, a page at a time. Everyone sees the same page. The maker of a
// remix has a button on it that opens a form, where they change its title, its address, its licence and
// whether it is public, and remove it; a publisher has the same button for the licence of a site's track.
class TrackInfo extends React.Component {

    static propTypes = {
        trackSlug: PropTypes.string.isRequired, // React component attribute
        tab: PropTypes.string, // React component attribute: which tab of a profile, where the name is a user's
        history: PropTypes.object.isRequired, // withRouter
        onReceivedTrackDetails: PropTypes.func.isRequired, // Redux track action
        onGetTrackDetails: PropTypes.func.isRequired, // Redux track action
        cachedTrackDetails: PropTypes.object.isRequired, // Redux track state
        userInfo: PropTypes.object, // Redux identity state - may be null
        authToken: PropTypes.string, // Redux identity state - may be null
        trackContext: PropTypes.object, // Redux track state - may be null
        playState: PropTypes.string.isRequired, // Redux track state
        onLoadPlaylist: PropTypes.func.isRequired, // Redux track action
        onPlayTrack: PropTypes.func.isRequired, // Redux track action
    };

    state = {
        editOpen: false, // The form that changes it, for whoever may.
        coverOpen: false, // Where its picture is chosen.
        removeOpen: false, // The popup that asks before a remix is removed.
        newTitle: null, // The remix's title as it is being changed, or null.
        newName: null, // The remix's name in its address as it is being changed, or null.
        failed: null, // What could not be done.
        remixes: null, // How many public remixes have been made from this, once the list has been fetched.
    };

    render() {
        const trackDetails = this.props.cachedTrackDetails[this.props.trackSlug];

        if (!trackDetails) {
            this.props.onGetTrackDetails(this.props.trackSlug);
            return <div/>;
        }

        // A remix that was asked for by an address it no longer has.
        if (trackDetails.movedTo) {
            return <Redirect to={`/${trackDetails.movedTo}`}/>;
        }

        // Not a track of the site: the name may be a user's handle, which is where their profile is.
        if (trackDetails.missing && !this.props.trackSlug.includes("/")) {
            return <Profile handle={this.props.trackSlug} tab={this.props.tab}/>;
        }

        if (trackDetails.missing) {
            return (
                <ContentContainer>
                    <div className="page">
                        <p className="empty">This is private, or it is not there. If it is yours, log in to see it.</p>
                    </div>
                </ContentContainer>
            );
        }

        const remix = trackDetails.remix;
        const mine = !!(remix && remix.mine);
        // A user's own track, made from nothing, is never called a remix.
        const what = remix && remix.original ? "track" : "remix";
        const licence = trackDetails.licence || NO_LICENCE;
        // A remix's address is its maker's handle and then a name of its own.
        const handle = (this.props.userInfo && this.props.userInfo.handle) || null;
        const named = mine && handle && trackDetails.slug.startsWith(`${handle}/`);
        const {remixes} = this.state;

        const canEdit = mine || licence.canSet;
        const current = this.isCurrentTrack(trackDetails);

        return (
            <ContentContainer>
                {/* On the header, as on the page where it is played: its name and what it was made from; and
                    for whoever may change it, a button that opens a form. */}
                <TrackHeader trackDetails={trackDetails}/>
                <div className="site-header-actions noselect">
                    {canEdit &&
                    <div className="icon-button" role="button" tabIndex={0}
                         title={mine ? `Change this ${what}: its title, address, licence and who can see it` : "Choose the licence of this track"}
                         onClick={() => this.setState({editOpen: true, newTitle: null, newName: null, failed: null})}
                         onKeyDown={(e) => {
                             if (e.key === "Enter") this.setState({editOpen: true, newTitle: null, newName: null, failed: null});
                         }}>
                        <EditIcon style={{width: "26px", height: "26px"}}/>
                    </div>
                    }
                </div>
                <div className="page about-track">
                    {/* How everyone sees it. */}
                    <div className="hero">
                        {/* Whoever may change it chooses its picture by pressing it. */}
                        {canEdit
                            ? <div className="hero-cover can-change" role="button" tabIndex={0} title="Choose the picture"
                                   onClick={() => this.setState({coverOpen: true})}
                                   onKeyDown={(e) => {
                                       if (e.key === "Enter") this.setState({coverOpen: true});
                                   }}>
                                <Cover cover={trackDetails.cover} name={trackDetails.title} size={148}/>
                                <span className="hero-cover-hint">Change</span>
                            </div>
                            : <div className="hero-cover"><Cover cover={trackDetails.cover} name={trackDetails.title} size={148}/></div>
                        }
                        <div className="hero-what">
                            <div className="hero-stats">
                                {trackDetails.bpm != null && <span className="stat"><b>{trackDetails.bpm}</b> BPM</span>}
                                <span className="stat"><b>{getFormattedTrackTime(trackDetails.time)}</b></span>
                                {remixes > 0 &&
                                <span className="stat"><b>{remixes}</b> {remixes === 1 ? "remix" : "remixes"}</span>
                                }
                                {remix && !remix.public && <span className="stat badge">Private</span>}
                            </div>
                            {/* What it was made from is on the header. Where that is itself a remix, this says
                                which of the site's tracks it all comes from. */}
                            {remix && remix.origin && remix.origin.path !== remix.source.path &&
                            <p className="hero-text">
                                Made from <Link to={remix.source.path}>{remix.source.title}</Link>, which comes
                                from <Link to={remix.origin.path}>{remix.origin.title}</Link>
                            </p>
                            }
                            <div className="hero-buttons">
                                <Button variant="contained" color="primary" startIcon={<PlayIcon/>}
                                        className={classNames({current})} onClick={() => this.playTrack(trackDetails)}>
                                    Play
                                </Button>
                                <Button variant="outlined" color="primary" component={Link} to={`/${trackDetails.slug}/project`}>
                                    Play with it
                                </Button>
                                <CrateButton track={trackDetails} size={30}/>
                            </div>
                        </div>
                    </div>

                    {mine && remix.coverPending &&
                    <p className="note">Only you see the image you chose as its picture until a moderator has looked at it. Others see a pattern.</p>
                    }
                    {mine && remix.coverRefused &&
                    <p className="note">The image you chose as its picture was not accepted. Press the picture to choose another.</p>
                    }
                    <div className="cards">
                        {trackDetails.about &&
                        <div className="card">
                            <h2>About</h2>
                            {/* Never more than four lines, however much was written: the whole is under the pointer. */}
                            <p className="about-text" title={trackDetails.about}>{trackDetails.about}</p>
                        </div>
                        }
                        <div className="card">
                            <h2>Licence</h2>
                            <p className="licence-line">
                                <span className="licence-name">{licence.name}</span>
                                {licence.url &&
                                <a href={licence.url} target="_blank" rel="noopener noreferrer license">What it allows</a>
                                }
                            </p>
                            <p className="note">{licence.remixOptions && this.remixAllowedText(licence)}</p>
                        </div>
                    </div>

                    {/* The public remixes made from it: a way to find what others have done with it.
                        Nothing is shown if there are none. */}
                    <RemixList title={`Remixes of ${remix ? "this" : trackDetails.title}`}
                               address={remix
                                   ? `/api/remixes/${encodeURIComponent(remix.key)}/remixes`
                                   : `/api/tracks/${encodeURIComponent(trackDetails.slug)}/remixes`}
                               onTotal={(total) => this.setState({remixes: total})}/>
                </div>

                {canEdit &&
                <CoverDialog open={this.state.coverOpen} trackDetails={trackDetails}
                             onClose={() => this.setState({coverOpen: false})}
                             onSave={(cover) => this.saveCover(trackDetails, cover)}/>
                }

                {/* The form for whoever may change it: the maker of a remix, or a publisher for the licence of
                    one of the site's tracks. */}
                {canEdit &&
                <Dialog open={this.state.editOpen} onClose={() => this.closeEdit()}
                        maxWidth="sm" fullWidth aria-labelledby="track-edit-title">
                    <DialogTitle id="track-edit-title">{mine ? `Change this ${what}` : `The licence of ${trackDetails.title}`}</DialogTitle>
                    <DialogContent className="track-info">
                        {mine &&
                        <React.Fragment>
                            <div className="remix-title">
                                <label>
                                    Title
                                    <input type="text" maxLength={80}
                                           value={this.state.newTitle != null ? this.state.newTitle : trackDetails.title}
                                           onChange={(e) => this.setState({newTitle: e.target.value})}
                                           onKeyDown={(e) => {
                                               if (e.key === "Enter") this.renameRemix(trackDetails);
                                           }}/>
                                </label>
                                <Button disabled={this.state.newTitle == null || !this.state.newTitle.trim() || this.state.newTitle.trim() === trackDetails.title}
                                        onClick={() => this.renameRemix(trackDetails)}>
                                    Rename
                                </Button>
                            </div>
                            {named &&
                            <React.Fragment>
                                <div className="remix-title">
                                    <label>
                                        Address
                                        <span className="address-start">/{handle}/</span>
                                        <input type="text" maxLength={60} spellCheck={false}
                                               value={this.state.newName != null ? this.state.newName : remix.name}
                                               onChange={(e) => this.setState({newName: typedName(e.target.value), failed: null})}
                                               onKeyDown={(e) => {
                                                   if (e.key === "Enter") this.moveRemix(trackDetails);
                                               }}/>
                                    </label>
                                    <Button disabled={!addressName(this.state.newName || "") || addressName(this.state.newName || "") === remix.name}
                                            onClick={() => this.moveRemix(trackDetails)}>
                                        Change
                                    </Button>
                                </div>
                                <p className="dim">Links to the address it has now stop working when it is changed.</p>
                            </React.Fragment>
                            }
                            <div className="remix-title">
                                <label className="tick">
                                    <input type="checkbox" checked={remix.public}
                                           onChange={(e) => this.setPublic(trackDetails, e.target.checked)}/>
                                    Public
                                </label>
                            </div>
                            <p className="dim">
                                {!remix.public
                                    ? `Only you can see this ${what}.`
                                    : remix.by
                                        ? `Anyone with its link can open this ${what}, and it is listed on your profile.`
                                        : `Anyone with its link can open this ${what}. It does not say whose it is, as your profile is not public.`}
                            </p>
                        </React.Fragment>
                        }
                        {licence.canSet &&
                        <React.Fragment>
                            <div className="remix-title licence">
                                <label>
                                    Licence
                                    <select value={licence.id} onChange={(e) => this.setLicence(trackDetails, e.target.value)}>
                                        {licence.options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                                    </select>
                                </label>
                            </div>
                            <p className="dim">
                                {licence.options.length === 1
                                    ? "What this was made from asks that remixes of it are shared the same way, so this cannot be changed. "
                                    : ""}
                                {licence.remixOptions && this.remixAllowedText(licence)}
                            </p>
                        </React.Fragment>
                        }
                        {this.state.failed && <p className="failed">{this.state.failed}</p>}
                    </DialogContent>
                    <DialogActions>
                        {mine &&
                        <Button onClick={() => this.setState({editOpen: false, removeOpen: true, failed: null})}>Remove this {what}</Button>
                        }
                        <Button onClick={() => this.closeEdit()}>Done</Button>
                    </DialogActions>
                </Dialog>
                }
                <Dialog open={this.state.removeOpen} onClose={() => this.setState({removeOpen: false})}
                        maxWidth="xs" fullWidth aria-labelledby="track-remove-title">
                    <DialogTitle id="track-remove-title">Remove {"\u201c"}{trackDetails.title}{"\u201d"}?</DialogTitle>
                    <DialogContent className="track-info">
                        <p>
                            {what === "track"
                                ? "The track is removed for good. This cannot be undone. Remixes that others made from it stay, and go on playing."
                                : "The remix is removed for good. This cannot be undone. What it was made from is not touched."}
                        </p>
                        {this.state.failed && <p className="failed">{this.state.failed}</p>}
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => this.setState({removeOpen: false})}>Cancel</Button>
                        <Button color="primary" variant="contained" onClick={() => this.removeRemix(trackDetails)}>
                            Remove it
                        </Button>
                    </DialogActions>
                </Dialog>
            </ContentContainer>
        );
    }

    isCurrentTrack(trackDetails) {
        const {trackContext, playState} = this.props;
        return trackContext != null && playState !== PlayState.Error && trackContext.trackSlug === trackDetails.slug;
    }

    contextOf(trackDetails) {
        return {
            trackSlug: trackDetails.slug,
            title: trackDetails.title,
            piece: trackDetails.piece,
            settings: trackDetails.settings,
            time: trackDetails.time
        };
    }

    playTrack(trackDetails) {
        const trackContext = this.contextOf(trackDetails);
        startFromTop(trackContext.piece);
        this.props.onLoadPlaylist([{...trackContext, isPlaying: false}]);
        this.props.onPlayTrack(trackContext);
    }

    componentDidMount() {
        this.follow();
        this.unwatch = watch(() => this.unsaved());
    }

    unsaved() {
        // Whether a title or an address has been written in the form and not saved.
        const {trackDetails} = this.props;
        const {editOpen, newTitle, newName} = this.state;
        if (!editOpen || !trackDetails) return false;
        const remix = trackDetails.remix;
        return (newTitle != null && newTitle.trim() !== trackDetails.title) ||
            (newName != null && !!remix && newName !== remix.name);
    }

    closeEdit() {
        leave(this.unsaved(), () => { if (!this.gone) this.setState({editOpen: false, newTitle: null, newName: null}); });
    }

    componentDidUpdate(prevProps) {
        // What may be seen and done depends on who is logged in.
        if (this.props.authToken !== prevProps.authToken) {
            this.props.onGetTrackDetails(this.props.trackSlug);
        }
        if (this.props.trackSlug !== prevProps.trackSlug) {
            this.setState({newTitle: null, newName: null, failed: null});
        }
        this.follow();
    }

    componentWillUnmount() {
        this.gone = true;
        this.unwatch();
        this.setPageTrack(null);
    }

    setPageTrack(trackDetails) {
        // The page is about one track: it is what the player's play button and seek strip are for here.
        if (trackDetails === this.pageTrack) return;
        if (!trackDetails && !this.pageTrack) return;
        this.pageTrack = trackDetails;
        this.props.onSetPageTracks(trackDetails ? [this.contextOf(trackDetails)] : []);
    }

    follow() {
        // Once the track is known: the page's title. The count of remixes is forgotten when the page shows
        // something else. A remix is known by its key, which stays the same when its address is changed.
        const trackDetails = this.props.cachedTrackDetails[this.props.trackSlug];
        if (!trackDetails || trackDetails.missing || trackDetails.movedTo) {
            this.setPageTrack(null);
            return;
        }

        this.setPageTrack(trackDetails);

        document.title = `${trackDetails.title} | ${window.SITE.name}`;

        const listed = trackDetails.remix ? `remix ${trackDetails.remix.key}` : `track ${trackDetails.slug}`;
        if (this.listed !== listed) {
            this.listed = listed;
            this.setState({remixes: null});
        }
    }

    authHeaders() {
        return {headers: {'Authorization': `Bearer ${this.props.authToken}`}};
    }

    remixAllowedText(licence) {
        // Whether others may make remixes of the track, in a line.
        const others = ["cc0", "by", "by-sa", "by-nc", "by-nc-sa"].includes(licence.id);
        if (others) return "Others may make remixes of it.";
        return licence.canRemix ? "Others may not make remixes of it; you may." : "Remixes of it may not be made.";
    }

    async saveCover(trackDetails, cover) {
        // Keep the picture chosen for a remix of the listener's own, or for a track of the site by one who
        // may publish its tracks. A failure is for the one who asked to say.
        const address = trackDetails.remix
            ? `/api/me/remixes/${trackDetails.remix.key}/cover`
            : `/api/tracks/${encodeURIComponent(trackDetails.slug)}/cover`;
        const response = await axios.put(address, {cover}, this.authHeaders());
        this.props.onReceivedTrackDetails({
            ...trackDetails,
            cover: response.data.cover,
            remix: trackDetails.remix && {...trackDetails.remix, coverPending: !!response.data.coverPending, coverRefused: false},
        });
    }

    async setPublic(trackDetails, isPublic) {
        try {
            await axios.put(`/api/me/remixes/${trackDetails.remix.key}`, {public: isPublic}, this.authHeaders());
            this.setState({failed: null});
            this.props.onGetTrackDetails(trackDetails.slug);
        } catch (error) {
            this.setState({failed: "That could not be changed."});
        }
    }

    async setLicence(trackDetails, licence) {
        // Choose what the track is shared under: a remix of the listener's own, or a track of the site for
        // one who may publish its tracks.
        const address = trackDetails.remix
            ? `/api/me/remixes/${trackDetails.remix.key}`
            : `/api/tracks/${encodeURIComponent(trackDetails.slug)}/licence`;
        try {
            await axios.put(address, {licence}, this.authHeaders());
            this.setState({failed: null});
            this.props.onGetTrackDetails(trackDetails.slug);
        } catch (error) {
            this.setState({failed: "The licence could not be changed."});
        }
    }

    async renameRemix(trackDetails) {
        const title = (this.state.newTitle || "").trim();
        if (!title || title === trackDetails.title) return;

        try {
            await axios.put(`/api/me/remixes/${trackDetails.remix.key}`, {title}, this.authHeaders());
            this.props.onReceivedTrackDetails({...trackDetails, title});
            this.setState({newTitle: null, failed: null});
        } catch (error) {
            this.setState({failed: "The title could not be changed."});
        }
    }

    async moveRemix(trackDetails) {
        // Change the remix's name in its address, and go to the page about it where it now is.
        const name = addressName(this.state.newName || "");
        if (!name || name === trackDetails.remix.name) return;

        try {
            const response = await axios.put(`/api/me/remixes/${trackDetails.remix.key}`, {slug: name}, this.authHeaders());
            const slug = response.data.slug;
            this.props.onReceivedTrackDetails({...trackDetails, slug, remix: {...trackDetails.remix, name}});
            this.setState({newName: null, failed: null});
            this.props.history.replace(`/${slug}`);
            this.props.onReceivedTrackDetails({slug: trackDetails.slug, movedTo: slug});
        } catch (error) {
            const status = error.response && error.response.status;
            this.setState({failed: status === 409 ? "That address is taken: you have a track or a remix there, or the site uses the name." : "The address could not be changed."});
        }
    }

    async removeRemix(trackDetails) {
        try {
            await axios.delete(`/api/me/remixes/${trackDetails.remix.key}`, this.authHeaders());
            this.props.onReceivedTrackDetails({slug: trackDetails.slug, missing: true});
            this.setState({removeOpen: false});
            this.props.history.push("/");
        } catch (error) {
            this.setState({failed: "The remix could not be removed."});
        }
    }
}

const mapReduxStateToProps = (state) => ({
    cachedTrackDetails: state.track.cachedTrackDetails,
    authToken: state.identity.authToken,
    userInfo: state.identity.userInfo,
    trackContext: state.track.trackContext,
    playState: state.track.playState,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onGetTrackDetails: (trackSlug) => dispatch(getTrackDetails(trackSlug)),
    onReceivedTrackDetails: (trackDetails) => dispatch(receivedTrackDetails(trackDetails)),
    onLoadPlaylist: (playlist) => dispatch(loadPlaylist(playlist)),
    onPlayTrack: (trackContext) => dispatch(playTrack(trackContext)),
    onSetPageTracks: (tracks) => dispatch(setPageTracks(tracks)),
});

export default withRouter(connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(TrackInfo));
