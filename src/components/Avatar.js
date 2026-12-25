import React from "react";
import * as PropTypes from "prop-types";
import {random, seedOf} from "../covers";
import Cover from "./Cover";

// A person's picture, in a circle. One who has chosen none has the first letter of their handle on two
// colours that come from the handle, so that the same handle always has the same one. A person may choose
// other colours for the letter, a pattern or a still from the visuals as a track has, or an image of their
// own (see modules/covers.py). (A track's picture is Cover.js.)
export default class Avatar extends React.Component {

    static propTypes = {
        name: PropTypes.string.isRequired, // Their handle: the letter, and what the colours are made from.
        size: PropTypes.number.isRequired, // The length of a side, in pixels.
        picture: PropTypes.object, // The picture they have chosen, as the server sends it - may be null
    };

    render() {
        const {name, size, picture} = this.props;

        if (picture && (picture.kind === "still" || picture.kind === "art" || picture.kind === "image")) {
            return <Cover cover={picture} name={name} size={size} round/>;
        }

        const next = random(picture && picture.kind === "letter" ? picture.seed : seedOf(name));
        const hue = Math.floor(next() * 360);
        const other = (hue + 40 + Math.floor(next() * 80)) % 360;
        const angle = Math.floor(next() * 360);

        return (
            <div className="avatar noselect" aria-hidden="true" style={{
                width: `${size}px`,
                height: `${size}px`,
                fontSize: `${Math.round(size * 0.42)}px`,
                borderRadius: "50%",
                background: `linear-gradient(${angle}deg, hsl(${hue}, 55%, 22%), hsl(${other}, 60%, 42%))`,
            }}>
                {(name.replace(/[^a-z0-9]/gi, "")[0] || "?").toUpperCase()}
            </div>
        );
    }
}
