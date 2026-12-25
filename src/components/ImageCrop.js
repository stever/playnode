import React from "react";
import * as PropTypes from "prop-types";

// The picture as it is sent and kept: a square of this many pixels a side, whatever the image was.
export const IMAGE_SIZE = 320;
export const ZOOM_MAX = 4;

// Where the part of an image that becomes a picture is chosen: the image fills a square, is dragged about
// in it, and is brought nearer with `zoom`. What is seen is what is kept: each change is drawn at the size
// that is sent, and given to `onChange` as a JPEG in a data address. The image itself goes nowhere.
export default class ImageCrop extends React.Component {

    static propTypes = {
        source: PropTypes.object.isRequired, // The image, loaded (an HTMLImageElement).
        zoom: PropTypes.number.isRequired, // From 1, where its shorter side fills the square, up to ZOOM_MAX.
        size: PropTypes.number.isRequired, // The length of a side as it is shown, in pixels.
        round: PropTypes.bool, // Shown as a circle, as a person's picture is.
        onChange: PropTypes.func.isRequired, // Called with the picture after each change.
    };

    constructor(props) {
        super(props);
        this.canvas = React.createRef();
        this.centre = null; // The middle of what is seen, in the image's own pixels.
        this.drag = null;
    }

    render() {
        const {size, round} = this.props;
        return (
            <canvas ref={this.canvas} className="image-crop" width={IMAGE_SIZE} height={IMAGE_SIZE}
                    title="Drag to move the image"
                    style={{width: `${size}px`, height: `${size}px`, borderRadius: round ? "50%" : "8px"}}
                    onPointerDown={(e) => this.handlePointerDown(e)}
                    onPointerMove={(e) => this.handlePointerMove(e)}
                    onPointerUp={() => this.drag = null}
                    onPointerCancel={() => this.drag = null}/>
        );
    }

    componentDidMount() {
        this.draw();
    }

    componentDidUpdate(prevProps) {
        if (this.props.source !== prevProps.source) this.centre = null;
        if (this.props.source !== prevProps.source || this.props.zoom !== prevProps.zoom) this.draw();
    }

    scale() {
        // How many pixels of the picture one pixel of the image becomes.
        const {source, zoom} = this.props;
        return IMAGE_SIZE / Math.min(source.naturalWidth, source.naturalHeight) * zoom;
    }

    draw() {
        const {source} = this.props;
        const half = IMAGE_SIZE / 2 / this.scale();
        if (!this.centre) this.centre = {x: source.naturalWidth / 2, y: source.naturalHeight / 2};

        // Never past an edge of the image.
        this.centre = {
            x: Math.min(Math.max(this.centre.x, half), source.naturalWidth - half),
            y: Math.min(Math.max(this.centre.y, half), source.naturalHeight - half),
        };

        const context = this.canvas.current.getContext("2d");
        context.imageSmoothingQuality = "high";
        // Black under an image that can be seen through.
        context.fillStyle = "#000000";
        context.fillRect(0, 0, IMAGE_SIZE, IMAGE_SIZE);
        context.drawImage(source, this.centre.x - half, this.centre.y - half, half * 2, half * 2, 0, 0, IMAGE_SIZE, IMAGE_SIZE);
        this.props.onChange(this.canvas.current.toDataURL("image/jpeg", 0.85));
    }

    handlePointerDown(e) {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        this.drag = {x: e.clientX, y: e.clientY};
    }

    handlePointerMove(e) {
        if (!this.drag) return;
        // The image follows the pointer: as far in its own pixels as the pointer went on the page.
        const perPixel = IMAGE_SIZE / this.props.size / this.scale();
        this.centre = {
            x: this.centre.x - (e.clientX - this.drag.x) * perPixel,
            y: this.centre.y - (e.clientY - this.drag.y) * perPixel,
        };
        this.drag = {x: e.clientX, y: e.clientY};
        this.draw();
    }
}
