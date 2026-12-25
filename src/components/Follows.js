import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link} from "react-router-dom";
import axios from "axios";
import ContentContainer from "./ContentContainer";
import LoadMore, {PAGE_SIZE} from "./LoadMore";
import Avatar from "./Avatar";
import {hasOwnName, personName} from "../functions";

// Who follows a user, or who the user follows: a page of its own under the user's profile. It is seen by
// anyone if the profile is public and shows it, and always by the user themselves. Only people whose own
// profiles are public are named; the rest are counted.
class Follows extends React.Component {

    static propTypes = {
        handle: PropTypes.string.isRequired, // React component attribute
        which: PropTypes.oneOf(["followers", "following"]).isRequired, // React component attribute
        authToken: PropTypes.string, // Redux identity state - may be null
    };

    state = {
        list: null, // Null until it has been fetched; {missing: true} if it may not be seen.
    };

    render() {
        const {handle, which} = this.props;
        const {list} = this.state;
        if (!list) return <div/>;

        return (
            <ContentContainer>
                <div className="page follows">
                    <div className="hero small">
                        <Link className="hero-picture" to={`/${handle}`}><Avatar name={handle} picture={list.avatar} size={72}/></Link>
                        <div className="hero-what">
                            <h1>
                                {which === "followers" ? "Followers of " : ""}
                                <Link to={`/${handle}`}>{personName({handle, name: list.name})}</Link>
                                {which === "following" ? " follows" : ""}
                            </h1>
                            {!list.missing &&
                            <div className="hero-stats">
                                <span className="stat"><b>{list.total + list.others}</b> {list.total + list.others === 1 ? "person" : "people"}</span>
                            </div>
                            }
                        </div>
                    </div>
                    {list.missing &&
                    <p className="empty">This list is private, or it is not there.</p>
                    }
                    {!list.missing &&
                    <React.Fragment>
                        {list.items.length > 0 &&
                        <div className="people">
                            {list.items.map((user) =>
                                <Link key={user.handle} className="person" to={`/${user.handle}`}>
                                    <Avatar name={user.handle} picture={user.avatar} size={52}/>
                                    <span className="person-what">
                                        <span className="person-name">
                                            {personName(user)}
                                            {hasOwnName(user) && <span className="person-handle">@{user.handle}</span>}
                                        </span>
                                        {user.bio && <span className="person-bio">{user.bio}</span>}
                                    </span>
                                </Link>
                            )}
                        </div>
                        }
                        {list.total === 0 && list.others === 0 &&
                        <p className="empty">Nobody yet.</p>
                        }
                        <LoadMore more={list.items.length < list.total} onMore={() => this.getList(list.items.length)}/>
                        {list.others > 0 && list.items.length >= list.total &&
                        <p className="note">
                            {list.total > 0 ? "And " : ""}
                            {list.others} {list.others === 1 ? "person" : "people"} whose
                            {list.others === 1 ? " profile is" : " profiles are"} private.
                        </p>
                        }
                    </React.Fragment>
                    }
                </div>
            </ContentContainer>
        );
    }

    componentDidMount() {
        this.getList(0);
    }

    componentDidUpdate(prevProps) {
        if (this.props.handle !== prevProps.handle || this.props.which !== prevProps.which
            || this.props.authToken !== prevProps.authToken) {
            this.getList(0);
        }
    }

    componentWillUnmount() {
        this.gone = true;
    }

    getList(offset) {
        const {handle, which, authToken} = this.props;
        document.title = `${handle} | ${window.SITE.name}`;
        const headers = authToken ? {'Authorization': `Bearer ${authToken}`} : {};
        const current = () => !this.gone && this.props.handle === handle && this.props.which === which;

        // More of the list comes as the page is scrolled: each part is added to what is there.
        if (offset === 0) this.setState({list: null});
        if (this.loading === `${handle} ${which} ${offset}`) return;
        this.loading = `${handle} ${which} ${offset}`;

        axios.get(`/api/users/${encodeURIComponent(handle)}/${which}`, {headers, params: {offset, limit: PAGE_SIZE}}).then((response) => {
            this.loading = null;
            if (!current()) return;
            // By the name they are shown by, where they have one.
            if (response.data.name && response.data.name !== handle) document.title = `${response.data.name} | ${window.SITE.name}`;
            const before = offset > 0 && this.state.list ? this.state.list.items : [];
            const have = new Set(before.map((user) => user.handle));
            const items = [...before, ...response.data.items.filter((user) => !have.has(user.handle))];
            // Nothing more is asked for once a part comes back empty.
            this.setState({list: {...response.data, items, total: response.data.items.length === 0 ? items.length : response.data.total}});
        }).catch(() => {
            this.loading = null;
            if (current()) this.setState({list: offset > 0 && this.state.list ? {...this.state.list, total: this.state.list.items.length} : {missing: true}});
        });
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
});

export default connect(
    mapReduxStateToProps
)(Follows);
