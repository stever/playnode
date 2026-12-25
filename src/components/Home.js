import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {getTrackList, setPageTracks} from "../redux/actions/track";
import ContentContainer from "./ContentContainer";
import RoomList from "./RoomList";
import RemixList from "./RemixList";

// The front page: the site's tracks, each opening to the remixes made from it; and for a logged-in user,
// their own remixes and live sets, and what is new from the people they follow.
class Home extends React.Component {

    static propTypes = {
        trackList: PropTypes.array, // Redux track state - may be null
        onGetTrackList: PropTypes.func.isRequired, // Redux track action
        onSetPageTracks: PropTypes.func.isRequired, // Redux track action
        authToken: PropTypes.string, // Redux identity state - may be null
    };

    render() {
        const tracks = this.props.trackList;

        if (!tracks) {
            return <div/>;
        }

        return (
            <ContentContainer wide>
                {/* On the header: what the site says about itself. */}
                {window.SITE.intro &&
                <div className="site-header-title">
                    <div className="tagline">{window.SITE.intro}</div>
                </div>
                }
                {/* Columns, side by side where there is room: the site's tracks, and what is the listener's. */}
                <div className="page front">
                    <div className="front-column">
                        {tracks.length === 0 &&
                        <p className="empty">No tracks yet.</p>
                        }
                        {tracks.length > 0 &&
                        <RemixList title="Site tracks" items={tracks}/>
                        }
                        <RoomList authToken={this.props.authToken}/>
                    </div>
                    {/* What is new from those the logged-in user follows; not shown with nothing in it. What is
                        the user's own is on their profile. */}
                    {this.props.authToken &&
                    <div className="front-column">
                        <RemixList title="New from people you follow" address="/api/me/feed" noCount/>
                    </div>
                    }
                </div>
            </ContentContainer>
        )
    }

    componentDidMount() {
        document.title = window.SITE.name;

        // Asked for each time: how many remixes each track has may have changed.
        this.props.onGetTrackList();
        this.updatePageTracks();
    }

    componentWillUnmount() {
        this.props.onSetPageTracks([]);
    }

    componentDidUpdate(prevProps) {
        if (this.props.trackList !== prevProps.trackList) {
            this.updatePageTracks();
        }
    }

    updatePageTracks() {
        // What the player's play button starts when nothing has been chosen.
        this.props.onSetPageTracks((this.props.trackList || []).map((track) => ({
            trackSlug: track.slug,
            title: track.title,
            piece: track.piece,
            settings: track.settings,
            time: track.time
        })));
    }
}

const mapReduxStateToProps = (state) => ({
    trackList: state.track.trackList,
    authToken: state.identity.authToken
});

const mapReduxDispatchToProps = (dispatch) => ({
    onGetTrackList: () => dispatch(getTrackList()),
    onSetPageTracks: (tracks) => dispatch(setPageTracks(tracks)),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(Home);
