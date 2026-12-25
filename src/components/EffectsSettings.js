import React from "react";
import * as PropTypes from "prop-types";
import classNames from "classnames";
import Button from "@material-ui/core/Button";
import Dialog from "@material-ui/core/Dialog";
import DialogActions from "@material-ui/core/DialogActions";
import DialogContent from "@material-ui/core/DialogContent";
import DialogTitle from "@material-ui/core/DialogTitle";
import engine, {EFFECT_DEFAULTS} from "../engine";
import Knob from "./Knob";

// The lengths the delay can be, in beats. They keep time with the tempo.
const TIMES = [[0.25, "1/16"], [0.5, "1/8"], [0.75, "1/8 dotted"], [1, "1/4"], [1.5, "1/4 dotted"]];

// How the delay and the reverb of a track are set.
class EffectsSettings extends React.Component {

    static propTypes = {
        url: PropTypes.string.isRequired, // React component attribute: the track
        onClose: PropTypes.func.isRequired, // React component attribute
    };

    render() {
        const {url} = this.props;
        const {echo, verb} = engine.getEffects(url);
        const percent = (value) => `${Math.round(value * 100)}%`;

        return (
            <Dialog open onClose={this.props.onClose} maxWidth="sm" fullWidth aria-labelledby="effects-settings-title">
                <DialogTitle id="effects-settings-title">Delay and reverb</DialogTitle>
                <DialogContent className="effects-settings">
                    <h3>Delay</h3>
                    <div className="times noselect">
                        {TIMES.map(([beats, label]) =>
                            <div key={beats} role="button"
                                 className={classNames("time", {on: echo.beats === beats})}
                                 title="How long between repeats, as a note length. It follows the tempo."
                                 onClick={() => this.set("echo", {beats})}>
                                {label}
                            </div>
                        )}
                    </div>
                    <div className="knobs noselect">
                        {this.knob("echo", "fb", "repeats", 0, 0.9, percent, "How much of each repeat is fed back to make the next")}
                        {this.hertz("echo", "tone", "tone", 400, 12000, "The repeats lose what lies above this, a little more each time round")}
                        {this.hertz("echo", "lowcut", "low cut", 20, 500, "The repeats lose what lies below this")}
                    </div>
                    <h3>Reverb</h3>
                    <div className="knobs noselect">
                        {this.knob("verb", "room", "size", 0, 1, percent, "How large the space is: how long the reverb lasts")}
                        {this.knob("verb", "damp", "damping", 0, 1, percent, "How quickly the top of the reverb dies away")}
                        {this.hertz("verb", "lowcut", "low cut", 20, 500, "The reverb loses what lies below this")}
                    </div>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => {
                        engine.resetEffects(url);
                        this.forceUpdate();
                    }}>
                        Put these back
                    </Button>
                    <Button onClick={this.props.onClose}>Done</Button>
                </DialogActions>
            </Dialog>
        );
    }

    set(effect, values) {
        engine.setEffects(this.props.url, effect, values);
        this.forceUpdate();
    }

    knob(effect, name, label, min, max, format, title) {
        const value = engine.getEffects(this.props.url)[effect][name];
        return (
            <Knob label={label} title={title} min={min} max={max} value={value} rest={EFFECT_DEFAULTS[effect][name]}
                  text={format(value)}
                  onChange={(to) => this.set(effect, {[name]: to})}
                  onReset={() => this.set(effect, {[name]: EFFECT_DEFAULTS[effect][name]})}/>
        );
    }

    hertz(effect, name, label, min, max, title) {
        // A dial for a frequency turns evenly through the octaves.
        const value = engine.getEffects(this.props.url)[effect][name];
        const text = value >= 1000 ? `${(value / 1000).toFixed(1)} kHz` : `${Math.round(value)} Hz`;
        return (
            <Knob label={label} title={title} min={Math.log(min)} max={Math.log(max)} value={Math.log(value)}
                  rest={Math.log(EFFECT_DEFAULTS[effect][name])} text={text}
                  onChange={(to) => this.set(effect, {[name]: Math.round(Math.exp(to))})}
                  onReset={() => this.set(effect, {[name]: EFFECT_DEFAULTS[effect][name]})}/>
        );
    }
}

export default EffectsSettings;
