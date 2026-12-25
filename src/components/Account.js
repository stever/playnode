import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link} from "react-router-dom";
import axios from "axios";
import Button from "@material-ui/core/Button";
import {getUserInfo, logout, openLogin} from "../redux/actions/identity";
import {watch} from "../unsaved";
import ContentContainer from "./ContentContainer";
import TwoStep from "./TwoStep";

// The colours of a theme that say most about it, shown as a row of patches.
const PATCHES = ["page", "panel-solid", "text", "accent", "button"];

// The logged-in user's account, at /account: how they are seen by others, and logging out. It is reached
// from the pencil on their own profile, or from the player's account button until they have a handle.
// Others never see the email address that a user logs in with. They see a handle, which the user chooses,
// and only if the user makes their profile public. A public profile lists the user's public remixes.
class Account extends React.Component {

    static propTypes = {
        userInfo: PropTypes.object, // Redux identity state - may be null
        authToken: PropTypes.string, // Redux identity state - may be null
        onGetUserInfo: PropTypes.func.isRequired, // Redux identity action
        onLogout: PropTypes.func.isRequired, // Redux identity action
        onOpenLogin: PropTypes.func.isRequired, // Redux identity action
    };

    state = {
        handle: null, // The handle as it is being typed, or null for the one the user has.
        bio: null, // What the profile says about the user, as it is being typed, or null.
        link: null, // The web address on the profile, as it is being typed, or null.
        name: null, // The name they are shown by, as it is being typed, or null.
        fullname: null, // Their own name, which only the site sees, as it is being typed, or null.
        birthYear: null, // The year they were born, as it is being typed, or null.
        failed: null,
        themes: null, // {themes, site}: the themes the site offers, and what the site itself wears.
    };

    render() {
        const {userInfo, authToken} = this.props;

        if (!authToken) {
            return (
                <ContentContainer>
                    <div className="page account">
                        <h1>Your account</h1>
                        <p className="empty">Log in to see and change your account.</p>
                        <Button variant="contained" color="primary" onClick={() => this.props.onOpenLogin()}>Log in</Button>
                    </div>
                </ContentContainer>
            );
        }

        // Not before it is known whether there are themes to choose from: the page has a column more if so.
        if (!userInfo || !("public" in userInfo) || !this.state.themes) return null;
        const themeCard = this.themeCard();

        const handle = this.state.handle != null ? this.state.handle : (userInfo.handle || "");
        const changed = handle !== (userInfo.handle || "");
        const bio = this.state.bio != null ? this.state.bio : (userInfo.bio || "");
        const link = this.state.link != null ? this.state.link : (userInfo.link || "");
        const name = this.state.name != null ? this.state.name : (userInfo.name || "");
        const fullname = this.state.fullname != null ? this.state.fullname : (userInfo.fullname || "");
        const yearNow = userInfo.birthYear != null ? String(userInfo.birthYear) : "";
        const birthYear = this.state.birthYear != null ? this.state.birthYear : yearNow;

        return (
            <ContentContainer wide={!!themeCard}>
                <div className={"page account" + (themeCard ? " account-three" : "")}>
                    <div className="account-top">
                        <h1>Your account</h1>
                        {userInfo.handle &&
                        <Button component={Link} to={`/${userInfo.handle}`} variant="outlined" color="primary">Your profile</Button>
                        }
                    </div>
                    {/* Two columns where there is room: what the profile says, then who can see it. */}
                    <div className="account-columns">
                    <div className="account-column">
                    <div className="cards">
                        <div className="card track-info">
                            <h2>Handle</h2>
                            <div className="remix-title">
                                <input type="text" maxLength={30} value={handle} placeholder="a name others know you by"
                                       aria-label="Handle"
                                       onChange={(e) => this.setState({handle: e.target.value.toLowerCase(), failed: null})}
                                       onKeyDown={(e) => {
                                           if (e.key === "Enter" && changed) this.save({handle: handle || null});
                                       }}/>
                                <Button disabled={!changed} onClick={() => this.save({handle: handle || null})}>Save</Button>
                            </div>
                            <p className="note">
                                Small letters, digits and hyphens, two to thirty of them. Nobody sees the email address you log in with.
                                {userInfo.handle
                                    ? ` Your profile and your remixes are at /${userInfo.handle}: changing it changes their addresses, and links to the old ones stop working.`
                                    : " Your profile and your remixes are kept under it."}
                            </p>
                        </div>
                    </div>
                    {/* What the profile says about the user. */}
                    {userInfo.handle && "bio" in userInfo &&
                    <div className="cards">
                        <div className="card track-info">
                            <h2>Display name</h2>
                            <div className="remix-title">
                                <input type="text" maxLength={50} value={name} placeholder={userInfo.handle}
                                       aria-label="Display name"
                                       onChange={(e) => this.setState({name: e.target.value, failed: null})}
                                       onKeyDown={(e) => {
                                           if (e.key === "Enter" && name !== (userInfo.name || "")) this.save({name});
                                       }}/>
                                <Button disabled={name === (userInfo.name || "")} onClick={() => this.save({name})}>Save</Button>
                            </div>
                            <p className="note">
                                The name you are shown by, on your profile and beside your remixes. Your handle is shown if this is empty.
                            </p>
                            <h2>About you</h2>
                            <div className="remix-title">
                                <input type="text" maxLength={300} value={bio} placeholder="a few words for your profile"
                                       aria-label="About you"
                                       onChange={(e) => this.setState({bio: e.target.value, failed: null})}
                                       onKeyDown={(e) => {
                                           if (e.key === "Enter" && bio !== userInfo.bio) this.save({bio});
                                       }}/>
                                <Button disabled={bio === userInfo.bio} onClick={() => this.save({bio})}>Save</Button>
                            </div>
                            <h2>Link</h2>
                            <div className="remix-title">
                                <input type="text" maxLength={200} value={link} placeholder="https://"
                                       aria-label="Link"
                                       onChange={(e) => this.setState({link: e.target.value.trim(), failed: null})}
                                       onKeyDown={(e) => {
                                           if (e.key === "Enter" && link !== userInfo.link) this.save({link});
                                       }}/>
                                <Button disabled={link === userInfo.link} onClick={() => this.save({link})}>Save</Button>
                            </div>
                            <p className="note">Your picture is changed on your profile, by pressing it.</p>
                        </div>
                    </div>
                    }
                    {this.state.failed && <p className="failed">{this.state.failed}</p>}
                    </div>
                    <div className="account-column">
                    <div className="cards">
                        <div className="card track-info">
                            <h2>Who can see what</h2>
                            <div className="remix-title">
                                <label className="tick">
                                    <input type="checkbox" checked={userInfo.public} disabled={!userInfo.handle}
                                           onChange={(e) => this.save({public: e.target.checked})}/>
                                    Public profile
                                </label>
                            </div>
                            <p className="note">
                                {userInfo.public
                                    ? "Anyone can see your profile, which lists the remixes you have made public, and your public remixes say that they are yours."
                                    : userInfo.handle
                                        ? "Nobody else can see your profile, and nobody can follow you. A remix you make public can be opened by anyone with its link; its address has your handle in it, but the page does not say whose it is."
                                        : "Choose a handle to have a profile."}
                            </p>
                            {userInfo.handle && "bio" in userInfo &&
                            <React.Fragment>
                                <div className="remix-title">
                                    <label className="tick">
                                        <input type="checkbox" checked={userInfo.followsPublic}
                                               onChange={(e) => this.save({followsPublic: e.target.checked})}/>
                                        Show who follows me and who I follow
                                    </label>
                                </div>
                                <p className="note">
                                    {userInfo.followsPublic
                                        ? "Your profile shows who follows you and who you follow, and how many. People whose own profiles are private are counted but not named."
                                        : "Nobody else sees who follows you or who you follow, or how many."}
                                </p>
                            </React.Fragment>
                            }
                        </div>
                    </div>
                    {/* What the site knows about the user and never shows to anyone else. */}
                    {"birthYear" in userInfo &&
                    <div className="cards">
                        <div className="card track-info">
                            <h2>Full name</h2>
                            <div className="remix-title">
                                <input type="text" maxLength={100} value={fullname} aria-label="Full name"
                                       onChange={(e) => this.setState({fullname: e.target.value, failed: null})}
                                       onKeyDown={(e) => {
                                           if (e.key === "Enter" && fullname !== (userInfo.fullname || "")) this.save({fullname});
                                       }}/>
                                <Button disabled={fullname === (userInfo.fullname || "")} onClick={() => this.save({fullname})}>Save</Button>
                            </div>
                            <h2>Year of birth</h2>
                            <div className="remix-title">
                                <input type="text" inputMode="numeric" maxLength={4} value={birthYear} placeholder="for example 1985"
                                       aria-label="Year of birth"
                                       onChange={(e) => this.setState({birthYear: e.target.value.replace(/[^0-9]/g, ""), failed: null})}
                                       onKeyDown={(e) => {
                                           if (e.key === "Enter" && birthYear !== yearNow) this.save({birthYear: birthYear ? Number(birthYear) : null});
                                       }}/>
                                <Button disabled={birthYear === yearNow}
                                        onClick={() => this.save({birthYear: birthYear ? Number(birthYear) : null})}>Save</Button>
                            </div>
                            <p className="note">Nobody else sees these two. Both may be left empty.</p>
                            <div className="remix-title">
                                <label className="tick">
                                    <input type="checkbox" checked={!!userInfo.decadePublic && userInfo.birthYear != null}
                                           disabled={userInfo.birthYear == null}
                                           onChange={(e) => this.save({decadePublic: e.target.checked})}/>
                                    Show the decade I was born in
                                </label>
                            </div>
                            <p className="note">
                                {userInfo.birthYear == null
                                    ? "With a year of birth saved, your profile can say which decade it is in."
                                    : userInfo.decadePublic
                                        ? `Your profile says "Born in the ${Math.floor(userInfo.birthYear / 10) * 10}s". The year itself is not shown.`
                                        : `Your profile would say "Born in the ${Math.floor(userInfo.birthYear / 10) * 10}s", never the year itself.`}
                            </p>
                        </div>
                    </div>
                    }
                    <div className="cards">
                        <TwoStep authToken={authToken}/>
                    </div>
                    </div>
                    {/* How the site looks to them, where the site offers a choice. */}
                    {themeCard && <div className="account-column">{themeCard}</div>}
                    </div>
                    <div className="account-end">
                        {(userInfo.roles || []).includes("moderator") &&
                        <Button component={Link} to="/moderation" variant="outlined" color="primary">Moderation queue</Button>
                        }
                        {(userInfo.roles || []).includes("admin") &&
                        <Button component={Link} to="/admin" variant="outlined" color="primary">Site admin</Button>
                        }
                        <Button variant="outlined" color="primary" onClick={() => this.props.onLogout()}>Log out</Button>
                    </div>
                </div>
            </ContentContainer>
        );
    }

    // The look of the site for this user: the site's own, or one of those it offers. Not shown where the site
    // offers none.
    themeCard() {
        const {themes} = this.state;
        if (!themes || !themes.themes.length) return null;
        // The theme the site wears may be offered too: it is listed once, as the site's. Someone who chose it
        // by name is shown as having the site's, which looks the same.
        const same = (theme) => (themes.site.name ? theme.name === themes.site.name : theme.key === "default")
            && JSON.stringify(theme.colors) === JSON.stringify(themes.site.colors);
        const others = themes.themes.filter((theme) => !same(theme));
        if (!others.length) return null;
        const picked = this.props.userInfo.theme || "";
        const chosen = others.some((theme) => theme.key === picked) ? picked : "";
        const choice = (key, name, words, colors) => (
            <label key={key} className={"theme-choice" + (chosen === key ? " chosen" : "")}>
                <input type="radio" name="own-theme" checked={chosen === key} onChange={() => this.save({theme: key || null})}/>
                <span className="theme-patches" aria-hidden="true">
                    {PATCHES.map((patch) => <span key={patch} style={{backgroundColor: colors[patch]}}/>)}
                </span>
                <span className="theme-choice-name">
                    <b>{name}</b>
                    {words && <span>{words}</span>}
                </span>
            </label>
        );
        return (
            <div className="cards">
                <div className="card track-info">
                    <h2>Theme</h2>
                    {choice("", "The site's theme", themes.site.name || "The plain look", themes.site.colors)}
                    {others.map((theme) => choice(theme.key, theme.name, null, theme.colors))}
                    <p className="note">How the site looks to you while you are logged in. Nobody else sees a difference.</p>
                </div>
            </div>
        );
    }

    componentDidMount() {
        document.title = `Your account | ${window.SITE.name}`;
        this.unwatch = watch(() => this.unsaved());
        axios.get("/api/themes").then((response) => {
            if (!this.gone) this.setState({themes: response.data});
        }).catch(() => {
            if (!this.gone) this.setState({themes: {themes: []}});
        });
    }

    componentWillUnmount() {
        this.gone = true;
        this.unwatch();
    }

    unsaved() {
        // Whether anything typed in the boxes differs from what the account has.
        const {userInfo, authToken} = this.props;
        if (!authToken || !userInfo) return false;
        const has = {
            handle: userInfo.handle || "", bio: userInfo.bio || "", link: userInfo.link || "", name: userInfo.name || "",
            fullname: userInfo.fullname || "", birthYear: userInfo.birthYear != null ? String(userInfo.birthYear) : "",
        };
        return Object.keys(has).some((key) => this.state[key] != null && this.state[key].trim() !== has[key]);
    }

    async save(changes) {
        try {
            await axios.put('/api/me/profile', changes, {headers: {'Authorization': `Bearer ${this.props.authToken}`}});
            this.setState({handle: null, bio: null, link: null, name: null, fullname: null, birthYear: null, failed: null});
            this.props.onGetUserInfo(this.props.authToken);
        } catch (error) {
            const status = error.response && error.response.status;
            const what = error.response && error.response.data && error.response.data.error;
            this.setState({
                failed: what === "link" ? "A link is a web address that starts with http:// or https://."
                    : what === "bio" ? "That is too long: up to 300 letters."
                    : what === "name" ? "A display name is up to 50 letters."
                    : what === "fullname" ? "A full name is up to 100 letters."
                    : what === "birthYear" ? "A year of birth is a year from 1900 to this one."
                    : what === "theme" ? "That theme is no longer offered."
                    : status === 409 ? "That handle is taken."
                    : status === 400 ? "A handle is two to thirty small letters, digits and hyphens, and starts with a letter or a digit."
                        : "That could not be saved."
            });
        }
    }
}

const mapReduxStateToProps = (state) => ({
    userInfo: state.identity.userInfo,
    authToken: state.identity.authToken,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onGetUserInfo: (authToken) => dispatch(getUserInfo(authToken)),
    onLogout: () => dispatch(logout()),
    onOpenLogin: () => dispatch(openLogin()),
});

export default connect(mapReduxStateToProps, mapReduxDispatchToProps)(Account);
