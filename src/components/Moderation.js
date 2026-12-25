import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link} from "react-router-dom";
import axios from "axios";
import Button from "@material-ui/core/Button";
import ContentContainer from "./ContentContainer";
import LoadMore, {PAGE_SIZE} from "./LoadMore";
import NotFound from "./NotFound";

// The images that users have sent as their own pictures or as the pictures of their remixes, which nobody
// else sees until a moderator has accepted them: the longest wait first, each to be accepted or refused.
// What each kind of thing with a picture is called.
const WHAT = {remix: "remix", mix: "live set", room: "room"};

// For users with the moderator role.
class Moderation extends React.Component {

    static propTypes = {
        authToken: PropTypes.string, // Redux identity state - may be null
    };

    state = {
        list: null, // Null until it has been fetched; {missing: true} if it may not be seen.
        failed: null,
    };

    render() {
        const {list} = this.state;
        if (!list) return <div/>;

        // Anyone else is shown what any address with nothing at it shows: the page does not say that it is here.
        if (list.missing) return <NotFound/>;

        return (
            <ContentContainer>
                <div className="page moderation">
                    <div className="hero small">
                        <div className="hero-what">
                            <h1>Images to look at</h1>
                            <div className="hero-stats">
                                <span className="stat"><b>{list.total}</b> waiting</span>
                            </div>
                        </div>
                    </div>
                    <React.Fragment>
                        <p className="note">
                            An image that a user has sent, as their own picture or that of a remix, a live set or a room, is seen only by them until it is accepted here.
                            A refused image is taken away, and its user is told that it was not accepted.
                        </p>
                        {this.state.failed && <p className="note failed">{this.state.failed}</p>}
                        {list.items.length > 0 &&
                        <div className="people images">
                            {list.items.map((item) =>
                                <div key={`${item.what} ${item.id} ${item.url}`} className="person image">
                                    {/* As it was sent, and as it is shown. */}
                                    <img className="image-square" alt="" width={160} height={160} src={item.url}/>
                                    <span className="person-what">
                                        {/* Beside what it is: the image as it is shown, a person's in a circle and a
                                            remix's in a square, small as in a list. */}
                                        <span className="image-top">
                                            <img className={item.what === "user" ? "image-round" : "image-small"} alt=""
                                                 width={item.what === "user" ? 52 : 44} height={item.what === "user" ? 52 : 44} src={item.url}/>
                                            <span className="image-text">
                                                <span className="image-what">
                                                    {item.what === "user" ? "The user profile picture of" : `The picture of the ${item.public ? "" : "private "}${WHAT[item.what] || item.what}`}
                                                </span>
                                                {item.path && item.name
                                                    ? <Link className="person-name" to={item.path}>{item.name}</Link>
                                                    : <span className="person-name">{item.name || "a user with no handle"}</span>
                                                }
                                                {item.what !== "user" &&
                                                <span className="person-bio">by {item.by ? <Link to={`/${item.by}`}>{item.by}</Link> : "a user with no handle"}</span>
                                                }
                                                <span className="person-bio">{new Date(item.sent * 1000).toLocaleString()}</span>
                                            </span>
                                        </span>
                                        <span className="image-buttons">
                                            <Button variant="contained" color="primary" onClick={() => this.decide(item, true)}>Accept</Button>
                                            <Button variant="outlined" color="primary" onClick={() => this.decide(item, false)}>Refuse</Button>
                                        </span>
                                    </span>
                                </div>
                            )}
                        </div>
                        }
                        {list.total === 0 &&
                        <p className="empty">Nothing is waiting.</p>
                        }
                        <LoadMore more={list.items.length < list.total} onMore={() => this.getList(list.items.length)}/>
                    </React.Fragment>
                </div>
            </ContentContainer>
        );
    }

    componentDidMount() {
        this.getList(0);
    }

    componentDidUpdate(prevProps) {
        if (this.props.authToken !== prevProps.authToken) this.getList(0);
    }

    componentWillUnmount() {
        this.gone = true;
    }

    headers() {
        return this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
    }

    getList(offset) {
        if (this.loading === offset) return;
        this.loading = offset;

        axios.get('/api/moderation/images', {headers: this.headers(), params: {offset, limit: PAGE_SIZE}}).then((response) => {
            this.loading = null;
            if (this.gone) return;
            document.title = `Moderation | ${window.SITE.name}`;
            const before = offset > 0 && this.state.list && this.state.list.items ? this.state.list.items : [];
            const have = new Set(before.map((item) => `${item.what} ${item.id}`));
            const items = [...before, ...response.data.items.filter((item) => !have.has(`${item.what} ${item.id}`))];
            // Nothing more is asked for once a part comes back empty.
            this.setState({list: {items, total: response.data.items.length === 0 ? items.length : response.data.total}});
        }).catch(() => {
            this.loading = null;
            if (!this.gone) this.setState({list: {missing: true}});
        });
    }

    async decide(item, accept) {
        let failed = null;
        try {
            await axios.put('/api/moderation/images', {what: item.what, id: item.id, url: item.url, accept}, {headers: this.headers()});
        } catch (error) {
            // The user has sent another image since, or taken theirs away: it is no longer this one to decide.
            failed = error.response && error.response.status === 409
                ? "That image had already been changed or decided. The list has been fetched again."
                : "That could not be saved.";
            if (!(error.response && error.response.status === 409)) {
                if (!this.gone) this.setState({failed});
                return;
            }
        }
        if (this.gone) return;

        if (failed) {
            this.setState({failed});
            this.getList(0);
            return;
        }

        // Out of the list at once: what was under it moves up.
        const list = this.state.list;
        this.setState({failed: null, list: {items: list.items.filter((other) => other !== item), total: Math.max(0, list.total - 1)}});
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
});

export default connect(
    mapReduxStateToProps
)(Moderation);
