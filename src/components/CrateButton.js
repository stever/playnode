import React from "react";
import * as PropTypes from "prop-types";
import StarIcon from "@material-ui/icons/Star";
import StarBorderIcon from "@material-ui/icons/StarBorder";
import crate from "../crate";

// The star on a track or remix: it puts it in the listener's crate, which is what the mixer plays from, or
// takes it out. It needs no login; with one, the crate is kept with the account.
export default class CrateButton extends React.Component {

    static propTypes = {
        track: PropTypes.object.isRequired, // A track as a list has it: {slug, title, piece, time, cover, remix}.
        size: PropTypes.number.isRequired,
    };

    render() {
        const starred = crate.has(this.props.track);
        const Icon = starred ? StarIcon : StarBorderIcon;
        const title = starred ? "Take out of your crate" : "Put in your crate, to mix from";

        return (
            <button type="button" className={`favourite-button crate-button ${starred ? "favourite" : ""}`}
                    title={title} aria-label={title} aria-pressed={starred}
                    onClick={(e) => { e.stopPropagation(); crate.toggle(this.props.track); }}>
                <Icon style={{width: this.props.size, height: this.props.size, display: "block"}}/>
            </button>
        );
    }

    componentDidMount() {
        this.off = crate.on(() => this.forceUpdate());
    }

    componentWillUnmount() {
        this.off();
    }
}
