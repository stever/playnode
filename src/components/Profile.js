import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link, NavLink} from "react-router-dom";
import axios from "axios";
import Button from "@material-ui/core/Button";
import FeedIcon from "@material-ui/icons/RssFeed";
import EditIcon from "@material-ui/icons/EditOutlined";
import {openLogin, getUserInfo} from "../redux/actions/identity";
import {setPageTracks} from "../redux/actions/track";
import CoverDialog from "./CoverDialog";
import ContentContainer from "./ContentContainer";
import Avatar from "./Avatar";
import RemixList from "./RemixList";
import MixList from "./MixList";
import RoomList from "./RoomList";
import starred from "../starred";
import crate from "../crate";
import {hasOwnName, personName} from "../functions";

// A user's profile: what they say about themselves, the live sets and remixes they have made public, and a button to
// follow them. It is seen by anyone if the user has made their profile public, and otherwise only by the
// user themselves. It shows how many follow the user and how many they follow, and who, unless the user
// keeps that to themselves. A second tab, at /<handle>/favourites, has what they have starred: tracks and
// remixes (their crate), live sets and rooms, without what is private.
class Profile extends React.Component {

    static propTypes = {
        handle: PropTypes.string.isRequired, // React component attribute
        tab: PropTypes.string, // React component attribute: "favourites" for that tab of the user's own profile
        authToken: PropTypes.string, // Redux identity state - may be null
        onOpenLogin: PropTypes.func.isRequired, // Redux identity action
        onGetUserInfo: PropTypes.func.isRequired, // Redux identity action
        onSetPageTracks: PropTypes.func.isRequired, // Redux track action
    };

    // The rows of each list of tracks on the page, as the player takes them. What the player starts when
    // nothing has been chosen is those of the tab that is shown.
    rows = {tracks: [], remixes: [], liked: []};

    setRows(which, tracks) {
        this.rows[which] = tracks;
        this.tellPlayer();
    }

    tellPlayer() {
        if (this.gone) return;
        const seen = new Set();
        const shown = (this.props.tab === "favourites" ? this.rows.liked : [...this.rows.tracks, ...this.rows.remixes])
            .filter((track) => !seen.has(track.trackSlug) && seen.add(track.trackSlug));
        const told = shown.map((track) => track.trackSlug).join("\n");
        if (told === this.told) return;
        this.told = told;
        this.props.onSetPageTracks(shown);
    }

    state = {
        profile: null, // Null until it has been fetched; {missing: true} if it may not be seen.
        pictureOpen: false, // True while the user is choosing their own picture.
        liked: null, // {tracks, mixes, rooms}: their favourites as the visitor may see them, once fetched.
    };

    render() {
        const {profile} = this.state;
        if (!profile) return <div/>;

        if (profile.missing) {
            return (
                <ContentContainer>
                    <div className="page">
                        <p className="empty">This profile is private, or it is not there.</p>
                    </div>
                </ContentContainer>
            );
        }

        const counted = profile.followers != null;
        const favourites = this.props.tab === "favourites";
        const {liked} = this.state;
        const nothingStarred = liked && liked.tracks.length + liked.mixes.length + liked.rooms.length === 0;

        return (
            <ContentContainer>
                {/* Whose profile it is has a pencil at the top right, which leads to their account. */}
                {profile.mine &&
                <div className="site-header-actions noselect">
                    <Link className="icon-button" to="/account" title="Change your profile: your handle, what it says and who can see it">
                        <EditIcon style={{width: "26px", height: "26px"}}/>
                    </Link>
                </div>
                }
                <div className="page profile">
                    <div className="hero">
                        {/* The user chooses their own picture by pressing it. */}
                        {profile.mine
                            ? <div className="hero-cover round can-change" role="button" tabIndex={0} title="Choose your picture"
                                   onClick={() => this.setState({pictureOpen: true})}
                                   onKeyDown={(e) => {
                                       if (e.key === "Enter") this.setState({pictureOpen: true});
                                   }}>
                                <Avatar name={profile.handle} picture={profile.avatar} size={148}/>
                                <span className="hero-cover-hint">Change</span>
                            </div>
                            : <div className="hero-cover round"><Avatar name={profile.handle} picture={profile.avatar} size={148}/></div>
                        }
                        <div className="hero-what">
                            {/* The name and what can be done share a row, so that the words under them have the panel's whole width. */}
                            <div className="hero-head">
                                <h1>{personName(profile)}</h1>
                                <div className="hero-actions">
                                    {/* The handle, where they are shown by another name: a tag at the right of the panel. */}
                                    {hasOwnName(profile) &&
                                    <span className="handle-tag" title="Their handle: the name in the address of their profile and remixes">
                                        <span className="at">@</span>{profile.handle}
                                    </span>
                                    }
                                    {profile.canFollow &&
                                    <Button className="follow needs-login" variant={profile.followed ? "outlined" : "contained"} color="primary"
                                            onClick={() => this.follow(!profile.followed)}>
                                        {profile.followed ? "Following" : "Follow"}
                                    </Button>
                                    }
                                </div>
                            </div>
                            {profile.bio && <p className="hero-text">{profile.bio}</p>}
                            {profile.link &&
                            <p className="hero-link">
                                <a href={profile.link} target="_blank" rel="noopener noreferrer nofollow ugc">
                                    {profile.link.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                                </a>
                            </p>
                            }
                            <div className="hero-stats">
                                {counted &&
                                <React.Fragment>
                                    <span className="stat">
                                        <b>{profile.followers}</b>
                                        <Link to={`/${profile.handle}/followers`}>{profile.followers === 1 ? "follower" : "followers"}</Link>
                                    </span>
                                    <span className="stat">
                                        <b>{profile.following}</b>
                                        <Link to={`/${profile.handle}/following`}>following</Link>
                                    </span>
                                </React.Fragment>
                                }
                                {profile.decade &&
                                <span className="stat">Born in the {profile.decade}s</span>
                                }
                                {profile.public &&
                                <a className="stat feed" href={`/${profile.handle}/feed.xml`} title="A feed of this user's public remixes, to follow them from a feed reader">
                                    <FeedIcon style={{width: "18px", height: "18px"}}/> Feed
                                </a>
                                }
                            </div>
                        </div>
                    </div>
                    <div className="profile-tabs noselect">
                        <NavLink exact to={`/${profile.handle}`}><span>Tracks, live sets and remixes</span></NavLink>
                        <NavLink exact to={`/${profile.handle}/favourites`}><span>Favourites</span></NavLink>
                    </div>
                    {/* Kept while the other tab is shown: the header's counts come from these lists. */}
                    <div hidden={favourites}>
                        {/* On their own profile the user sees everything of theirs, with what only they can see marked
                            Private; anyone else sees what is public. */}
                        {/* Their own tracks, which were made from nothing. Not there at all for someone who has none,
                            as live sets are not. */}
                        <RemixList title="Tracks" address={profile.mine ? "/api/me/tracks" : `/api/users/${encodeURIComponent(profile.handle)}/tracks`}
                                   ownOrder onReorder={profile.mine ? (rows) => this.orderTracks(rows) : undefined}
                                   onRows={(rows) => this.setRows("tracks", rows)}/>
                        <MixList title="Live sets" handle={profile.mine ? undefined : profile.handle} authToken={this.props.authToken}
                                 orderAddress={profile.mine ? "/api/me/mixes/order" : undefined}/>
                        <RemixList title="Remixes" address={profile.mine ? "/api/me/remixes" : `/api/users/${encodeURIComponent(profile.handle)}/remixes`}
                                   ownOrder onReorder={profile.mine ? (rows) => this.orderTracks(rows, "remixes") : undefined}
                                   empty="No remixes yet."
                                   onRows={(rows) => this.setRows("remixes", rows)}/>
                    </div>
                    {favourites && liked &&
                    <React.Fragment>
                        {nothingStarred && <p className="note">{profile.mine ? "Nothing here yet." : "Nothing starred yet."}</p>}
                        {liked.tracks.length > 0 &&
                        <RemixList title="Favourite tracks and remixes" items={liked.tracks} showBy noCount
                                   onReorder={profile.mine ? (rows) => this.orderLiked(rows) : undefined} onRows={(rows) => this.setRows("liked", rows)}/>
                        }
                        <MixList title="Favourite live sets" items={liked.mixes} authToken={this.props.authToken}
                                 orderAddress={profile.mine ? "/api/me/starred/mixes/order" : undefined}
                                 onReorder={(rows) => this.setState((state) => ({liked: {...state.liked, mixes: rows}}))}/>
                        <RoomList items={liked.rooms} authToken={this.props.authToken}
                                  orderAddress={profile.mine ? "/api/me/starred/rooms/order" : undefined}
                                  onReorder={(rows) => this.setState((state) => ({liked: {...state.liked, rooms: rows}}))}/>
                    </React.Fragment>
                    }
                    {/* What the page is and how to change it, for its own user: under everything else. */}
                    {profile.mine && profile.avatarPending &&
                    <p className="note page-help">Only you see the image you chose as your picture until a moderator has looked at it. Others see your initial.</p>
                    }
                    {profile.mine && profile.avatarRefused &&
                    <p className="note page-help">The image you chose as your picture was not accepted. Press your picture to choose another.</p>
                    }
                    {profile.mine && favourites && liked &&
                    <p className="note page-help">
                        {nothingStarred
                            ? "The star on a track, a remix, a live set or a room puts it here."
                            : <React.Fragment>What you have starred.<br/>Others see it too, apart from what is private.</React.Fragment>}
                    </p>
                    }
                    {profile.mine && !favourites &&
                    <p className="note page-help">
                        {!profile.public
                            ? "Only you can see this page: your profile is not public."
                            : !profile.followsPublic
                                ? "Only you can see who follows you and who you follow, and how many."
                                : <React.Fragment>Others see this page without what is marked Private.<br/>Press your picture to choose another; change the rest with the pencil at the top right.</React.Fragment>}
                    </p>
                    }
                    {profile.mine &&
                    <CoverDialog open={this.state.pictureOpen} person={profile.handle} picture={profile.avatar}
                                 onSave={(cover) => this.savePicture(cover)}
                                 onClose={() => this.setState({pictureOpen: false})}/>
                    }
                </div>
            </ContentContainer>
        );
    }

    componentDidMount() {
        this.getProfile();
        // The user's own favourites follow the stars, wherever they are pressed.
        const again = () => { if (!this.gone && this.state.profile && this.state.profile.mine) this.getLiked(); };
        this.offStarred = starred.on(again);
        this.offCrate = crate.on(() => setTimeout(again, 400)); // Once the crate has been kept.
    }

    componentDidUpdate(prevProps) {
        if (this.props.handle !== prevProps.handle || this.props.authToken !== prevProps.authToken) {
            this.getProfile();
        }
        if (this.props.tab !== prevProps.tab) this.tellPlayer();
    }

    componentWillUnmount() {
        this.gone = true;
        this.offStarred();
        this.offCrate();
        this.props.onSetPageTracks([]);
    }

    orderTracks(rows, which = "tracks") {
        // The user's own tracks, or their remixes, as they have put them.
        axios.put(`/api/me/${which}/order`, {keys: rows.map((track) => track.remix.key)}, {headers: this.headers()}).catch(() => {});
    }

    orderLiked(rows) {
        // Their favourite tracks and remixes are their crate, which is in the order they put it in.
        this.setState((state) => ({liked: {...state.liked, tracks: rows}}));
        crate.reorder(rows);
    }

    getLiked() {
        const {handle} = this.props;
        axios.get(`/api/users/${encodeURIComponent(handle)}/starred`, {headers: this.headers()}).then((response) => {
            if (!this.gone && this.props.handle === handle) this.setState({liked: response.data});
        }).catch(() => {
            if (!this.gone && this.props.handle === handle) this.setState({liked: {tracks: [], mixes: [], rooms: []}});
        });
    }

    headers() {
        return this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
    }

    getProfile() {
        const {handle} = this.props;
        document.title = `${handle} | ${window.SITE.name}`;
        if (this.shown !== handle) {
            this.shown = handle;
            this.setState({liked: null});
        }
        this.getLiked();

        axios.get(`/api/users/${encodeURIComponent(handle)}`, {headers: this.headers()}).then((response) => {
            if (this.gone || this.props.handle !== handle) return;
            this.setState({profile: response.data});

            // By the name they are shown by, where they have one.
            if (hasOwnName(response.data)) document.title = `${response.data.name} | ${window.SITE.name}`;
        }).catch(() => {
            if (!this.gone && this.props.handle === handle) this.setState({profile: {missing: true}});
        });
    }

    async savePicture(cover) {
        // The picture is the user's everywhere, so what the page knows of the user is fetched again too.
        const response = await axios.put('/api/me/avatar', {cover}, {headers: this.headers()});
        if (!this.gone) {
            this.setState({profile: {...this.state.profile, avatar: response.data.avatar,
                avatarPending: response.data.avatarPending, avatarRefused: false}});
        }
        this.props.onGetUserInfo(this.props.authToken);
    }

    async follow(on) {
        // Following needs a login.
        if (!this.props.authToken) {
            this.props.onOpenLogin();
            return;
        }

        const address = `/api/me/follows/${encodeURIComponent(this.props.handle)}`;
        try {
            if (on) await axios.put(address, {}, {headers: this.headers()});
            else await axios.delete(address, {headers: this.headers()});
        } catch (error) {
            console.error('Unable to change who is followed:', error);
        }
        if (!this.gone) this.getProfile();
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onOpenLogin: () => dispatch(openLogin()),
    onGetUserInfo: (authToken) => dispatch(getUserInfo(authToken)),
    onSetPageTracks: (tracks) => dispatch(setPageTracks(tracks)),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(Profile);
