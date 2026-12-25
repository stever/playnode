import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link} from "react-router-dom";
import {push} from "connected-react-router";
import axios from "axios";
import Button from "@material-ui/core/Button";
import ContentContainer from "./ContentContainer";
import NotFound from "./NotFound";
import {wear} from "../siteTheme";

// The colours of a theme that say most about it, shown as a row of patches.
const PATCHES = ["page", "panel-solid", "text", "accent", "button"];

export const sizeOf = (bytes) => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;

// For the site's admin: the site's themes. One of them, or the player's default look, is the one the site
// wears. A theme is made and changed in the theme builder, a page of its own.
class AdminThemes extends React.Component {

    static propTypes = {
        authToken: PropTypes.string, // Redux identity state - may be null
        push: PropTypes.func.isRequired,
    };

    state = {
        list: null, // {themes, inUse, defaults, playerName}
        missing: false,
        busy: false,
        removing: null, // The key of the theme that Remove was pressed on, until it is pressed again.
        failed: null,
    };

    render() {
        if (this.state.missing) return <NotFound/>;
        const {list, busy} = this.state;
        if (!list) return <div/>;

        const row = (key, name, colors, words, own, offered) => {
            const inUse = list.inUse === key;
            return (
                <div key={key} className={"theme-row" + (inUse ? " in-use" : "")}>
                    <span className="theme-patches" aria-hidden="true">
                        {PATCHES.map((patch) => <span key={patch} style={{backgroundColor: colors[patch]}}/>)}
                    </span>
                    <span className="theme-row-name">
                        {own ? <Link to={`/admin/themes/${key}`}>{name}</Link> : <b>{name}</b>}
                        <span className="admin-choice-words">{words}</span>
                    </span>
                    <span className="theme-row-actions">
                        {(own || key === "default") &&
                        <label className="tick theme-offered" title="A logged-in user can choose it on their account page, for themselves">
                            <input type="checkbox" checked={!!offered} disabled={busy} onChange={(e) => this.offer(key, e.target.checked)}/>
                            Offer to users
                        </label>
                        }
                        {/* One or the other, in the same place. */}
                        {inUse
                            ? <span className="theme-in-use">In use</span>
                            : <Button size="small" variant="contained" color="primary" disabled={busy} onClick={() => this.use(key)}>Use</Button>}
                        {own && <Button size="small" variant="outlined" color="primary" component={Link} to={`/admin/themes/${key}`}>Change</Button>}
                        <Button size="small" variant="outlined" color="primary" disabled={busy}
                                onClick={() => this.make(own ? `${name} copy`.slice(0, 60) : "New theme", key)}>Copy</Button>
                        {own && (
                            <Button size="small" variant="outlined" color="primary" disabled={busy || inUse}
                                    title={inUse ? "The theme that is in use cannot be removed" : undefined}
                                    onClick={() => this.remove(key)} onBlur={() => this.setState({removing: null})}>
                                {this.state.removing === key ? "Really?" : "Remove"}
                            </Button>
                        )}
                    </span>
                </div>
            );
        };

        return (
            <ContentContainer>
                <div className="page account admin admin-themes">
                    <div className="account-top">
                        <h1>Themes</h1>
                        <span className="account-end">
                            <Button component={Link} to="/admin" variant="outlined" color="primary">Site admin</Button>
                            <Button variant="contained" color="primary" disabled={busy} onClick={() => this.make("New theme", "default")}>New theme</Button>
                        </span>
                    </div>
                    <p className="note">
                        How the site looks: its colours, fonts, backdrop and logo. The one in use is what every visitor sees.
                        A new theme starts as a copy of another, and is changed in the theme builder.
                        A theme that is offered to users can be chosen by anyone who is logged in, on their account page,
                        to wear in place of the site's.
                    </p>
                    <div className="theme-rows">
                        {list.themes.map((theme) => row(theme.key, theme.name, theme.colors,
                            theme.files ? `${theme.files} ${theme.files === 1 ? "file" : "files"}, ${sizeOf(theme.bytes)}` : "No files", true, theme.offered))}
                        {row("default", `${list.playerName}'s default theme`, list.defaults.colors, `The plain look that ${list.playerName} comes with`, false, list.defaultOffered)}
                    </div>
                    {this.state.failed && <p className="failed">{this.state.failed}</p>}
                </div>
            </ContentContainer>
        );
    }

    componentDidMount() {
        document.title = `Themes - ${window.SITE.name}`;
        this.fetch();
    }

    componentDidUpdate(prevProps) {
        if (prevProps.authToken !== this.props.authToken) this.fetch();
    }

    componentWillUnmount() {
        this.gone = true;
    }

    headers() {
        return this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
    }

    async fetch() {
        try {
            const list = (await axios.get("/api/admin/themes", {headers: this.headers()})).data;
            if (!this.gone) this.setState({list, missing: false});
        } catch (error) {
            if (!this.gone) this.setState({missing: true});
        }
    }

    async act(what, action) {
        this.setState({busy: true, failed: null, removing: null});
        try {
            await action();
            await this.fetch();
        } catch (error) {
            if (!this.gone) this.setState({failed: `${what} did not work.`});
        }
        if (!this.gone) this.setState({busy: false});
    }

    use(key) {
        this.act("Changing the theme", async () => {
            const site = (await axios.put("/api/admin/site", {theme: key}, {headers: this.headers()})).data;
            window.SITE = {...window.SITE, theme: site.theme};
            wear(site.themeCss);
        });
    }

    offer(key, offered) {
        // The default look is no row of themes: whether it is offered is the site's own setting.
        this.act("Changing who may choose the theme", () => key === "default"
            ? axios.put("/api/admin/site", {offerDefault: offered}, {headers: this.headers()})
            : axios.put(`/api/admin/themes/${key}`, {offered}, {headers: this.headers()}));
    }

    // A new theme, as another is: it is opened in the builder.
    make(name, from) {
        this.act("Making a theme", async () => {
            const made = (await axios.post("/api/admin/themes", {name, from}, {headers: this.headers()})).data;
            if (!this.gone) this.props.push(`/admin/themes/${made.key}`);
        });
    }

    remove(key) {
        // Pressed once it asks; pressed again it does.
        if (this.state.removing !== key) {
            this.setState({removing: key});
            return;
        }
        this.act("Removing the theme", () => axios.delete(`/api/admin/themes/${key}`, {headers: this.headers()}));
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
});

export default connect(mapReduxStateToProps, {push})(AdminThemes);
