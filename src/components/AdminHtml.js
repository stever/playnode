import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link} from "react-router-dom";
import axios from "axios";
import Button from "@material-ui/core/Button";
import ContentContainer from "./ContentContainer";
import NotFound from "./NotFound";
import {watch} from "../unsaved";
import HtmlEditor from "./HtmlEditor";

// The two pieces of HTML that a site adds to every page, each on a page of its own.
export const HTML_CLIPS = {
    head: {
        key: "headHtml",
        title: "HTML in the head",
        words: "Put in the head of every page, after the player's own stylesheets: for icons, a web manifest, fonts or styles.",
    },
    body: {
        key: "bodyHtml",
        title: "HTML at the end of the body",
        words: "Put at the end of every page, after the player's own script: for analytics.",
    },
};

// For the site's admin: one of those pieces, in a code editor.
class AdminHtml extends React.Component {

    static propTypes = {
        which: PropTypes.oneOf(["head", "body"]).isRequired,
        authToken: PropTypes.string, // Redux identity state - may be null
    };

    state = {
        saved: null, // As the server has it.
        text: null, // As it is being changed.
        missing: false,
        saving: false,
        justSaved: false,
        failed: null,
    };

    render() {
        if (this.state.missing) return <NotFound/>;
        const {saved, text} = this.state;
        if (saved == null) return <div/>;
        const clip = HTML_CLIPS[this.props.which];
        const changed = text !== saved;

        return (
            <ContentContainer wide>
                <div className="page account admin admin-html-page">
                    <div className="account-top">
                        <h1>{clip.title}</h1>
                        <Button component={Link} to="/admin" variant="outlined" color="primary">Site admin</Button>
                    </div>
                    <p className="note">
                        {clip.words} It is put on the page as it is, so a script here runs for every visitor. It shows when a page is next loaded.
                    </p>
                    {/* Made again for the other piece, so that undo does not go back into this one. */}
                    <HtmlEditor key={this.props.which} value={text} ariaLabel={clip.title}
                                onChange={(value) => this.setState({text: value, justSaved: false, failed: null})}/>
                    {this.state.failed && <p className="failed">{this.state.failed}</p>}
                    <div className="account-end">
                        {/* Always there, so that nothing moves when it shows. */}
                        <span className="admin-saved" style={{visibility: this.state.justSaved ? undefined : "hidden"}}>
                            Saved
                        </span>
                        <Button variant="outlined" color="primary" disabled={!changed || this.state.saving}
                                onClick={() => this.setState({text: saved, failed: null})}>Put back</Button>
                        <Button variant="contained" color="primary" disabled={!changed || this.state.saving}
                                onClick={() => this.save()}>Save</Button>
                    </div>
                </div>
            </ContentContainer>
        );
    }

    componentDidMount() {
        this.fetch();
        this.unwatch = watch(() => this.state.saved != null && this.state.text !== this.state.saved);
    }

    componentDidUpdate(prevProps) {
        if (prevProps.authToken !== this.props.authToken || prevProps.which !== this.props.which) this.fetch();
    }

    componentWillUnmount() {
        this.gone = true;
        this.unwatch();
    }

    headers() {
        return this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
    }

    async fetch() {
        const clip = HTML_CLIPS[this.props.which];
        document.title = `${clip.title} - ${window.SITE.name}`;
        this.setState({saved: null, text: null});
        try {
            const site = (await axios.get("/api/admin/site", {headers: this.headers()})).data;
            if (!this.gone) this.setState({saved: site[clip.key], text: site[clip.key], missing: false, justSaved: false});
        } catch (error) {
            if (!this.gone) this.setState({missing: true});
        }
    }

    async save() {
        const clip = HTML_CLIPS[this.props.which];
        this.setState({saving: true, failed: null});
        try {
            const site = (await axios.put("/api/admin/site", {[clip.key]: this.state.text}, {headers: this.headers()})).data;
            if (!this.gone) this.setState({saved: site[clip.key], text: site[clip.key], saving: false, justSaved: true});
        } catch (error) {
            const tooLong = error.response && error.response.status === 400;
            if (!this.gone) this.setState({saving: false, failed: tooLong ? "That could not be saved: it is too long." : "That could not be saved."});
        }
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
});

export default connect(mapReduxStateToProps)(AdminHtml);
