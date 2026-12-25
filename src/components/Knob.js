import React from "react";
import * as PropTypes from "prop-types";
import classNames from "classnames";

const START = -135; // Degrees from straight up, at the lowest value.
const SWEEP = 270;
const DRAG_PIXELS = 160; // How far to drag to go from one end to the other.
const CLICK_PIXELS = 3; // The mouse may move less than this during a click without turning the dial.

function point(angle, radius) {
    const radians = (angle - 90) * Math.PI / 180;
    return [50 + radius * Math.cos(radians), 50 + radius * Math.sin(radians)];
}

function arc(from, to, radius) {
    if (to < from) [from, to] = [to, from];
    const [x1, y1] = point(from, radius);
    const [x2, y2] = point(to, radius);
    return `M ${x1} ${y1} A ${radius} ${radius} 0 ${to - from > 180 ? 1 : 0} 1 ${x2} ${y2}`;
}

// A dial. Drag it up or to the right to turn it up (hold shift for fine steps), or use the arrow keys.
// A double click, or the delete key, puts it back.
// With no value it is "untouched": drawn dim at its resting place, until it is first turned.
class Knob extends React.Component {

    static propTypes = {
        label: PropTypes.string.isRequired,
        min: PropTypes.number.isRequired,
        max: PropTypes.number.isRequired,
        value: PropTypes.number, // Null when untouched.
        rest: PropTypes.number, // Where it sits when untouched or put back. Default: the middle.
        text: PropTypes.string, // The value as shown under the dial.
        size: PropTypes.number, // Pixels across. Default 56.
        small: PropTypes.bool, // A small dial with its name and value beside it, not under it.
        title: PropTypes.string,
        travel: PropTypes.number, // Pixels to drag from one end to the other, for a dial that needs a finer hand. Default 160.
        onChange: PropTypes.func.isRequired, // Called with the new value.
        onReset: PropTypes.func.isRequired,
    };

    drag = null;

    render() {
        const {label, min, max, value, text, title} = this.props;
        const size = this.props.size || 56;
        const shown = value != null ? value : this.rest();
        const angle = START + SWEEP * (shown - min) / (max - min);

        // A dial whose range runs either side of nought is filled from nought; otherwise from its low end.
        const origin = min < 0 && max > 0 ? START + SWEEP * (0 - min) / (max - min) : START;
        const [x1, y1] = point(angle, 14);
        const [x2, y2] = point(angle, 30);

        return (
            <div className={classNames("knob", {untouched: value == null, small: this.props.small})} title={title}>
                <svg viewBox="0 0 100 100" width={size} height={size}
                     role="slider" tabIndex={0}
                     aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={shown}
                     aria-valuetext={text}
                     onPointerDown={this.handlePointerDown}
                     onPointerMove={this.handlePointerMove}
                     onPointerUp={this.handlePointerUp}
                     onPointerCancel={this.handlePointerUp}
                     onDoubleClick={() => this.props.onReset()}
                     onKeyDown={this.handleKeyDown}>
                    <path className="knob-track" d={arc(START, START + SWEEP, 42)}/>
                    {value != null && Math.abs(angle - origin) > 0.5 &&
                    <path className="knob-value" d={arc(origin, angle, 42)}/>
                    }
                    <circle className="knob-body" cx="50" cy="50" r="31"/>
                    <line className="knob-pointer" x1={x1} y1={y1} x2={x2} y2={y2}/>
                </svg>
                <div className="knob-words">
                    <div className="knob-label">{label}</div>
                    <div className="knob-text">{text}</div>
                </div>
            </div>
        );
    }

    rest() {
        const {min, max, rest} = this.props;
        return rest != null ? rest : (min + max) / 2;
    }

    set(value) {
        const {min, max} = this.props;
        this.props.onChange(Math.min(max, Math.max(min, value)));
    }

    handlePointerDown = (e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.focus();
        const value = this.props.value != null ? this.props.value : this.rest();
        this.drag = {x: e.clientX, y: e.clientY, value};
    };

    handlePointerMove = (e) => {
        if (!this.drag) return;
        const {min, max} = this.props;
        const moved = (e.clientX - this.drag.x) - (e.clientY - this.drag.y);

        // A click is not a turn: the mouse slipping a pixel or two during a click, or between the two
        // clicks that put the dial back, leaves it alone.
        if (!this.drag.turning && Math.abs(moved) < CLICK_PIXELS) return;
        this.drag.turning = true;
        this.set(this.drag.value + moved / (this.props.travel || DRAG_PIXELS) * (max - min) * (e.shiftKey ? 0.2 : 1));
    };

    handlePointerUp = () => {
        this.drag = null;
    };

    handleKeyDown = (e) => {
        const {min, max} = this.props;
        const value = this.props.value != null ? this.props.value : this.rest();
        const step = (max - min) / (e.shiftKey ? 500 : 100);

        switch (e.key) {
            case "ArrowUp":
            case "ArrowRight":
                this.set(value + step);
                break;
            case "ArrowDown":
            case "ArrowLeft":
                this.set(value - step);
                break;
            case "PageUp":
                this.set(value + step * 10);
                break;
            case "PageDown":
                this.set(value - step * 10);
                break;
            case "Home":
                this.set(min);
                break;
            case "End":
                this.set(max);
                break;
            case "Delete":
            case "Backspace":
                this.props.onReset();
                break;
            default:
                return;
        }

        // Keep the keys from the player (the arrows change section) and from scrolling the page.
        e.preventDefault();
        e.stopPropagation();
    };
}

export default Knob;
