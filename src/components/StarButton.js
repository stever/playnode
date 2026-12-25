import React from "react";
import * as PropTypes from "prop-types";
import StarIcon from "@material-ui/icons/Star";
import StarBorderIcon from "@material-ui/icons/StarBorder";
import starred from "../starred";

// The star on a live set or a room: it makes it one of the user's favourites, or no longer one. It asks
// someone who is not logged in to log in.
export default class StarButton extends React.Component {

    static propTypes = {
        kind: PropTypes.oneOf(["mixes", "rooms"]).isRequired,
        id: PropTypes.string.isRequired, // The key of the live set or room.
        size: PropTypes.number.isRequired,
    };

    render() {
        const on = starred.has(this.props.kind, this.props.id);
        const Icon = on ? StarIcon : StarBorderIcon;
        const title = on ? "Take out of your favourites" : "Add to your favourites";

        return (
            <button type="button" className={`favourite-button needs-login ${on ? "favourite" : ""}`}
                    title={title} aria-label={title} aria-pressed={on}
                    onClick={(e) => { e.stopPropagation(); starred.toggle(this.props.kind, this.props.id); }}>
                <Icon style={{width: this.props.size, height: this.props.size, display: "block"}}/>
            </button>
        );
    }

    componentDidMount() {
        this.off = starred.on(() => this.forceUpdate());
    }

    componentWillUnmount() {
        this.off();
    }
}
