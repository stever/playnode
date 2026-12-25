import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link} from "react-router-dom";
import axios from "axios";
import Button from "@material-ui/core/Button";
import ContentContainer from "./ContentContainer";
import NotFound from "./NotFound";
import {watch} from "../unsaved";
import {HTML_CLIPS} from "./AdminHtml";

// For the site's admin: what the site calls itself and says about itself. Its themes, and the HTML that it
// adds to every page, are changed on pages of their own. Anyone else is shown what any address with nothing
// at it shows.
class Admin extends React.Component {

    static propTypes = {
        authToken: PropTypes.string, // Redux identity state - may be null
    };

    state = {
        site: null, // As the server has it: {name, intro, headHtml, bodyHtml, theme, themeName, playerName}.
        form: null, // As it is being changed.
        missing: false,
        saving: false,
        saved: false,
        failed: null,
    };

    render() {
        if (this.state.missing) return <NotFound/>;
        const {site, form} = this.state;
        if (!site) return <div/>;

        const changed = ["name", "intro"].filter((key) => form[key] !== site[key]);
        const set = (key) => (e) => this.setState({form: {...form, [key]: e.target.value}, saved: false, failed: null});

        return (
            <ContentContainer>
                <div className="page account admin">
                    <h1>Site admin</h1>
                    <div className="account-columns">
                        <div className="account-column">
                            <div className="cards">
                                <div className="card track-info">
                                    <h2>Name</h2>
                                    <div className="remix-title">
                                        <input type="text" maxLength={60} value={form.name} placeholder={site.playerName}
                                               aria-label="The site's name" onChange={set("name")}/>
                                    </div>
                                    <p className="note">What the site is called: on the tab of every page, and where the theme shows no logo.</p>
                                    <h2>Line</h2>
                                    <div className="remix-title">
                                        <input type="text" maxLength={300} value={form.intro} aria-label="The site's line about itself"
                                               onChange={set("intro")}/>
                                    </div>
                                    <p className="note">A line about the site, on the header of the front page. It may be left empty.</p>
                                </div>
                                <div className="card track-info">
                                    <h2>Theme</h2>
                                    <Link className="admin-clip" to="/admin/themes">
                                        <b>{site.themeName || `${site.playerName}'s default theme`}</b>
                                        <span className="admin-choice-words">In use</span>
                                    </Link>
                                    <p className="note">How the site looks. Themes are made, changed and chosen on a page of their own.</p>
                                </div>
                            </div>
                        </div>
                        <div className="account-column">
                            <div className="cards">
                                <div className="card track-info">
                                    <h2>HTML for every page</h2>
                                    {/* Each is changed on a page of its own, in a code editor. */}
                                    {Object.entries(HTML_CLIPS).map(([which, clip]) => {
                                        const lines = site[clip.key].trim() ? site[clip.key].trim().split("\n").length : 0;
                                        return (
                                            <Link key={which} className="admin-clip" to={`/admin/${which}`}>
                                                <b>{clip.title}</b>
                                                <span className="admin-choice-words">
                                                    {lines === 0 ? "Nothing" : `${lines} ${lines === 1 ? "line" : "lines"}`}
                                                </span>
                                            </Link>
                                        );
                                    })}
                                    <p className="note">For icons and analytics: what a site adds to every page.</p>
                                </div>
                            </div>
                        </div>
                    </div>
                    {this.state.failed && <p className="failed">{this.state.failed}</p>}
                    <div className="account-end">
                        {/* Always there, so that nothing moves when it shows. */}
                        <span className="admin-saved" style={{visibility: this.state.saved ? undefined : "hidden"}}>
                            Saved
                        </span>
                        <Button variant="outlined" color="primary" disabled={changed.length === 0 || this.state.saving}
                                onClick={() => this.setState({form: {...site}, failed: null})}>Put back</Button>
                        <Button variant="contained" color="primary" disabled={changed.length === 0 || this.state.saving || !form.name.trim()}
                                onClick={() => this.save(changed)}>Save</Button>
                    </div>
                </div>
            </ContentContainer>
        );
    }

    componentDidMount() {
        document.title = `Site admin - ${window.SITE.name}`;
        this.fetch();
        this.unwatch = watch(() => !!this.state.site && ["name", "intro"].some((key) => this.state.form[key] !== this.state.site[key]));
    }

    componentDidUpdate(prevProps) {
        if (prevProps.authToken !== this.props.authToken) this.fetch();
    }

    componentWillUnmount() {
        this.gone = true;
        this.unwatch();
    }

    headers() {
        return this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
    }

    async fetch() {
        try {
            const site = (await axios.get("/api/admin/site", {headers: this.headers()})).data;
            if (!this.gone) this.setState({site, form: {...site}, missing: false});
        } catch (error) {
            if (!this.gone) this.setState({missing: true});
        }
    }

    async save(changed) {
        this.setState({saving: true, failed: null});
        try {
            const sent = {};
            changed.forEach((key) => { sent[key] = this.state.form[key]; });
            const site = (await axios.put("/api/admin/site", sent, {headers: this.headers()})).data;
            this.show(site);
            if (!this.gone) this.setState({site, form: {...site}, saving: false, saved: true});
        } catch (error) {
            const what = error.response && error.response.data && error.response.data.error;
            if (!this.gone) this.setState({saving: false, failed: what ? `That could not be saved: the ${what} is not as it should be.` : "That could not be saved."});
        }
    }

    show(site) {
        // What can be shown without loading the page again, so that what is playing carries on.
        window.SITE = {...window.SITE, name: site.name || site.playerName, intro: site.intro};
        document.title = `Site admin - ${window.SITE.name}`;
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
});

export default connect(mapReduxStateToProps)(Admin);
