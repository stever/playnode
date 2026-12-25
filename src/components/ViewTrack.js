import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {withRouter, Link, Redirect} from "react-router-dom";
import axios from "axios";
import {getFormattedTrackTime} from "../functions";
import {getTrackDetails, getTrackList, receivedTrackDetails} from "../redux/actions/track";
import {openLogin, getUserInfo} from "../redux/actions/identity";
import engine from "../engine";
import Dialog from "@material-ui/core/Dialog";
import DialogTitle from "@material-ui/core/DialogTitle";
import DialogContent from "@material-ui/core/DialogContent";
import DialogActions from "@material-ui/core/DialogActions";
import Button from "@material-ui/core/Button";
import InfoIcon from "@material-ui/icons/InfoOutlined";
import ResetIcon from "@material-ui/icons/SettingsBackupRestore";
import UndoIcon from "@material-ui/icons/Undo";
import RedoIcon from "@material-ui/icons/Redo";
import RemixIcon from "@material-ui/icons/CallSplit";
import PublishIcon from "@material-ui/icons/Publish";
import classNames from "classnames";
import {undo, redo, canUndo, canRedo, onHistory} from "../history";
import {resetSettings} from "../trackSettings";
import Instrument from "./Instrument";
import TrackHeader from "./TrackHeader";
import {addressName, typedName, NO_LICENCE} from "../remixNames";
import {renderGoodStill} from "../covers";

class ViewTrack extends React.Component {

    static propTypes = {
        trackSlug: PropTypes.string.isRequired, // React component attribute
        location: PropTypes.object.isRequired, // withRouter
        history: PropTypes.object.isRequired, // withRouter
        onReceivedTrackDetails: PropTypes.func.isRequired, // Redux track action
        onOpenLogin: PropTypes.func.isRequired, // Redux identity action
        onGetTrackList: PropTypes.func.isRequired, // Redux track action
        onGetUserInfo: PropTypes.func.isRequired, // Redux identity action
        userInfo: PropTypes.object, // Redux identity state - may be null
        onGetTrackDetails: PropTypes.func.isRequired, // Redux track action
        cachedTrackDetails: PropTypes.object.isRequired, // Redux track state
        selectedTrackDetailsKey: PropTypes.string, // Redux track state - may be null
        authToken: PropTypes.string, // Redux identity state - may be null
    };

    state = {
        resetOpen: false,
        remixOpen: false, // The popup that makes a remix of this track.
        remixTitle: "",
        remixLicence: null, // The licence chosen for the remix that is being made.
        remixName: null, // Its name in its address, if one has been typed; otherwise it is made from the title.
        remixHandle: "", // The handle being chosen by a user who has none, which a remix's address starts with.
        publishOpen: false, // The popup that asks before a remix is made the site's own track.
        failed: null, // What could not be done, to say so in the popup.
    };

    render() {
        const trackDetails = this.getTrackDetails();

        if (!trackDetails) {
            this.props.onGetTrackDetails(this.props.trackSlug);
            return <div/>;
        }

        // A remix that was asked for by an address it no longer has.
        if (trackDetails.movedTo) {
            return <Redirect to={`/${trackDetails.movedTo}/project`}/>;
        }

        // A remix that is private to someone else, or is not there.
        if (trackDetails.missing) {
            return (
                <div className="view-track">
                    <div className="instrument">
                        <div className="panel">
                            This remix is private, or it is not there. If it is yours, log in to see it.
                        </div>
                    </div>
                </div>
            );
        }

        const remix = trackDetails.remix;
        const mine = !!(remix && remix.mine);
        // A remix's address is its maker's handle and then a name of its own.
        const handle = (this.props.userInfo && this.props.userInfo.handle) || null;
        // A server that has not been started again since licences came in does not send one.
        const licence = trackDetails.licence || NO_LICENCE;
        // A publisher may make a remix the site's own track, if that track is still on the site.
        // Someone else's remix only if its licence lets others build on it.
        const mayPublish = !!(remix && remix.origin && remix.origin.site !== false && remix.origin.there && licence.canRemix && this.props.userInfo
            && (this.props.userInfo.roles || []).includes("publisher"));

        return (
            <div className="view-track">
                {/* On the header: the track's name, and what it was made from. */}
                <TrackHeader trackDetails={trackDetails}/>
                <div className="site-header-actions noselect">
                    <div className={classNames("icon-button", "needs-login", {barred: !licence.canRemix})} role="button" tabIndex={0}
                         title={licence.canRemix
                             ? "Save this as a remix of your own: a new track, with everything as you have it now"
                             : `${trackDetails.title} is shared under a licence that does not allow remixes of it (${licence.name})`}
                         onClick={() => this.openRemix(trackDetails)}
                         onKeyDown={(e) => {
                             if (e.key === "Enter") this.openRemix(trackDetails);
                         }}>
                        <RemixIcon style={{width: "26px", height: "26px"}}/>
                    </div>
                    {mayPublish &&
                    <div className="icon-button" role="button" tabIndex={0}
                         title={`Publish this remix as ${remix.origin.title}: what every visitor hears`}
                         onClick={() => this.setState({publishOpen: true, failed: null})}
                         onKeyDown={(e) => {
                             if (e.key === "Enter") this.setState({publishOpen: true, failed: null});
                         }}>
                        <PublishIcon style={{width: "26px", height: "26px"}}/>
                    </div>
                    }
                    <div className={classNames("icon-button", {off: !canUndo(trackDetails.piece)})}
                         title="Undo the last change (Ctrl+Z)" role="button" tabIndex={0}
                         onClick={() => undo(trackDetails.piece)}
                         onKeyDown={(e) => {
                             if (e.key === "Enter") undo(trackDetails.piece);
                         }}>
                        <UndoIcon style={{width: "26px", height: "26px"}}/>
                    </div>
                    <div className={classNames("icon-button", {off: !canRedo(trackDetails.piece)})}
                         title="Redo the change that was undone (Ctrl+Shift+Z)" role="button" tabIndex={0}
                         onClick={() => redo(trackDetails.piece)}
                         onKeyDown={(e) => {
                             if (e.key === "Enter") redo(trackDetails.piece);
                         }}>
                        <RedoIcon style={{width: "26px", height: "26px"}}/>
                    </div>
                    {/* A remix of the listener's own is saved as it is changed: there is nothing to put it back to
                        but what undo gives. */}
                    {!mine &&
                    <div className="icon-button" title="Put everything back as the track was made" role="button" tabIndex={0}
                         onClick={() => this.setState({resetOpen: true})}
                         onKeyDown={(e) => {
                             if (e.key === "Enter") this.setState({resetOpen: true});
                         }}>
                        <ResetIcon style={{width: "26px", height: "26px"}}/>
                    </div>
                    }
                    {/* What there is to say about the track is on a page of its own, with the remixes made from it. */}
                    <Link className="icon-button" to={`/${trackDetails.slug}`}
                          title={`About ${trackDetails.title}: what it is, its licence and the remixes made from it`}>
                        <InfoIcon style={{width: "26px", height: "26px"}}/>
                    </Link>
                </div>
                <Dialog open={this.state.remixOpen} onClose={() => this.setState({remixOpen: false})}
                        maxWidth="xs" fullWidth aria-labelledby="track-remix-title">
                    <DialogTitle id="track-remix-title">Save as a remix of your own</DialogTitle>
                    <DialogContent className="track-info">
                        <p>
                            A new track is made under your account, with everything as you have it now: the dials,
                            the order, the sections you have changed and the visuals. It will say that it is a
                            remix of {trackDetails.title}. Only you can see it. {trackDetails.title} itself is not changed.
                        </p>
                        <div className="remix-title">
                            <label>
                                Title
                                <input type="text" maxLength={80} autoFocus value={this.state.remixTitle}
                                       onChange={(e) => this.setState({remixTitle: e.target.value})}
                                       onKeyDown={(e) => {
                                           if (e.key === "Enter") this.saveRemix(trackDetails);
                                       }}/>
                            </label>
                        </div>
                        {/* Its address starts with the user's handle. One who has none chooses it here. */}
                        {!handle &&
                        <React.Fragment>
                            <div className="remix-title">
                                <label>
                                    Your handle
                                    <input type="text" maxLength={30} spellCheck={false} value={this.state.remixHandle}
                                           placeholder="a name others know you by"
                                           onChange={(e) => this.setState({remixHandle: e.target.value.toLowerCase(), failed: null})}/>
                                </label>
                            </div>
                            <p className="dim">
                                Your remixes are kept under it. Small letters, digits and hyphens, two to thirty
                                of them. Nobody sees the email address you log in with.
                            </p>
                        </React.Fragment>
                        }
                        <div className="remix-title">
                            <label>
                                Address
                                <span className="address-start">/{handle || this.state.remixHandle || "…"}/</span>
                                <input type="text" maxLength={60} spellCheck={false}
                                       value={this.state.remixName != null ? this.state.remixName : addressName(this.state.remixTitle)}
                                       onChange={(e) => this.setState({remixName: typedName(e.target.value) || null, failed: null})}
                                       onKeyDown={(e) => {
                                           if (e.key === "Enter") this.saveRemix(trackDetails);
                                       }}/>
                            </label>
                        </div>
                        <div className="remix-title licence">
                            <label>
                                Licence
                                <select value={this.state.remixLicence || licence.remixDefault}
                                        disabled={licence.remixOptions.length === 1}
                                        onChange={(e) => this.setState({remixLicence: e.target.value})}>
                                    {licence.remixOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                                </select>
                            </label>
                        </div>
                        <p className="dim">
                            {licence.remixOptions.length === 1
                                ? `${trackDetails.title} asks that remixes of it are shared the same way it is, so the licence cannot be changed.`
                                : "What others may do with your remix, once you make it public. You can change this later."}
                        </p>
                        {this.state.failed && <p className="failed">{this.state.failed}</p>}
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => this.setState({remixOpen: false})}>Cancel</Button>
                        <Button color="primary" variant="contained"
                                disabled={!this.state.remixTitle.trim() || (!handle && !this.state.remixHandle)}
                                onClick={() => this.saveRemix(trackDetails)}>
                            Save the remix
                        </Button>
                    </DialogActions>
                </Dialog>
                {mayPublish &&
                <Dialog open={this.state.publishOpen} onClose={() => this.setState({publishOpen: false})}
                        maxWidth="xs" fullWidth aria-labelledby="track-publish-title">
                    <DialogTitle id="track-publish-title">Publish as {remix.origin.title}?</DialogTitle>
                    <DialogContent className="track-info">
                        <p>
                            {remix.origin.title} becomes what this remix is now: every visitor hears it this way, and
                            starts from it when they change it. Visitors who have saved changes of their own
                            to {remix.origin.title} keep them. This remix stays as it is.
                        </p>
                        <p>Your own changes to {remix.origin.title}, made on its page, are cleared, so that you see it as visitors do.</p>
                        {!remix.origin.sameVersion &&
                        <p className="failed">
                            {remix.origin.title} has been published again since this remix was made. Publishing the
                            remix puts {remix.origin.title} back to the notes and sounds that the remix has.
                        </p>
                        }
                        {this.state.failed && <p className="failed">{this.state.failed}</p>}
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => this.setState({publishOpen: false})}>Cancel</Button>
                        <Button color="primary" variant="contained" onClick={() => this.publishRemix(trackDetails)}>
                            Publish it
                        </Button>
                    </DialogActions>
                </Dialog>
                }
                <Dialog open={this.state.resetOpen} onClose={() => this.setState({resetOpen: false})}
                        maxWidth="xs" fullWidth aria-labelledby="track-reset-title">
                    <DialogTitle id="track-reset-title">Put everything back?</DialogTitle>
                    <DialogContent className="track-info">
                        <p>
                            Every dial, the tempo, the muted parts and the visuals chosen for the sections go back
                            to how the track was made.
                            {this.props.authToken ? " What was saved for you is removed." : ""}
                        </p>
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => this.setState({resetOpen: false})}>Cancel</Button>
                        <Button color="primary" variant="contained" onClick={() => {
                            resetSettings(trackDetails.piece, trackDetails.slug, this.props.authToken);
                            this.setState({resetOpen: false});
                        }}>
                            Put it back
                        </Button>
                    </DialogActions>
                </Dialog>
                <Instrument trackDetails={trackDetails}/>
            </div>
        )
    }

    // ---------- remixes ----------

    authHeaders() {
        return {headers: {'Authorization': `Bearer ${this.props.authToken}`}};
    }

    openRemix(trackDetails) {
        // Making a remix needs a login: without one, changes are only kept until the page is closed.
        if (!this.props.authToken) {
            this.props.onOpenLogin();
            return;
        }
        if (!(trackDetails.licence || NO_LICENCE).canRemix) return;
        this.setState({
            remixOpen: true, remixTitle: `${trackDetails.title} remix`, remixLicence: null, remixName: null,
            remixHandle: "", failed: null
        });
    }

    async saveRemix(trackDetails) {
        // Make a new track of the listener's own from this one as it is now, and go to it.
        const title = this.state.remixTitle.trim();
        if (!title) return;

        // A user who has no handle chooses one first: the remix's address starts with it.
        if (!(this.props.userInfo && this.props.userInfo.handle)) {
            if (!this.state.remixHandle) return;
            try {
                await axios.put('/api/me/profile', {handle: this.state.remixHandle}, this.authHeaders());
                this.props.onGetUserInfo(this.props.authToken);
            } catch (error) {
                const status = error.response && error.response.status;
                this.setState({
                    failed: status === 409 ? "That handle is taken."
                        : status === 400 ? "A handle is two to thirty small letters, digits and hyphens, and starts with a letter or a digit."
                            : "The handle could not be saved. If you have been logged out, log in and try again."
                });
                return;
            }
        }

        // Its name in its address is sent only if one was typed. Otherwise the server makes one from the
        // title, with a number after it if the user already has a remix of that name.
        const source = trackDetails.remix ? {remix: trackDetails.remix.key} : {track: trackDetails.slug};
        const name = this.state.remixName != null ? addressName(this.state.remixName) : "";
        try {
            const response = await axios.post('/api/me/remixes',
                {source, title, licence: this.state.remixLicence || (trackDetails.licence || NO_LICENCE).remixDefault,
                    ...(name ? {slug: name} : {}),
                    settings: engine.getSettings(trackDetails.piece)}, this.authHeaders());
            this.setState({remixOpen: false});
            this.props.history.push(`/${response.data.slug}/project`);
            this.firstCover(response.data.key, engine.getSettings(trackDetails.piece));
        } catch (error) {
            const status = error.response && error.response.status;
            this.setState({
                failed: status === 409 ? "You already have a remix at that address."
                    : "The remix could not be saved. If you have been logged out, log in and try again."
            });
        }
    }

    async firstCover(key, settings) {
        // A new remix starts with a still for its picture: a moment of the first visual chosen for its
        // sections, or of one of the site's visuals by chance. Its maker can choose another on the page
        // about it. If this cannot be done the remix has a pattern made from its title, as before.
        try {
            const chosen = Object.values(settings.visuals || {}).find((list) => list.length > 0);
            const still = await renderGoodStill(chosen ? chosen[0].id : null);
            await axios.put(`/api/me/remixes/${key}/cover`,
                {cover: {kind: "still", image: still.image, preset: still.preset}}, this.authHeaders());
        } catch (error) {
            console.error('Unable to make a picture for the remix:', error);
        }
    }

    async publishRemix(trackDetails) {
        // Make the remix the site's own track, then go to that track as visitors now have it.
        const {origin, key} = trackDetails.remix;
        try {
            await axios.post(`/api/remixes/${key}/publish`, {}, this.authHeaders());
            this.props.onGetTrackDetails(origin.slug);
            this.props.onGetTrackList();
            this.setState({publishOpen: false});
            this.props.history.push(`${origin.path}/project`);
        } catch (error) {
            this.setState({failed: "The remix could not be published."});
        }
    }

    handleKeyDown = (e) => {
        // Ctrl+Z undoes and Ctrl+Shift+Z or Ctrl+Y redoes (Cmd on a Mac), except while typing in a box,
        // where the keys undo the typing.
        if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
        const key = e.key.toLowerCase();
        if (key !== "z" && key !== "y") return;
        const tag = e.target && e.target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || (e.target && e.target.isContentEditable)) return;
        const trackDetails = this.getTrackDetails();
        if (!trackDetails || trackDetails.missing) return;

        e.preventDefault();
        if (key === "y" || e.shiftKey) redo(trackDetails.piece); else undo(trackDetails.piece);
    };

    componentWillUnmount() {
        this.gone = true;
        document.removeEventListener("keydown", this.handleKeyDown);
        if (this.stopHistory) this.stopHistory();
    }

    componentDidMount() {
        document.addEventListener("keydown", this.handleKeyDown);
        this.stopHistory = onHistory(() => this.forceUpdate());
        this.updateDocumentTitle();
    }

    componentDidUpdate(prevProps, prevState, snapshot) {

        // Handle loading track.
        if (this.props.selectedTrackDetailsKey !== prevProps.selectedTrackDetailsKey) {
            this.updateDocumentTitle();
        }

        // Handle changing track.
        // NOTE: This is more effective than checking props.
        if (this.props.location !== prevProps.location) {
            this.updateDocumentTitle();
            this.setState({failed: null});
        }

        // A remix may have been given a new title.
        this.updateDocumentTitle();

        // A remix that could not be seen may be the listener's own: ask again once they have logged in.
        // One that was theirs is no longer shown once they have logged out.
        // And what may be done with any track depends on who is logged in.
        if (this.props.authToken !== prevProps.authToken) {
            this.props.onGetTrackDetails(this.props.trackSlug);
        }
    }

    updateDocumentTitle() {
        const trackDetails = this.getTrackDetails();
        if (!trackDetails || trackDetails.missing) return;

        document.title = `${trackDetails.title} | ${window.SITE.name}`;
    }

    getTrackDetails() {
        return this.props.cachedTrackDetails[this.getTrackKey()];
    }

    getTrackKey() {
        return this.props.trackSlug;
    }
}

const mapReduxStateToProps = (state) => ({
    cachedTrackDetails: state.track.cachedTrackDetails,
    selectedTrackDetailsKey: state.track.selectedTrackDetailsKey,
    authToken: state.identity.authToken,
    userInfo: state.identity.userInfo,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onGetTrackDetails: (trackSlug) => dispatch(getTrackDetails(trackSlug)),
    onReceivedTrackDetails: (trackDetails) => dispatch(receivedTrackDetails(trackDetails)),
    onOpenLogin: () => dispatch(openLogin()),
    onGetTrackList: () => dispatch(getTrackList()),
    onGetUserInfo: (authToken) => dispatch(getUserInfo(authToken)),
});

export default withRouter(connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(ViewTrack));