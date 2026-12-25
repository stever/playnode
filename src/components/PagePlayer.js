import React, {Suspense} from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {LightSpeed} from "react-reveal";
import {Link, withRouter} from "react-router-dom";
import classNames from "classnames";
import PlayIcon from "@material-ui/icons/PlayArrow";
import TelevisionIcon from "mdi-material-ui/Television";
import TelevisionOffIcon from "mdi-material-ui/TelevisionOff";
import TelevisionPlayIcon from "mdi-material-ui/TelevisionPlay";
import PauseIcon from "@material-ui/icons/Pause";
import SkipPreviousIcon from "@material-ui/icons/SkipPrevious";
import SkipNextIcon from "@material-ui/icons/SkipNext";
import ShuffleIcon from "@material-ui/icons/Shuffle";
import AccountCircleIcon from "@material-ui/icons/AccountCircle";
import SettingsIcon from "@material-ui/icons/Settings";
import LookSwitch from "./LookSwitch";
import {addEllipsisTitles} from "../functions";
import {pause, resume, previous, next, loadPlaylist, playTrack} from "../redux/actions/track";
import {openLogin} from "../redux/actions/identity";
import {
    getRandomPresetID,
    hideContents,
    unhideContents,
    setVisualsOff,
} from "../redux/actions/visuals";
import FavouriteButton from "./FavouriteButton";
import SeekBar from "./SeekBar";
import {getFormattedTrackTime} from "../functions";
import {PlayState} from "../PlayState";
import desk from "../desk";
import {startFromTop} from "../engine";

const Settings = React.lazy(() => import("./Settings"));
const Mix = React.lazy(() => import("./Mix"));
const POPUP_FADE_MS = 160; // How long the visualiser settings take to fade away (see Settings.less).
const MIXER_SLIDE_MS = 280; // How long the mixer takes to slide out of the bar or back in (see Mix.less).

class PagePlayer extends React.Component {

    state = {
        settingsOpen: false,
        settingsMounted: false, // It stays in the page while it fades away.
        mixerOpen: window.localStorage.mixerOpen === 'true', // The mixer: a panel that rises from the bar, over any page.
        mixerMounted: window.localStorage.mixerOpen === 'true', // It stays in the page while it slides away.
        front: "mixer", // Which of the mixer and the visualiser settings was opened last: "mixer" or "settings".
    };

    static propTypes = {
        trackContext: PropTypes.object, // Redux track state - may be null
        trackTimeElapsed: PropTypes.number.isRequired, // Redux track state
        trackDuration: PropTypes.number, // Redux track state - may be null
        playState: PropTypes.string.isRequired, // Redux track state
        hasNext: PropTypes.bool.isRequired, // Redux track state
        pageTracks: PropTypes.array.isRequired, // Redux track state
        contentsHidden: PropTypes.bool.isRequired, // Redux visuals state
        visualsOff: PropTypes.bool.isRequired, // Redux visuals state
        isRendering: PropTypes.bool.isRequired, // Redux visuals state
        visualsHidden: PropTypes.bool.isRequired, // Redux visuals state - no track is playing
        currentPresetID: PropTypes.number, // Redux visuals state - may be null
        currentPresetName: PropTypes.string, // Redux visuals state - may be null
        authToken: PropTypes.string, // Redux identity state - may be null
        userHandle: PropTypes.string, // Redux identity state - may be null
        windowWidth: PropTypes.number.isRequired, // Redux window state
        onOpenLogin: PropTypes.func.isRequired, // Redux identity action
        onSkipPreset: PropTypes.func.isRequired, // Redux visuals action
        onLoadPlaylist: PropTypes.func.isRequired, // Redux track action
        onPlayTrack: PropTypes.func.isRequired, // Redux track action
        onPause: PropTypes.func.isRequired, // Redux track action
        onResume: PropTypes.func.isRequired, // Redux track action
        onPrevious: PropTypes.func.isRequired, // Redux track action
        onNext: PropTypes.func.isRequired, // Redux track action
        onHideContents: PropTypes.func.isRequired, // Redux visuals action
        onUnhideContents: PropTypes.func.isRequired, // Redux visuals action
        onSetVisualsOff: PropTypes.func.isRequired, // Redux visuals action
    };

    ref = React.createRef();

    render() {

        let inactive = true;
        switch (this.props.playState) {
            case PlayState.Playing:
            case PlayState.Paused:
            case PlayState.Finished:
                inactive = false;
                break;
        }

        const prevBtnClass = classNames({
            'icon-button': true,
            'inactive': inactive || this.inRoom()
        });

        const playPauseBtnClass = classNames({
            'icon-button': true,
            'inactive': inactive && !this.canStart() && this.props.playState !== PlayState.Error,
            'play': true
        });

        const nextBtnClass = classNames({
            'icon-button': true,
            'inactive': inactive || !this.hasNext() || this.inRoom()
        });

        const byTrack = this.byTrack();

        // Listening to a room, the mixing is the DJ's: there is no mixer, and no moving between tracks.
        // Playing anything oneself leaves the room.
        const inRoom = this.inRoom();

        const trackTimeClass = classNames({
            'inactive': inactive,
            'track-time': true
        });

        const trackContext = this.props.trackContext;

        // Clicking the visuals button steps through these: behind the page, without the page, then off.
        // Holding shift goes the other way.
        let VisualsIcon = TelevisionIcon;
        let visualsTitle = "Visuals on. Click to hide the page.";
        if (this.props.visualsOff) {
            VisualsIcon = TelevisionOffIcon;
            visualsTitle = "Visuals off. Click to turn on.";
        } else if (this.props.contentsHidden) {
            VisualsIcon = TelevisionPlayIcon;
            visualsTitle = "Visuals only. Click to turn off.";
        }

        return (
            <React.Fragment>
                {this.state.settingsMounted &&
                <Suspense fallback={null}>
                    <Settings front={this.state.front === "settings"} closing={!this.state.settingsOpen}
                              onClose={() => this.setSettingsOpen(false)}/>
                </Suspense>
                }
                {/* The mixer is the bar opened up. It stays open from page to page and through the visuals' modes,
                    as the visualiser settings do, and leaves the page in use. Of the two, the one opened
                    last lies over the other. */}
                {this.state.mixerMounted && !inRoom &&
                <Suspense fallback={null}>
                    <Mix open={this.state.mixerOpen} onClose={() => this.setMixerOpen(false)}/>
                </Suspense>
                }
                <div className="page-player" ref={this.ref}>
                    {this.hasSeekBar() && <SeekBar/>}
                    <div className="left-controls">
                        <div className="block track-title">
                            {trackContext &&
                            <LightSpeed left>
                                <LightSpeed left spy={trackContext}>
                                    <div className="ellipsis">
                                        <Link to={`/${trackContext.trackSlug}`}>
                                            {trackContext.title}
                                        </Link>
                                    </div>
                                </LightSpeed>
                            </LightSpeed>
                            }
                        </div>
                        {/* The player's licence asks that its source code is offered to everyone who uses the site. */}
                        <div className="player-source ellipsis">
                            Powered by <a href={window.SITE.player.site} target="_blank" rel="noopener noreferrer"
                                          title={`${window.SITE.player.name}'s website`}>{window.SITE.player.name}</a>{window.SITE.player.mark}, free software under the <a
                            href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank"
                            rel="noopener noreferrer" title="GNU Affero General Public License, version 3 or later">GNU AGPL</a> &middot; <a
                            {...(window.SITE.player.source === "/source"
                                ? {href: "/source", title: `Download the source code of ${window.SITE.player.name} ${window.SITE.player.version}`}
                                : {href: window.SITE.player.source, target: "_blank", rel: "noopener noreferrer", title: `The source code of ${window.SITE.player.name} (this is ${window.SITE.player.version})`})}>source code</a>
                        </div>
                    </div>
                    <div className="middle-controls noselect">
                        {/* The mixer opens from here: it is the player opened up. A space as wide as its button, after
                            the next button, keeps play in the middle of the window. */}
                        <div className={classNames("icon-button mixer-toggle", {open: this.state.mixerOpen && !inRoom, inactive: inRoom})}
                             title={inRoom ? "The mixing is the DJ's while you listen to a room" : this.state.mixerOpen ? "Close the mixer" : "Mixer"}
                             onClick={() => { if (!inRoom) this.setMixerOpen(!this.state.mixerOpen); }}>
                            {/* Two decks side by side: A | B. */}
                            <svg viewBox="0 0 34 28" style={{width: "34px", height: "28px", marginRight: "16px"}} aria-hidden="true">
                                <rect x="1" y="4.5" width="32" height="19" rx="5" fill="none" stroke="currentColor" strokeWidth="1.6"/>
                                <line x1="17" y1="4.5" x2="17" y2="23.5" stroke="currentColor" strokeWidth="1.6"/>
                                {/* The letter of the current deck, the one that is heard, is lit. */}
                                <text className={desk.live === "a" ? "live" : undefined} x="9.2" y="18.4" textAnchor="middle" fontSize="12" fontWeight="700" fill="currentColor">A</text>
                                <text className={desk.live === "b" ? "live" : undefined} x="24.8" y="18.4" textAnchor="middle" fontSize="12" fontWeight="700" fill="currentColor">B</text>
                            </svg>
                        </div>
                        <div className={prevBtnClass} title={`Previous ${byTrack ? "track" : "section"}${this.state.mixerOpen ? "" : " (left arrow)"}`} onClick={() => this.handlePrevious()}>
                            <SkipPreviousIcon style={{width: "28px", height: "28px"}}/>
                        </div>
                        <div className={playPauseBtnClass} title="Play or pause (space)" onClick={() => this.handlePlayPause()}>
                            {/* Pause is shown while the track that the page is showing plays; otherwise play. */}
                            {this.props.playState === PlayState.Playing && !this.otherTrackOnPage() &&
                            <PauseIcon style={{width: "38px", height: "38px", margin: "0 12px"}}/>
                            }
                            {(this.props.playState !== PlayState.Playing || this.otherTrackOnPage()) &&
                            <PlayIcon style={{width: "38px", height: "38px", margin: "0 12px"}}/>
                            }
                        </div>
                        <div className={nextBtnClass} title={`Next ${byTrack ? "track" : "section"}${this.state.mixerOpen ? "" : " (right arrow)"}`} onClick={() => this.handleNext()}>
                            <SkipNextIcon style={{width: "28px", height: "28px"}}/>
                        </div>
                        <div className="mixer-balance"/>
                    </div>
                    <div className="right-controls">
                        <div className={trackTimeClass}>
                            {getFormattedTrackTime(this.props.trackTimeElapsed)} / {getFormattedTrackTime(this.props.trackDuration ?? trackContext?.time)}
                        </div>
                        <div className="stretch noselect preset-controls">
                            {this.props.isRendering && !this.props.visualsOff && !this.props.visualsHidden && this.props.currentPresetName &&
                            <React.Fragment>
                                <div className="preset-name ellipsis" title={this.props.currentPresetName}>
                                    {this.props.currentPresetName}
                                </div>
                                <FavouriteButton presetID={this.props.currentPresetID} size={24}/>
                                <div className="icon-button" title="Skip to another visual">
                                    <ShuffleIcon
                                        style={{width: "24px", height: "24px", display: "block"}}
                                        onClick={() => this.props.onSkipPreset()}
                                    />
                                </div>
                            </React.Fragment>
                            }
                        </div>
                        <LookSwitch/>
                        <div className="icon-button noselect settings-toggle" title="Visualiser settings">
                            <SettingsIcon
                                style={{width: "28px", height: "28px", marginRight: "12px"}}
                                onClick={() => this.setSettingsOpen(!this.state.settingsOpen)}
                            />
                        </div>
                        <div className="icon-button noselect" title={visualsTitle}>
                            <VisualsIcon
                                style={{width: "28px", height: "28px", marginRight: "12px"}}
                                onClick={(e) => this.handleVisualsClick(e)}
                            />
                        </div>
                        <div className="icon-button noselect">
                            {this.props.authToken &&
                            <span title={this.props.userHandle ? "Your profile" : "Your account"}>
                                {/* To the user's profile, where a pencil leads to their account; or straight
                                    to the account until they have chosen a handle. */}
                                <AccountCircleIcon
                                    style={{width: "28px", height: "28px"}}
                                    onClick={() => this.props.history.push(this.props.userHandle ? `/${this.props.userHandle}` : "/account")}
                                />
                            </span>
                            }
                            {!this.props.authToken &&
                            <span title="Log in" className="needs-login">
                                <AccountCircleIcon
                                    style={{width: "28px", height: "28px"}}
                                    onClick={() => this.props.onOpenLogin()}
                                />
                            </span>
                            }
                        </div>
                        <div className="pad noselect"/>
                    </div>
                </div>
            </React.Fragment>
        )
    }

    componentDidMount() {
        document.addEventListener('mousedown', this.handleMouseDown);
        document.addEventListener('keydown', this.handleKeyDown);
        document.addEventListener('keyup', this.handleKeyUp);
        this.setHeight();
        this.offDesk = desk.on((type) => {
            const inRoom = this.inRoom();
            if (type === 'live' || inRoom !== this.wasInRoom) this.forceUpdate();
            this.wasInRoom = inRoom;
        });

        if (this.props.trackContext) {
            addEllipsisTitles(this.ref.current);
        }

    }

    componentWillUnmount() {
        document.removeEventListener('mousedown', this.handleMouseDown);
        document.removeEventListener('keydown', this.handleKeyDown);
        document.removeEventListener('keyup', this.handleKeyUp);
        this.offDesk();
    }

    componentDidUpdate(prevProps, prevState, snapshot) {
        this.setHeight();

        // Handle change to track.
        if (this.props.trackContext !== prevProps.trackContext) {
            addEllipsisTitles(this.ref.current);
        }
    }

    inRoom() {
        // Whether a room is being listened to.
        return !!(desk.following && desk.following.live);
    }

    hasSeekBar() {
        // The seek strip is part of the bar only while there is a track for it to show: the one in the
        // player, or before anything has been played, the first on the page.
        return !!(this.props.trackContext
            || (this.props.playState === PlayState.Initial && this.props.pageTracks.length > 0));
    }

    setHeight() {
        // What sits above the bar (the mixer, the settings, a page that fills the window) goes by its height.
        const height = this.hasSeekBar() ? "64px" : "40px";
        if (this.height !== height) {
            this.height = height;
            document.documentElement.style.setProperty("--player-height", height);
        }
    }

    setSettingsOpen(settingsOpen) {
        this.setState(settingsOpen ? {settingsOpen, settingsMounted: true, front: "settings"} : {settingsOpen});

        // Closed, it fades away and is then taken out of the page.
        clearTimeout(this.settingsTimer);
        if (!settingsOpen) {
            this.settingsTimer = setTimeout(() => {
                if (!this.state.settingsOpen) this.setState({settingsMounted: false});
            }, POPUP_FADE_MS);
        }
    }

    setMixerOpen(mixerOpen) {
        window.localStorage.mixerOpen = mixerOpen;
        this.setState(mixerOpen ? {mixerOpen, mixerMounted: true, front: "mixer"} : {mixerOpen});

        // Closed, it slides back into the bar and is then taken out of the page.
        clearTimeout(this.mixerTimer);
        if (!mixerOpen) {
            this.mixerTimer = setTimeout(() => {
                if (!this.state.mixerOpen) this.setState({mixerMounted: false});
            }, MIXER_SLIDE_MS + 50);
        }
    }

    usingTabKey = false;
    spaceHandled = false;

    handleMouseDown = () => {
        this.usingTabKey = false;
    };

    handleKeyUp = (e) => {
        // Some browsers press the focused button when space is released.
        if (e.key === ' ' && this.spaceHandled) {
            this.spaceHandled = false;
            e.preventDefault();
        }
    };

    handleKeyDown = (e) => {
        if (e.key === 'Tab') {
            this.usingTabKey = true;
            return;
        }

        if (e.defaultPrevented || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) {
            return;
        }

        // There is nothing to control until a track has been played, other than starting the first one.
        if (this.props.playState === PlayState.Initial && !(e.key === ' ' && this.canStart())) {
            return;
        }

        // Leave the keys alone when typing or using a dialog.
        if (e.target.closest('input:not([type=checkbox]), textarea, select, [contenteditable], .MuiDialog-root')) {
            return;
        }

        switch (e.key) {
            case ' ':
                // Space presses a button or switch reached with the tab key, but not one last clicked with the mouse.
                if (this.usingTabKey && e.target.closest('button, [role=button], input')) {
                    return;
                }
                this.spaceHandled = true;
                this.handlePlayPause();
                break;
            case 'ArrowLeft':
                this.handlePrevious();
                break;
            case 'ArrowRight':
                if (this.hasNext()) {
                    this.handleNext();
                }
                break;
            default:
                return;
        }

        // Stop space from scrolling the page.
        e.preventDefault();
    };

    canStart() {
        return this.props.playState === PlayState.Initial && this.props.pageTracks.length > 0;
    }

    byTrack() {
        // On a track's project page the previous and next buttons move between its sections; on every other
        // page, between the tracks of the list that is playing.
        return !/\/project\/?$/.test(this.props.location.pathname);
    }

    hasNext() {
        if (!this.byTrack()) return this.props.hasNext;
        const {playlist, trackContext} = this.props;
        if (!trackContext) return false;
        const at = playlist.findIndex((track) => track.trackSlug === trackContext.trackSlug);
        return at >= 0 && at < playlist.length - 1;
    }

    otherTrackOnPage() {
        // The track that the page is showing, if it is not the one in the player. Play then starts it,
        // whatever the player was doing: the button is for what is being looked at.
        const {pageTracks, trackContext} = this.props;
        // Only on a page that is about one track: a list plays whichever of its rows was pressed.
        if (!trackContext || pageTracks.length !== 1) return null;
        return pageTracks.some(track => track.trackSlug === trackContext.trackSlug) ? null : pageTracks[0];
    }

    handlePlayPause() {
        const other = this.otherTrackOnPage();
        if (other && this.props.playState !== PlayState.Initial) {
            if (this.props.playState === PlayState.Loading) return;
            startFromTop(other.piece);
            this.props.onLoadPlaylist(this.props.pageTracks.map(track => ({...track, isPlaying: false})));
            this.props.onPlayTrack(other);
            return;
        }

        switch (this.props.playState) {
            case PlayState.Initial:
                // Start with the first track on the page.
                if (this.canStart()) {
                    const tracks = this.props.pageTracks;
                    this.props.onLoadPlaylist(tracks.map(track => ({...track, isPlaying: false})));
                    this.props.onPlayTrack(tracks[0]);
                }
                break;
            case PlayState.Loading:
                break; // Ignore clicks
            case PlayState.Error:
                this.props.onPlayTrack(this.props.trackContext); // Try again
                break;
            case PlayState.Playing:
                this.props.onPause();
                break;
            case PlayState.Paused:
            case PlayState.Finished:
                this.props.onResume();
                break;
        }
    }

    handlePrevious() {
        switch (this.props.playState) {
            case PlayState.Initial:
            case PlayState.Error:
                break; // Ignore clicks
            case PlayState.Loading:
            case PlayState.Playing:
            case PlayState.Paused:
            case PlayState.Finished:
                if (!this.inRoom()) this.props.onPrevious(this.byTrack());
                break;
        }
    }

    handleNext() {
        switch (this.props.playState) {
            case PlayState.Initial:
            case PlayState.Error:
                break; // Ignore clicks
            case PlayState.Loading:
            case PlayState.Playing:
            case PlayState.Paused:
            case PlayState.Finished:
                if (this.hasNext() && !this.inRoom()) this.props.onNext(this.byTrack());
                break;
        }
    }

    handleVisualsClick(e) {
        const modes = [
            {contentsHidden: false, visualsOff: false},
            {contentsHidden: true, visualsOff: false},
            {contentsHidden: false, visualsOff: true},
        ];

        const current = this.props.visualsOff ? 2 : this.props.contentsHidden ? 1 : 0;
        const step = e.shiftKey ? modes.length - 1 : 1;
        const {contentsHidden, visualsOff} = modes[(current + step) % modes.length];

        contentsHidden ? this.props.onHideContents() : this.props.onUnhideContents();
        this.props.onSetVisualsOff(visualsOff);
    }
}

const mapReduxStateToProps = (state) => ({
    trackContext: state.track.trackContext,
    trackTimeElapsed: state.track.trackTimeElapsed,
    trackDuration: state.track.trackDuration,
    playState: state.track.playState,
    hasNext: state.track.hasNext,
    playlist: state.track.playlist,
    pageTracks: state.track.pageTracks,
    contentsHidden: state.visuals.contentsHidden,
    visualsOff: state.visuals.visualsOff,
    visualsHidden: state.visuals.isHidden,
    isRendering: state.visuals.isRendering,
    currentPresetID: state.visuals.currentPresetID,
    currentPresetName: state.visuals.currentPresetName,
    authToken: state.identity.authToken,
    userHandle: state.identity.userInfo ? state.identity.userInfo.handle : null,
    windowWidth: state.window.width
});

const mapReduxDispatchToProps = (dispatch) => ({
    onOpenLogin: () => dispatch(openLogin()),
    onSkipPreset: () => dispatch(getRandomPresetID()),
    onLoadPlaylist: (playlist) => dispatch(loadPlaylist(playlist)),
    onPlayTrack: (trackContext) => dispatch(playTrack(trackContext)),
    onPause: () => dispatch(pause()),
    onResume: () => dispatch(resume()),
    onPrevious: (byTrack) => dispatch(previous(byTrack)),
    onNext: (byTrack) => dispatch(next(byTrack)),
    onHideContents: () => dispatch(hideContents()),
    onUnhideContents: () => dispatch(unhideContents()),
    onSetVisualsOff: (visualsOff) => dispatch(setVisualsOff(visualsOff)),
});

export default withRouter(connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(PagePlayer));