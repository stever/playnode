import React from "react";
import * as PropTypes from "prop-types";
import classNames from "classnames";
import Dialog from "@material-ui/core/Dialog";
import DialogTitle from "@material-ui/core/DialogTitle";
import DialogContent from "@material-ui/core/DialogContent";
import DialogActions from "@material-ui/core/DialogActions";
import Button from "@material-ui/core/Button";
import engine from "../engine";
import {randomSeed, seedOf, renderStill, renderGoodStill, drawingOf} from "../covers";
import Cover from "./Cover";
import Avatar from "./Avatar";
import ImageCrop, {ZOOM_MAX} from "./ImageCrop";

// An image file larger than this is not opened at all.
const FILE_MAX_BYTES = 30 * 1024 * 1024;

const IMAGE = {kind: "image", label: "Image", help: "An image of yours. Only the part you choose is sent, made small: drag it to move it."};
const KINDS = [
    {kind: "still", label: "Visuals", help: "A moment of one of the site's visuals."},
    {kind: "data", label: "Track", help: "A drawing of the track itself: a piece of the ring for each section, a band for each sound, brighter where the sound is busier. Changing the track's sections changes it."},
    {kind: "art", label: "Pattern", help: "A pattern made from a number."},
    IMAGE,
];
// A person's picture has no track to be drawn from. It may be the first letter of their handle.
const PERSON_KINDS = [
    {kind: "letter", label: "Initial", help: "The first letter of your handle, on two colours."},
    KINDS[0],
    KINDS[2],
    IMAGE,
];
// A recorded mix and a room are not one track, so there is nothing for a drawing to be made from.
const SET_KINDS = [KINDS[0], KINDS[2], IMAGE];
const STYLES = [{style: "flow", label: "Flow"}, {style: "rings", label: "Rings"}, {style: "haze", label: "Haze"}];

// Where whoever may change a track chooses its picture: a still from one of the site's visuals, a drawing
// made from the track, or a pattern, each of which can be tried again until one is liked; or an image of
// their own, of which they choose a part and which is sent small. A still or an image waits for a moderator
// before anyone else sees it, unless it is for one of the site's own tracks. A person chooses their own picture
// here too, from much the same, and so does the owner of a recorded mix or a room.
export default class CoverDialog extends React.Component {

    static propTypes = {
        open: PropTypes.bool.isRequired,
        trackDetails: PropTypes.object, // The track whose picture it is.
        person: PropTypes.string, // Or the handle of the person whose picture it is,
        title: PropTypes.string, // or the name of the mix or room whose picture it is,
        picture: PropTypes.object, // and the picture that the person, mix or room has - may be null
        onSave: PropTypes.func.isRequired, // Called with the picture to keep (see modules/covers.py); answers a promise.
        onClose: PropTypes.func.isRequired,
    };

    state = {
        cover: null, // The picture as it is being chosen.
        presetId: null, // The visual that the still being shown is from.
        working: false, // True while a still is being drawn.
        failed: null,
        source: null, // An image of the person's own that has been opened, of which a part is being chosen.
        zoom: 1, // How near that image is brought.
    };

    fileInput = React.createRef();

    render() {
        const {trackDetails, person, open, onClose} = this.props;
        const title = trackDetails ? trackDetails.title : this.props.title;
        const cover = this.state.cover;
        const kind = cover ? cover.kind : null;
        const kinds = person ? PERSON_KINDS : trackDetails ? KINDS : SET_KINDS;
        const help = kinds.find((other) => other.kind === kind);
        // A person's picture, a remix's, a mix's and a room's are looked at by a moderator; a track of the
        // site's is not.
        const waits = !!(person || !trackDetails || trackDetails.remix);

        return (
            <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="cover-title">
                <DialogTitle id="cover-title">{person ? "Your picture" : `The picture of ${title}`}</DialogTitle>
                <DialogContent className="track-info cover-dialog">
                    <div className="cover-kinds noselect">
                        {kinds.map((other) =>
                            <Button key={other.kind} variant={kind === other.kind ? "contained" : "outlined"} color="primary"
                                    onClick={() => this.choose(other.kind)}>
                                {other.label}
                            </Button>
                        )}
                    </div>
                    <div className="cover-try">
                        <div className={classNames("cover-preview", {working: this.state.working})}>
                            {kind === "image" && this.state.source
                                ? <ImageCrop source={this.state.source} zoom={this.state.zoom} size={240} round={!!person}
                                             onChange={(image) => this.setState({cover: {kind: "image", image}})}/>
                                : person
                                ? <Avatar name={person} picture={cover} size={240}/>
                                : <Cover cover={cover} name={title} size={240}/>
                            }
                        </div>
                        <div className="cover-tools">
                            <p className="dim">
                                {help ? help.help : "No picture has been chosen, so one is made from the title."}
                                {(kind === "image" || kind === "still") && waits && " Others see it once a moderator has looked at it."}
                            </p>
                            {kind === "still" &&
                            <React.Fragment>
                                <Button disabled={this.state.working} onClick={() => this.still(null)}>Another visual</Button>
                                <Button disabled={this.state.working || this.state.presetId == null}
                                        onClick={() => this.still(this.state.presetId)}>Another moment</Button>
                                {cover.preset && <p className="dim">{cover.preset}</p>}
                            </React.Fragment>
                            }
                            {kind === "letter" &&
                            <React.Fragment>
                                <Button onClick={() => this.setState({cover: {...cover, seed: randomSeed()}})}>Other colours</Button>
                                <Button disabled={cover.seed === seedOf(person)}
                                        onClick={() => this.setState({cover: {...cover, seed: seedOf(person)}})}>The first colours</Button>
                            </React.Fragment>
                            }
                            {kind === "image" &&
                            <React.Fragment>
                                <Button onClick={() => this.fileInput.current.click()}>Another image</Button>
                                {this.state.source &&
                                <label className="cover-zoom">
                                    Nearer
                                    <input type="range" min={1} max={ZOOM_MAX} step={0.01} value={this.state.zoom}
                                           onChange={(e) => this.setState({zoom: Number(e.target.value)})}/>
                                </label>
                                }
                            </React.Fragment>
                            }
                            {kind === "data" &&
                            <Button onClick={() => this.setState({cover: {...cover, seed: randomSeed()}})}>Other colours</Button>
                            }
                            {kind === "art" &&
                            <React.Fragment>
                                <div className="cover-styles">
                                    {STYLES.map((other) =>
                                        <Button key={other.style} variant={cover.style === other.style ? "contained" : "text"}
                                                color={cover.style === other.style ? "primary" : "default"}
                                                onClick={() => this.setState({cover: {...cover, style: other.style}})}>
                                            {other.label}
                                        </Button>
                                    )}
                                </div>
                                <Button onClick={() => this.setState({cover: {...cover, seed: randomSeed()}})}>Try another</Button>
                            </React.Fragment>
                            }
                            {this.state.working && <p className="dim">Drawing{"\u2026"}</p>}
                            {this.state.failed && <p className="failed">{this.state.failed}</p>}
                            <input ref={this.fileInput} type="file" accept="image/*" style={{display: "none"}}
                                   onChange={(e) => this.openImage(e)}/>
                        </div>
                    </div>
                </DialogContent>
                <DialogActions>
                    <Button onClick={onClose}>Cancel</Button>
                    <Button color="primary" variant="contained" disabled={this.state.working || !cover} onClick={() => this.save()}>
                        Use this picture
                    </Button>
                </DialogActions>
            </Dialog>
        );
    }

    componentDidUpdate(prevProps) {
        // Opened: start from the picture that the track or the person has. A person who has chosen none has
        // their letter on the colours that come from their handle.
        if (this.props.open && !prevProps.open) {
            const {person, picture, trackDetails} = this.props;
            const cover = person ? (picture || {kind: "letter", seed: seedOf(person)})
                : trackDetails ? (trackDetails.cover || null) : (picture || null);
            this.setState({cover, presetId: null, working: false, failed: null, source: null, zoom: 1});
        }
    }

    componentWillUnmount() {
        this.gone = true;
    }

    choose(kind) {
        if (this.state.cover && this.state.cover.kind === kind) return;

        // An image of their own: nothing changes until one has been chosen and opened.
        if (kind === "image") {
            this.fileInput.current.click();
            return;
        }

        if (kind === "letter") {
            this.setState({cover: {kind: "letter", seed: seedOf(this.props.person)}, failed: null});
        } else if (kind === "art") {
            this.setState({cover: {kind: "art", style: "flow", seed: randomSeed()}, failed: null});
        } else if (kind === "data") {
            this.drawing();
        } else {
            this.still(null);
        }
    }

    openImage(e) {
        // An image file has been chosen. It is opened in the page, and never sent as it is: what is sent is
        // the part of it that is chosen, drawn small (see ImageCrop.js).
        const file = e.target.files[0];
        e.target.value = "";
        if (!file) return;

        if (file.size > FILE_MAX_BYTES) {
            this.setState({failed: "That file is too large to open here."});
            return;
        }

        const address = URL.createObjectURL(file);
        const source = new Image();
        source.onload = () => {
            URL.revokeObjectURL(address);
            if (this.gone) return;
            if (!source.naturalWidth || !source.naturalHeight) {
                this.setState({failed: "That image could not be opened."});
                return;
            }
            this.setState({source, zoom: 1, cover: {kind: "image"}, failed: null});
        };
        source.onerror = () => {
            URL.revokeObjectURL(address);
            if (!this.gone) this.setState({failed: "That file could not be opened as an image."});
        };
        source.src = address;
    }

    async drawing() {
        // The track's notes are fetched if the page has not had them: this makes no sound.
        const {trackDetails} = this.props;
        try {
            const piece = await engine.fetchPiece(trackDetails.piece);
            if (this.gone) return;
            this.setState({cover: {kind: "data", seed: randomSeed(), sections: drawingOf(piece, trackDetails.settings)}, failed: null});
        } catch (error) {
            if (!this.gone) this.setState({failed: "The track could not be read to make a drawing of it."});
        }
    }

    async still(presetId) {
        // A moment of the visual given, or of another one chosen by chance.
        this.setState({working: true, failed: null});
        try {
            // Another visual is one with something to see in it. Another moment of the same one is whatever
            // that moment is.
            const still = presetId != null
                ? {...(await renderStill(presetId, Math.random())), id: presetId}
                : await renderGoodStill(null, this.state.presetId);
            if (this.gone) return;
            this.setState({cover: {kind: "still", image: still.image, preset: still.preset}, presetId: still.id, working: false});
        } catch (error) {
            console.error('Unable to draw a still:', error);
            if (!this.gone) this.setState({working: false, failed: "That visual could not be drawn. Try another."});
        }
    }

    async save() {
        const cover = this.state.cover;

        // A still or an image that has not been changed is kept as it is: the page has only its address, not
        // the picture.
        if ((cover.kind === "still" || cover.kind === "image") && !cover.image) {
            this.props.onClose();
            return;
        }

        try {
            await this.props.onSave(cover);
            if (!this.gone) this.props.onClose();
        } catch (error) {
            if (!this.gone) this.setState({failed: "The picture could not be saved. If you have been logged out, log in and try again."});
        }
    }
}
