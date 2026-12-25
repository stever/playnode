import React from "react";
import * as PropTypes from "prop-types";
import classNames from "classnames";
import focused, {PADS} from "../engine";

// The punch pads: effects on the whole mix for as long as a pad is held. Hold a pad with the mouse or a
// finger, or hold its number key. With shift, a click or a key keeps the pad on until it is pressed again.
class Pads extends React.Component {

    static propTypes = {
        active: PropTypes.bool.isRequired, // Whether this track is the one in the engine.
        deck: PropTypes.object, // The engine whose mix the pads work on. Default: the one the page works with.
        keys: PropTypes.bool, // Whether the number keys hold these pads, and are shown on them. Default: they do.
    };

    get engine() {
        return this.props.deck || focused;
    }

    kept = new Set(); // The pads that have been kept on with shift.

    render() {
        // A pad that was kept on and has since been let go by the engine (the desk does, when a mix is
        // complete) is no longer kept.
        const engine = this.engine;
        const keys = this.props.keys !== false;
        this.kept.forEach((name) => { if (!engine.isPadDown(name)) this.kept.delete(name); });

        return (
            <div className="pads noselect">
                {PADS.map((pad) =>
                    <div key={pad.name} role="button"
                         className={classNames("pad", {down: this.props.active && this.engine.isPadDown(pad.name), kept: this.kept.has(pad.name)})}
                         title={keys ? `${pad.help}. Hold it, or hold the ${pad.key} key. With shift it stays on.`
                             : `${pad.help}. Hold it. With shift it stays on.`}
                         onPointerDown={(e) => this.handlePointerDown(e, pad)}
                         onPointerUp={() => this.release(pad)}
                         onPointerCancel={() => this.release(pad)}
                         onLostPointerCapture={() => this.release(pad)}
                         onContextMenu={(e) => e.preventDefault()}>
                        {keys && <span className="pad-key">{pad.key}</span>}
                        <span className="pad-label">{pad.label}</span>
                        <span className="pad-detail">{pad.detail}</span>
                    </div>
                )}
            </div>
        );
    }

    componentDidMount() {
        document.addEventListener("keydown", this.handleKeyDown);
        document.addEventListener("keyup", this.handleKeyUp);
        window.addEventListener("blur", this.releaseAll);
    }

    componentWillUnmount() {
        document.removeEventListener("keydown", this.handleKeyDown);
        document.removeEventListener("keyup", this.handleKeyUp);
        window.removeEventListener("blur", this.releaseAll);
        this.kept.clear();
        this.releaseAll();
    }

    handlePointerDown(e, pad) {
        if (e.button !== 0) return;
        this.press(pad, e.shiftKey);

        // Keep hearing from the pointer if it slides off the pad, so that letting go is not missed.
        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch (error) {
            // Not every pointer can be captured. The pad is still let go when the pointer comes up on it.
        }
    }

    press(pad, keep) {
        if (!this.props.active) return;

        if (keep || this.kept.has(pad.name)) {
            // With shift, or on a pad that is kept on: switch it.
            if (this.kept.has(pad.name)) {
                this.kept.delete(pad.name);
                this.engine.setPad(pad.name, false);
            } else {
                this.kept.add(pad.name);
                this.engine.setPad(pad.name, true);
            }
        } else {
            this.engine.setPad(pad.name, true);
        }

        this.forceUpdate();
    }

    release(pad) {
        if (this.kept.has(pad.name)) return;
        this.engine.setPad(pad.name, false);
        this.forceUpdate();
    }

    releaseAll = () => {
        // The window has lost the keyboard, so a key that is down will not be seen coming up.
        PADS.forEach((pad) => {
            if (!this.kept.has(pad.name)) this.engine.setPad(pad.name, false);
        });
        this.forceUpdate();
    };

    padForKey(e) {
        // The number keys, wherever they are on the keyboard and whatever shift makes of them.
        if (this.props.keys === false) return null;
        if (e.ctrlKey || e.altKey || e.metaKey) return null;
        if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable], .MuiDialog-root')) return null;
        const match = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
        return match ? PADS.find((pad) => pad.key === match[1]) : null;
    }

    handleKeyDown = (e) => {
        const pad = this.padForKey(e);
        if (!pad) return;
        e.preventDefault();
        if (!e.repeat) this.press(pad, e.shiftKey);
    };

    handleKeyUp = (e) => {
        const pad = this.padForKey(e);
        if (pad) this.release(pad);
    };
}

export default Pads;
