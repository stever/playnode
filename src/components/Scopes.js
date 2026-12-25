import React from "react";
import * as PropTypes from "prop-types";
import classNames from "classnames";
import engine, {SCOPE_SAMPLES} from "../engine";

const SHOWN = SCOPE_SAMPLES / 2; // Samples drawn across a scope: 21 ms. The rest is room to find a steady start.

// The sound of each part of a track as a moving waveform, as the track scopes of a tracker show it,
// and the same for the mix. As in a tracker, a click on a part's scope mutes it, which draws a cross
// through it, and a click with shift plays it alone.
class Scopes extends React.Component {

    static propTypes = {
        names: PropTypes.array.isRequired, // The parts, in order. The mix is added after them.
        active: PropTypes.bool.isRequired, // Whether this track is the one in the engine.
        url: PropTypes.string.isRequired, // The track.
    };

    canvases = [];
    samples = new Float32Array(SCOPE_SAMPLES);
    peaks = []; // The recent peak of each scope, for its height.
    frame = null;
    colour = "#fff";
    dim = "#888";

    render() {
        return (
            <div className="scopes">
                {this.props.names.map((name, i) =>
                    <div key={name} role="button" tabIndex={0}
                         className={classNames("scope", "part", "noselect", {
                             silent: engine.isSilent(this.props.url, i),
                             solo: engine.isSolo(this.props.url, i)
                         })}
                         title="Click to mute or unmute this part. Shift and click to hear it alone."
                         onClick={(e) => this.handleClick(e, i)}
                         onKeyDown={(e) => {
                             if (e.key === "Enter") this.handleClick(e, i);
                         }}>
                        <canvas ref={(element) => this.canvases[i] = element}/>
                        <span>{name}</span>
                    </div>
                )}
                <div className="scope">
                    <canvas ref={(element) => this.canvases[this.props.names.length] = element}/>
                    <span>mix</span>
                </div>
            </div>
        );
    }

    componentDidMount() {
        // The theme's colours.
        const style = getComputedStyle(document.documentElement);
        this.colour = style.getPropertyValue("--accent").trim() || this.colour;
        this.dim = style.getPropertyValue("--line-strong").trim() || this.dim;
        this.draw();
    }

    componentWillUnmount() {
        cancelAnimationFrame(this.frame);
    }

    handleClick(e, part) {
        if (e.shiftKey) engine.toggleSolo(this.props.url, part); else engine.toggleMute(this.props.url, part);
        this.forceUpdate();
    }

    draw() {
        this.frame = requestAnimationFrame(() => this.draw());
        const ratio = window.devicePixelRatio || 1;

        this.canvases.forEach((canvas, i) => {
            if (!canvas) return;

            // Keep the picture as sharp as the screen.
            const width = Math.round(canvas.clientWidth * ratio);
            const height = Math.round(canvas.clientHeight * ratio);
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
            }

            const context = canvas.getContext("2d");
            context.clearRect(0, 0, width, height);
            const middle = height / 2;
            const samples = this.samples;

            // A part that is muted has a cross through its scope.
            if (i < this.props.names.length && engine.isSilent(this.props.url, i)) {
                context.strokeStyle = this.dim;
                context.lineWidth = ratio * 1.5;
                context.beginPath();
                context.moveTo(0, 0);
                context.lineTo(width, height);
                context.moveTo(width, 0);
                context.lineTo(0, height);
                context.stroke();
                return;
            }

            let peak = 0;
            if (this.props.active && engine.readScope(i, samples)) {
                for (let n = 0; n < samples.length; n++) {
                    const level = Math.abs(samples[n]);
                    if (level > peak) peak = level;
                }
            }

            // The height follows the recent peak, so that a quiet part can still be seen, but only so far:
            // a part four times quieter than full is drawn at full height, and anything quieter is smaller.
            this.peaks[i] = Math.max(peak, (this.peaks[i] || 0) * 0.97);

            if (peak < 0.0005) {
                context.strokeStyle = this.dim;
                context.lineWidth = ratio;
                context.beginPath();
                context.moveTo(0, middle);
                context.lineTo(width, middle);
                context.stroke();
                return;
            }

            // Start where the wave rises through nought, so that a steady sound stands still.
            let start = 0;
            for (let n = 1; n < samples.length - SHOWN; n++) {
                if (samples[n - 1] < 0 && samples[n] >= 0) {
                    start = n;
                    break;
                }
            }

            const scale = (middle - ratio) / Math.max(this.peaks[i], 0.25);
            context.strokeStyle = this.colour;
            context.lineWidth = ratio * 1.25;
            context.lineJoin = "round";
            context.beginPath();
            for (let x = 0; x < width; x++) {
                const sample = samples[start + Math.floor(x / width * SHOWN)];
                const y = middle - Math.max(-middle, Math.min(middle, sample * scale));
                if (x === 0) context.moveTo(x, y); else context.lineTo(x, y);
            }
            context.stroke();
        });
    }
}

export default Scopes;
