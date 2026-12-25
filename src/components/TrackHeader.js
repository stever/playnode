import React from "react";
import * as PropTypes from "prop-types";
import {Link} from "react-router-dom";
import {personName} from "../functions";

// What a track's pages put on the site's header: its title and, for a remix, what it was made from and by
// whom. The page about a track and the page where it is played show the same.
export default class TrackHeader extends React.Component {

    static propTypes = {
        trackDetails: PropTypes.object.isRequired,
    };

    render() {
        const {trackDetails} = this.props;
        const remix = trackDetails.remix;

        return (
            <div className="site-header-title">
                <h1>{trackDetails.title}</h1>
                {/* A remix always says what it was made from. A user's own track says only whose it is. */}
                {remix && (remix.source || remix.by) &&
                <div className="credit">
                    {remix.source && <React.Fragment>remix of <Link to={remix.source.path}>{remix.source.title}</Link> </React.Fragment>}
                    {remix.by && <span>by <Link to={remix.by.path} title={`@${remix.by.handle}`}>{personName(remix.by)}</Link></span>}
                </div>
                }
            </div>
        );
    }
}
