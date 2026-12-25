import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import butterchurn from "butterchurn";
import butterchurnExtraImages from "butterchurn/lib/butterchurnExtraImages.min";
import {
    getRandomPresetID,
    getPreset,
    startRendering,
    createdVisualizer
} from "../redux/actions/visuals";
import {PlayState} from "../PlayState";

const BLEND_TIME_S = 2.7; // Seconds
const CUT_TIME_S = 0.1; // When the track chooses the visual for a section, it changes at once.
const BACKGROUND_FADE_MS = 1000;

let webGL2Supported = null;

function isWebGL2Supported() {
    // NOTE: Only check once. Each check creates a WebGL context, and browsers limit how many there can be.
    // Creating too many makes the browser discard the oldest, which is the one used by the visualizer.
    if (webGL2Supported == null) {
        webGL2Supported = !!document.createElement('canvas').getContext('webgl2');
    }

    return webGL2Supported;
}

class AudioVisualizer extends React.Component {

    static propTypes = {
        visualizer: PropTypes.object, // Redux visuals state - may be null
        audioContext: PropTypes.object, // Redux track state - may be null
        audioSourceNode: PropTypes.object, // Redux track state - may be null
        currentPresetID: PropTypes.number, // Redux visuals state - may be null
        currentPreset: PropTypes.object, // Redux visuals state - may be null
        windowWidth: PropTypes.number.isRequired, // Redux window state
        windowHeight: PropTypes.number.isRequired, // Redux window state
        isRendering: PropTypes.bool.isRequired, // Redux visuals state
        directed: PropTypes.bool.isRequired, // Redux visuals state - the track is choosing the visuals
        isHidden: PropTypes.bool.isRequired, // Redux visuals state - not playing, or turned off
        playState: PropTypes.string.isRequired, // Redux track state
        onCreatedVisualizer: PropTypes.func.isRequired, // Redux visuals action
        onGetRandomPresetID: PropTypes.func.isRequired, // Redux visuals action
        onGetPreset: PropTypes.func.isRequired, // Redux visuals action
        onStartRendering: PropTypes.func.isRequired, // Redux visuals action
    };

    canvas3dRef = React.createRef();
    backgroundRef = React.createRef();

    hiddenTime = null; // When the visuals were last hidden.

    render() {
        const isShowing = this.props.isRendering && !this.props.isHidden;

        return (
            <React.Fragment>
                <canvas style={{position: "fixed", left: 0, top: 0, zIndex: -2}} ref={this.canvas3dRef}/>
                {/* The theme's backdrop lies over the visuals, and fades out to show them. */}
                <div className="site-background" style={{
                    position: "fixed",
                    left: 0,
                    top: 0,
                    zIndex: -1,
                    opacity: isShowing ? 0 : 1,
                    transition: `opacity ${BACKGROUND_FADE_MS}ms ease-in-out`
                }} ref={this.backgroundRef}/>
            </React.Fragment>
        )
    }

    componentDidMount() {
        this.resize();
    }

    componentDidUpdate(prevProps, prevState, snapshot) {

        // Handle window resize.
        if (this.props.windowWidth !== prevProps.windowWidth ||
            this.props.windowHeight !== prevProps.windowHeight) {
            this.resize();
        }

        if (!isWebGL2Supported()) {
            return;
        }

        // Show visualizer when audio context is created (following first track played).
        if (prevProps.audioContext == null && this.props.audioContext != null) {
            const context = this.props.audioContext;
            const canvas = this.canvas3dRef.current;

            const visualizer = butterchurn.createVisualizer(context, canvas, {
                width: canvas.width,
                height: canvas.height,
                pixelRatio: window.devicePixelRatio || 1,
                textureRatio: 1,
            });

            // Load textures used by some of the presets.
            visualizer.loadExtraImages(butterchurnExtraImages.getImages());

            this.props.onCreatedVisualizer(visualizer);

            // Use the preset already selected in settings, if there is one.
            if (this.props.currentPresetID == null) {
                this.props.onGetRandomPresetID();
            } else if (this.props.currentPreset != null) {
                visualizer.loadPreset(this.props.currentPreset, 0);
            } else {
                // One kept from an earlier visit, which has not been fetched yet.
                this.props.onGetPreset(this.props.currentPresetID);
            }
        }

        // Connect audio source to visualizer when this changes (but not when null).
        if (this.props.audioSourceNode !== prevProps.audioSourceNode && this.props.audioSourceNode != null) {
            this.props.visualizer.connectAudio(this.props.audioSourceNode);
            if (!this.props.isRendering) {
                this.props.onStartRendering();
            }
        }

        // Start rendering when the first track is loaded.
        if (this.props.isRendering && this.props.isRendering !== prevProps.isRendering) {
            this.renderFrame();
        }

        // Handle change to current preset ID (gets preset data).
        if (this.props.currentPresetID !== prevProps.currentPresetID) {
            this.props.onGetPreset(this.props.currentPresetID);
        }

        // Handle change to current preset (loads preset data into visualizer).
        // NOTE: There is no visualizer until the first track is played.
        if (this.props.visualizer && this.props.currentPreset !== prevProps.currentPreset) {
            const blendTime = prevProps.currentPreset == null ? 0 : this.props.directed ? CUT_TIME_S : BLEND_TIME_S;
            this.props.visualizer.loadPreset(this.props.currentPreset, blendTime);
        }

        // Handle isHidden changes.
        if (this.props.isHidden && !prevProps.isHidden) {
            this.hiddenTime = performance.now();
        }
    }

    resize() {
        const canvas3d = this.canvas3dRef.current;
        const background = this.backgroundRef.current;

        canvas3d.width = this.props.windowWidth;
        canvas3d.height = this.props.windowHeight - 40; // Down to the player bar at its shortest; the seek strip lies over the rest.
        background.style.width = `${canvas3d.width}px`;
        background.style.height = `${canvas3d.height}px`;

        if (this.props.visualizer) {
            this.props.visualizer.setRendererSize(canvas3d.width, canvas3d.height);
        }
    }

    renderFrame() {
        requestAnimationFrame(() => this.renderFrame());

        // Keep going until the background has faded in over the visuals.
        if (!this.props.isHidden || performance.now() - this.hiddenTime < BACKGROUND_FADE_MS) {
            this.props.visualizer.render();
        }
    }
}

const mapReduxStateToProps = (state) => ({
    visualizer: state.visuals.visualizer,
    audioContext: state.track.audioContext,
    audioSourceNode: state.track.audioSourceNode,
    currentPresetID: state.visuals.currentPresetID,
    currentPreset: state.visuals.currentPreset,
    windowWidth: state.window.width,
    windowHeight: state.window.height,
    isRendering: state.visuals.isRendering,
    directed: state.visuals.directed,
    isHidden: state.visuals.isHidden || state.visuals.visualsOff,
    playState: state.track.playState
});

const mapReduxDispatchToProps = (dispatch) => ({
    onCreatedVisualizer: (visualizer) => dispatch(createdVisualizer(visualizer)),
    onGetRandomPresetID: () => dispatch(getRandomPresetID()),
    onGetPreset: (id) => dispatch(getPreset(id)),
    onStartRendering: () => dispatch(startRendering())
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(AudioVisualizer);