import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import classNames from "classnames";
import LoopIcon from "@material-ui/icons/Loop";
import CloseIcon from "@material-ui/icons/Close";
import RestoreIcon from "@material-ui/icons/Restore";
import TelevisionIcon from "mdi-material-ui/Television";
import EditIcon from "@material-ui/icons/Edit";
import ArrangeIcon from "@material-ui/icons/SwapVert";
import MinimizeIcon from "@material-ui/icons/Minimize";
import ToTopIcon from "@material-ui/icons/VerticalAlignTop";
import ToBottomIcon from "@material-ui/icons/VerticalAlignBottom";
import ArrowUpIcon from "@material-ui/icons/KeyboardArrowUp";
import ArrowDownIcon from "@material-ui/icons/KeyboardArrowDown";
import CopyIcon from "@material-ui/icons/FileCopyOutlined";
import OnIcon from "@material-ui/icons/CheckBoxOutlined";
import OffIcon from "@material-ui/icons/CheckBoxOutlineBlank";
import {PlayState} from "../PlayState";
import {loadPlaylist, pause, playTrack, setPageTracks} from "../redux/actions/track";
import engine, {SLOWEST, FASTEST} from "../engine";
import desk from "../desk";
import Knob from "./Knob";
import Scopes from "./Scopes";
import SectionVisuals from "./SectionVisuals";
import EffectsSettings from "./EffectsSettings";
import SectionEditor from "./SectionEditor";
import SoundPicker from "./SoundPicker";
import AddIcon from "@material-ui/icons/Add";
import RemoveIcon from "@material-ui/icons/DeleteOutline";
import Pads from "./Pads";
import SettingsIcon from "@material-ui/icons/Settings";
import Button from "@material-ui/core/Button";
import Dialog from "@material-ui/core/Dialog";
import DialogTitle from "@material-ui/core/DialogTitle";
import DialogContent from "@material-ui/core/DialogContent";
import DialogActions from "@material-ui/core/DialogActions";
import {loadSettings, watchSettings} from "../trackSettings";
import {watchHistory} from "../history";

// The controls of a track: a scope for each of its parts across the top, then its sections down the left,
// its sounds in the middle and its lead controls and tempo on the right. A sound's dials are shown when it
// is opened; the sounds that are not open wait in a row beneath.
// The engine holds the state (see engine.js), so that it carries on when the page changes.
class Instrument extends React.Component {

    static propTypes = {
        trackDetails: PropTypes.object.isRequired, // React component attribute
        trackContext: PropTypes.object, // Redux track state - may be null
        playState: PropTypes.string.isRequired, // Redux track state
        authToken: PropTypes.string, // Redux identity state - may be null
        onPlayTrack: PropTypes.func.isRequired, // Redux track action
        onPause: PropTypes.func.isRequired, // Redux track action
        onLoadPlaylist: PropTypes.func.isRequired, // Redux track action
        onSetPageTracks: PropTypes.func.isRequired, // Redux track action
    };

    state = {
        piece: null, // The track's sections, dials and controls. Null until loaded.
        failed: false,
        version: 0, // Changed to draw again when the engine's state changes.
        visualsFor: null, // The number of the section whose visuals are being chosen, or null.
        arranging: false, // Whether the order of the sections is being changed.
        removing: null, // The entry that is about to be taken out, while the listener is asked: its id, or null.
        changing: false, // Whether the sections show their tools for copying and editing.
        effectsOpen: false, // Whether the settings of the delay and reverb are open.
        addingSound: false, // Whether the dialog that adds a sound from another track is open.
        editing: null, // The made section that is open in the editor: {id, entry}, or null.
        over: null, // While a section is dragged: the place it is held over.
        dragging: null, // While a section is dragged to a new place: the place it came from.
    };

    positionRef = React.createRef();
    soundsRef = React.createRef(); // The panel of sounds, open and put away.
    lightRefs = {}; // Synth name to the light that shows when it sounds.
    frame = null;

    // The open sounds scroll in their own space when there are more than fit, and so does the list of
    // sections. Each fades out at an edge that has more beyond it, so that it does not run hard up
    // against what is above and below.
    faded = {}; // Name to the space and what watches its size.

    setFaded(name, element) {
        const was = this.faded[name];
        if (was && was.size) was.size.disconnect();
        delete this.faded[name];
        if (!element) return;

        let size = null;
        if (window.ResizeObserver) {
            size = new ResizeObserver(this.fadeEdges);
            size.observe(element);
        }
        this.faded[name] = {element, size};
        this.fadeEdges();
    }

    setOpenSounds = (element) => this.setFaded('sounds', element);
    setSections = (element) => this.setFaded('sections', element);

    fadeEdges = () => {
        Object.values(this.faded).forEach(({element}) => {
            const below = element.scrollHeight - element.clientHeight - element.scrollTop;
            element.classList.toggle('more-above', element.scrollTop > 1);
            element.classList.toggle('more-below', below > 1);
        });
    };

    render() {
        const {piece, failed} = this.state;

        if (failed) {
            return <div className="instrument"><div className="panel">This track could not be loaded.</div></div>;
        }

        if (!piece) {
            return <div className="instrument"/>;
        }

        const url = piece.url;
        const isActive = this.isActive();
        // The sections show where the track is on its deck, whether or not it is the track in the player.
        const onDeck = isActive || this.deckName() != null;
        // The scopes, lights, pads and editor follow the track wherever it is heard: it stays live on its
        // deck while another track is mixed in over it and the player names that one.
        const heard = this.isHeard();
        const current = onDeck ? engine.heard.section : null;
        const pending = onDeck && engine.pending ? engine.pending.section : null;

        const open = this.openSounds();
        const entries = engine.getEntries(url);
        const sounds = {};
        piece.controls.forEach((sound) => sounds[sound[0]] = sound);
        const changed = (def) => {
            const mix = engine.getMix(url, def);
            return sounds[def][2].filter(([control]) => engine.getControl(url, def, control) != null).length
                + (mix.level !== 1 ? 1 : 0) + (mix.pan !== 0 ? 1 : 0)
                + (engine.getSends(url, def).echo !== 0 ? 1 : 0) + (engine.getSends(url, def).verb !== 0 ? 1 : 0)
                + engine.getShifts(piece, def).filter((shift) => engine.getShift(url, def, shift.control) !== 0).length;
        };
        const tempo = piece.bpm * engine.getRate(url);

        return (
            <div className="instrument">
                {this.state.visualsFor != null &&
                <SectionVisuals url={url} number={this.state.visualsFor}
                                section={engine.getSection(url, this.state.visualsFor)}
                                onClose={() => this.setState({visualsFor: null})}/>
                }
                {this.renderRemoving(url, entries)}
                {this.state.editing &&
                <SectionEditor url={url} id={this.state.editing.id} active={heard}
                               onHear={() => this.hearSection(this.state.editing.entry)}
                               onStop={() => this.stopHearing()}
                               onClose={() => this.closeEditor()}/>
                }
                {this.state.effectsOpen &&
                <EffectsSettings url={url} onClose={() => this.setState({effectsOpen: false})}/>
                }
                {this.state.addingSound &&
                <SoundPicker url={url} onClose={() => this.setState({addingSound: false})}/>
                }
                <div className="panel scopes-panel">
                    <Scopes names={piece.stems} active={heard} url={url}/>
                </div>
                <div className="columns">
                    <div className="panel sections-panel">
                        <div className="panel-head">
                            <span className="panel-title">Sections</span>
                            <div className={classNames("arrange", "noselect", {on: this.state.arranging})}
                                 title="Change the order of the sections"
                                 onClick={() => this.setState(({arranging}) => ({arranging: !arranging, changing: false}))}>
                                <ArrangeIcon style={{width: "16px", height: "16px"}}/>
                            </div>
                            <div className={classNames("arrange", "second", "noselect", {on: this.state.changing})}
                                 title="Edit a section, play one again, take one out, or add one"
                                 onClick={() => this.setState(({changing}) => ({changing: !changing, arranging: false}))}>
                                <EditIcon style={{width: "16px", height: "16px"}}/>
                            </div>
                            <div className={classNames("loop", "noselect", {on: engine.loop})}
                                 title="Loop the section that is playing. When off, the track plays on through its sections."
                                 onClick={() => engine.setLoop(!engine.loop)}>
                                <LoopIcon style={{width: "18px", height: "18px"}}/>
                                <span>Loop</span>
                            </div>
                        </div>
                        <div className="sections noselect" ref={this.setSections} onScroll={this.fadeEdges}>
                            {entries.map((entry, i) => {
                                const section = engine.getSection(url, entry.source);
                                // The last section that is on cannot be turned off or taken out.
                                const onlyOn = !entry.off && entries.every((other) => other === entry || other.off);
                                return (
                                    <div key={entry.id}
                                         className={classNames("section", {
                                             current: i === current,
                                             disabled: entry.off,
                                             pending: i === pending,
                                             dragged: i === this.state.dragging,
                                             grabbable: this.state.arranging,
                                             // Where the dragged section would land: a line above this one or below it.
                                             "drop-above": this.state.dragging != null && i === this.state.over && i < this.state.dragging,
                                             "drop-below": this.state.dragging != null && i === this.state.over && i > this.state.dragging
                                         })}
                                         title={this.state.arranging
                                             ? "Drag to a new place, or use the buttons"
                                             : entry.off
                                                 ? `${section.bars} bars. Turned off: it is not played. Turn it on with the pencil above.`
                                                 : `${section.bars} bars. The change lands on the next bar.`}
                                         draggable={this.state.arranging}
                                         onDragStart={(e) => {
                                             e.dataTransfer.effectAllowed = "move";
                                             e.dataTransfer.setData("text/plain", section.name); // Some browsers will not drag without it.
                                             this.setState({dragging: i});
                                         }}
                                         onDragOver={(e) => {
                                             if (this.state.dragging == null) return;
                                             e.preventDefault();
                                             e.dataTransfer.dropEffect = "move";
                                             if (this.state.over !== i) this.setState({over: i});
                                         }}
                                         onDrop={(e) => {
                                             e.preventDefault();
                                             if (this.state.dragging != null) this.moveSection(this.state.dragging, i);
                                             this.setState({dragging: null, over: null});
                                         }}
                                         onDragEnd={() => this.setState({dragging: null, over: null})}
                                         onClick={(e) => {
                                             // The second click of a double click is not a choice: it may have
                                             // been meant for a button or a popup that the first click took away.
                                             if (e.detail > 1) return;

                                             // While the sections show their tools, a click that misses an icon
                                             // by a little is not a choice either: only the name's side of the
                                             // row chooses the section.
                                             if (this.state.arranging || this.state.changing) {
                                                 const tools = e.currentTarget.querySelector(".section-bars, .section-tools");
                                                 if (tools && e.clientX >= tools.getBoundingClientRect().left - 4) return;
                                             }
                                             this.chooseSection(i);
                                         }}>
                                        <span className="section-name">{section.name}</span>
                                        {/* The length in bars, or where it has got to. Not while arranging. */}
                                        {!this.state.arranging && (i === current
                                            ? <span className="section-bars" ref={this.positionRef}/>
                                            : <span className="section-bars">{section.bars}</span>
                                        )}
                                        {!this.state.arranging && !this.state.changing &&
                                        <React.Fragment>
                                            <span className={classNames("section-visuals-button", {some: engine.getVisuals(url, entry.source).length > 0})}
                                                  title="Choose the visuals for this section" role="button"
                                                  onClick={(e) => {
                                                      e.stopPropagation();
                                                      this.setState({visualsFor: entry.source});
                                                  }}>
                                                <TelevisionIcon style={{width: "15px", height: "15px"}}/>
                                            </span>
                                        </React.Fragment>
                                        }
                                        {this.state.arranging &&
                                        <span className="section-tools" onClick={(e) => e.stopPropagation()}>
                                            <span role="button" title="Move to the top" className={classNames({off: i === 0})}
                                                  onClick={() => this.moveSection(i, 0)}>
                                                <ToTopIcon style={{width: "15px", height: "15px"}}/>
                                            </span>
                                            <span role="button" title="Move up" className={classNames({off: i === 0})}
                                                  onClick={() => this.moveSection(i, i - 1)}>
                                                <ArrowUpIcon style={{width: "17px", height: "17px"}}/>
                                            </span>
                                            <span role="button" title="Move down" className={classNames({off: i === entries.length - 1})}
                                                  onClick={() => this.moveSection(i, i + 1)}>
                                                <ArrowDownIcon style={{width: "17px", height: "17px"}}/>
                                            </span>
                                            <span role="button" title="Move to the bottom" className={classNames({off: i === entries.length - 1})}
                                                  onClick={() => this.moveSection(i, entries.length - 1)}>
                                                <ToBottomIcon style={{width: "15px", height: "15px"}}/>
                                            </span>
                                        </span>
                                        }
                                        {this.state.changing &&
                                        <span className="section-tools spaced" onClick={(e) => e.stopPropagation()}>
                                            <span role="button" aria-pressed={!entry.off}
                                                  title={entry.off ? "Turned off: it is not played. Click to turn it on."
                                                      : "Turned on. Click to turn it off: it keeps its place but is not played."}
                                                  className={classNames({off: onlyOn})}
                                                  onClick={() => this.setSectionOff(entry, !entry.off)}>
                                                {entry.off
                                                    ? <OffIcon style={{width: "15px", height: "15px"}}/>
                                                    : <OnIcon style={{width: "15px", height: "15px"}}/>}
                                            </span>
                                            <span role="button" title="Edit this section: its notes, its length and which sounds play in it"
                                                  onClick={() => this.editSection(entry)}>
                                                <EditIcon style={{width: "14px", height: "14px"}}/>
                                            </span>
                                            <span role="button" title="Play this section again after itself"
                                                  onClick={() => this.addSection(entry.source, i + 1)}>
                                                <CopyIcon style={{width: "14px", height: "14px"}}/>
                                            </span>
                                            <span role="button" title="Take this section out" className={classNames({off: entries.length === 1 || onlyOn})}
                                                  onClick={() => this.setState({removing: entry.id})}>
                                                <CloseIcon style={{width: "15px", height: "15px"}}/>
                                            </span>
                                        </span>
                                        }
                                    </div>
                                );
                            })}
                        </div>
                        {this.state.changing &&
                        <select className="add-section" value="" title="Add a section to the end"
                                onChange={(e) => {
                                    if (e.target.value === "new") this.newSection();
                                    else if (e.target.value.startsWith("made")) this.addSection(e.target.value, entries.length);
                                    else this.addSection(Number(e.target.value), entries.length);
                                }}>
                            <option value="" disabled>Add a section…</option>
                            <option value="new">A new, empty section</option>
                            {/* Sections the listener made or changed and has since taken out of the order. */}
                            {this.sparedSections(url, entries).length > 0 &&
                            <optgroup label="Yours, not in use">
                                {this.sparedSections(url, entries).map((spec) =>
                                    <option key={spec.id} value={spec.id}>{spec.name} ({spec.bars})</option>
                                )}
                            </optgroup>
                            }
                            <optgroup label="The track's own">
                                {piece.sections.map((section, source) =>
                                    <option key={source} value={source}>
                                        {section.name} ({section.bars}){entries.some((entry) => entry.source === source) ? "" : " \u2014 not in use"}
                                    </option>
                                )}
                            </optgroup>
                        </select>
                        }
                    </div>
                    <div className="middle">
                    <div className="panel sounds-panel" ref={this.soundsRef}>
                        <div className="panel-head">
                            <span className="panel-title">Sounds</span>
                            <span className="hint">A double click puts a dial back.</span>
                            <div className="arrange noselect" role="button" tabIndex={0}
                                 title="Add a sound: from another track, or a synth of your own"
                                 onClick={() => this.setState({addingSound: true})}
                                 onKeyDown={(e) => {
                                     if (e.key === "Enter") this.setState({addingSound: true});
                                 }}>
                                <AddIcon style={{width: "16px", height: "16px"}}/>
                            </div>
                            {/* Always there, so that the row keeps its height; seen only while a sound is open. */}
                            <div className="arrange second noselect" role="button"
                                 tabIndex={open.some((def) => sounds[def] && engine.hasMix(piece, def)) ? 0 : -1}
                                 style={{visibility: open.some((def) => sounds[def] && engine.hasMix(piece, def)) ? undefined : "hidden", marginRight: 0}}
                                 title="Put every sound away. Their dials stay as they are."
                                 onClick={() => this.closeSounds()}
                                 onKeyDown={(e) => {
                                     if (e.key === "Enter") this.closeSounds();
                                 }}>
                                <MinimizeIcon style={{width: "16px", height: "16px"}}/>
                            </div>
                        </div>
                        <div className="open-sounds" ref={this.setOpenSounds} onScroll={this.fadeEdges}>
                            {open.length === 0 &&
                            <div className="none-open">Choose a sound below to open its dials.</div>
                            }
                            {open.filter((def) => sounds[def] && engine.hasMix(piece, def)).map((def) => {
                                const [, title, sliders] = sounds[def];
                                const mix = engine.getMix(url, def);
                                const taken = engine.soundOf(url, def); // Set if it was added from another track.
                                return (
                                    <div key={def} className="sound" data-sound={def}>
                                        <div className="sound-head noselect">
                                            <i className="sound-light" title="Lights when this sound plays"
                                               ref={(element) => this.lightRefs[def] = element}/>
                                            <span className="sound-title">{title}</span>
                                            {taken && !engine.soundFailed(url, taken.id) &&
                                            <span className="sound-from" title={taken.uploaded ? "This sound is a synth that was uploaded" : "This sound was added from another track"}>
                                                {taken.uploaded || !taken.track ? "uploaded" : `from ${taken.track.title}`}
                                            </span>
                                            }
                                            {taken && engine.soundFailed(url, taken.id) &&
                                            <span className="sound-from failed" title="Its synth could not be fetched, or the engine refused it. It plays nothing.">could not be loaded</span>
                                            }
                                            {taken &&
                                            <div className="sound-reset sound-remove" role="button" tabIndex={0}
                                                 title="Take this sound out of the track, with its notes. Undo brings it back."
                                                 onClick={() => this.removeSound(taken.id)}
                                                 onKeyDown={(e) => {
                                                     if (e.key === "Enter") this.removeSound(taken.id);
                                                 }}>
                                                <RemoveIcon style={{width: "16px", height: "16px"}}/>
                                            </div>
                                            }
                                            {changed(def) > 0 &&
                                            <div className={classNames("sound-reset", {after: !!taken})} title="Put every dial of this sound back as the track was made"
                                                 role="button" tabIndex={0}
                                                 onClick={() => engine.resetSound(url, def)}
                                                 onKeyDown={(e) => {
                                                     if (e.key === "Enter") engine.resetSound(url, def);
                                                 }}>
                                                <RestoreIcon style={{width: "16px", height: "16px"}}/>
                                            </div>
                                            }
                                            <div className="sound-close" title="Put this sound away. Its dials stay as they are."
                                                 role="button" tabIndex={0}
                                                 onClick={() => this.toggleSound(def)}
                                                 onKeyDown={(e) => this.handleSoundKey(e, def)}>
                                                <CloseIcon style={{width: "16px", height: "16px"}}/>
                                            </div>
                                        </div>
                                        <div className="knobs noselect">
                                            {/* Every sound that plays notes has a volume and a pan; then come its own dials. */}
                                            {engine.hasMix(piece, def) &&
                                            <div className="knobs mix-knobs">
                                                <Knob label="vol" small size={28} min={0} max={2} value={mix.level} rest={1}
                                                      text={`${Math.round(mix.level * 100)}%`}
                                                      title="How loud this sound is. 100% is as the track was written."
                                                      onChange={(to) => this.setMix(def, {level: to})}
                                                      onReset={() => this.setMix(def, {level: 1})}/>
                                                <Knob label="pan" small size={28} min={-1} max={1} value={mix.pan} rest={0}
                                                      text={this.formatPan(mix.pan)}
                                                      title="Where this sound sits between left and right"
                                                      onChange={(to) => this.setMix(def, {pan: Math.abs(to) < 0.03 ? 0 : to})}
                                                      onReset={() => this.setMix(def, {pan: 0})}/>
                                                {engine.hasSends(piece) &&
                                                <React.Fragment>
                                                    <Knob label="dly" small size={28} min={0} max={1} rest={0}
                                                          value={engine.getSends(url, def).echo}
                                                          text={`${Math.round(engine.getSends(url, def).echo * 100)}%`}
                                                          title="How much of this sound is sent to the delay"
                                                          onChange={(to) => this.setSends(def, {echo: to})}
                                                          onReset={() => this.setSends(def, {echo: 0})}/>
                                                    <Knob label="rev" small size={28} min={0} max={1} rest={0}
                                                          value={engine.getSends(url, def).verb}
                                                          text={`${Math.round(engine.getSends(url, def).verb * 100)}%`}
                                                          title="How much of this sound is sent to the reverb"
                                                          onChange={(to) => this.setSends(def, {verb: to})}
                                                          onReset={() => this.setSends(def, {verb: 0})}/>
                                                </React.Fragment>
                                                }
                                            </div>
                                            }
                                            {/* A dial that shifts a value each note carries, such as the pitch of a
                                                hook: every note moves by the same amount, and the phrase is kept. */}
                                            {engine.getShifts(piece, def).map((shift) => {
                                                const value = engine.getShift(url, def, shift.control);
                                                return (
                                                    <Knob key={`shift-${shift.control}`} label={shift.control}
                                                          min={shift.min} max={shift.max} value={value} rest={0}
                                                          text={this.formatShift(shift, value)}
                                                          title={`${shift.help ? shift.help + " " : ""}Each note has its own ${shift.control}: this moves them all by the same amount.`}
                                                          onChange={(to) => this.setShift(def, shift.control, to)}
                                                          onReset={() => this.setShift(def, shift.control, 0)}/>
                                                );
                                            })}
                                            {sliders.map(([control, min, max]) => {
                                                const value = engine.getControl(url, def, control);
                                                const preset = engine.getPreset(url, def, control);
                                                return (
                                                    <Knob key={control} label={control} min={min} max={max}
                                                          value={value != null ? value : null}
                                                          {...this.presetProps(value, preset, min, max)}
                                                          onChange={(to) => this.setControl(def, control, to)}
                                                          onReset={() => this.clearControl(def, control)}/>
                                                );
                                            })}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                        {/* The sounds that are not open. */}
                        <div className="closed-sounds noselect">
                            {piece.controls.filter(([def]) => !open.includes(def) && engine.hasMix(piece, def)).map(([def, title]) =>
                                <div key={def} className="sound-chip" data-sound={def} title="Open this sound's dials"
                                     role="button" tabIndex={0}
                                     onClick={() => this.toggleSound(def)}
                                     onKeyDown={(e) => this.handleSoundKey(e, def)}>
                                    <i className="sound-light" ref={(element) => this.lightRefs[def] = element}/>
                                    <span className="sound-title">{title}</span>
                                    {changed(def) > 0 &&
                                    <span className="sound-changed" title="Dials that have been turned">{changed(def)}</span>
                                    }
                                </div>
                            )}
                        </div>
                    </div>
                    {engine.hasPads(piece) &&
                    <div className="panel pads-panel">
                        <div className="panel-head">
                            <span className="panel-title">Pads</span>
                            <span className="hint">Hold a pad, or its number key. With shift it stays on.</span>
                        </div>
                        <Pads active={heard}/>
                    </div>
                    }
                    </div>
                    <div className="panel lead">
                        <div className="panel-head">
                            <span className="panel-title">Tempo</span>
                        </div>
                        <div className="knobs noselect">
                            <Knob label="Tempo" size={104}
                                  title="How fast the track plays. The notes keep their own lengths."
                                  min={piece.bpm * SLOWEST} max={piece.bpm * FASTEST} value={tempo} rest={piece.bpm}
                                  text={`${tempo.toFixed(1)} BPM`}
                                  onChange={(to) => this.setTempo(to)}
                                  onReset={() => this.setTempo(piece.bpm)}/>
                        </div>
                        {/* How loud the delay and the reverb are. Each sound has its own dials for how much of it is sent. */}
                        {engine.hasSends(piece) &&
                        <React.Fragment>
                            <div className="panel-head effects-head">
                                <span className="panel-title">Effects</span>
                                <div className="effects-settings-button noselect" role="button" tabIndex={0}
                                     title="Set the delay and the reverb: the delay's time and repeats, the reverb's size, and more"
                                     onClick={() => this.setState({effectsOpen: true})}
                                     onKeyDown={(e) => {
                                         if (e.key === "Enter") this.setState({effectsOpen: true});
                                     }}>
                                    <SettingsIcon style={{width: "16px", height: "16px"}}/>
                                </div>
                            </div>
                            <div className="knobs effects-knobs noselect">
                                <Knob label="Delay" size={64} min={0} max={1} rest={1} value={engine.getSends(url).echo}
                                      text={`${Math.round(engine.getSends(url).echo * 100)}%`}
                                      title="How loud the delay is, for every sound that is sent to it. Each sound has a dial for how much of it is sent. The delay keeps time with the tempo."
                                      onChange={(to) => this.setSends(null, {echo: to})}
                                      onReset={() => this.setSends(null, {echo: 1})}/>
                                <Knob label="Reverb" size={64} min={0} max={1} rest={1} value={engine.getSends(url).verb}
                                      text={`${Math.round(engine.getSends(url).verb * 100)}%`}
                                      title="How loud the reverb is, for every sound that is sent to it. Each sound has a dial for how much of it is sent."
                                      onChange={(to) => this.setSends(null, {verb: to})}
                                      onReset={() => this.setSends(null, {verb: 1})}/>
                            </div>
                        </React.Fragment>
                        }
                        {/* What the track lists among its sounds but plays no notes of its own, such as a stage
                            that the whole mix goes through: its dials belong here, with the track's own. */}
                        {piece.controls.filter(([def]) => !engine.hasMix(piece, def)).map(([def, title, sliders]) =>
                        <React.Fragment key={def}>
                            <div className="panel-head effects-head">
                                <span className="panel-title">{title}</span>
                                {/* Always there, so that the row keeps its height; seen only once a dial is turned. */}
                                {
                                <div className="effects-settings-button noselect" role="button"
                                     tabIndex={changed(def) > 0 ? 0 : -1}
                                     style={{visibility: changed(def) > 0 ? undefined : "hidden"}}
                                     title="Put these dials back as the track was made"
                                     onClick={() => engine.resetSound(url, def)}
                                     onKeyDown={(e) => {
                                         if (e.key === "Enter") engine.resetSound(url, def);
                                     }}>
                                    <RestoreIcon style={{width: "16px", height: "16px"}}/>
                                </div>
                                }
                            </div>
                            <div className="knobs effects-knobs whole-knobs noselect">
                                {sliders.map(([control, min, max]) => {
                                    const value = engine.getControl(url, def, control);
                                    const preset = engine.getPreset(url, def, control);
                                    return (
                                        <Knob key={control} label={control} size={64} min={min} max={max}
                                              value={value != null ? value : null}
                                              {...this.presetProps(value, preset, min, max)}
                                              onChange={(to) => this.setControl(def, control, to)}
                                              onReset={() => this.clearControl(def, control)}/>
                                    );
                                })}
                            </div>
                        </React.Fragment>
                        )}
                    </div>
                </div>
            </div>
        );
    }

    componentDidMount() {
        // The page works with the deck that this track is on, whichever that is (see desk.js).
        desk.focusOn(this.props.trackDetails.piece);
        this.off = engine.on(() => this.setState(({version}) => ({version: version + 1})));
        this.loadPiece();
        this.updatePageTracks();
        this.drawFrame();
    }

    componentDidUpdate(prevProps) {
        this.fadeEdges();
        this.glideSounds();

        // A step taken back may have taken away the section that is open in the editor, or the popup's subject.
        const {editing, piece} = this.state;
        if (editing && piece) {
            const entries = engine.getEntries(piece.url);
            if (!engine.getSpec(piece.url, editing.id) || !entries.some((entry) => entry.source === editing.id)) {
                this.forked = null;
                this.setState({editing: null});
            } else if (!entries.some((entry) => entry.id === editing.entry)) {
                this.setState({editing: {id: editing.id, entry: entries.find((entry) => entry.source === editing.id).id}});
            }
        }
        if (this.props.trackDetails.piece !== prevProps.trackDetails.piece) {
            desk.focusOn(this.props.trackDetails.piece);
            this.setState({piece: null, failed: false, visualsFor: null, arranging: false, changing: false, removing: null});
            this.loadPiece();
            this.updatePageTracks();
        } else if (this.props.authToken !== prevProps.authToken) {
            this.keepSettings();
        } else if (this.props.trackDetails.settings !== prevProps.trackDetails.settings && this.state.piece
            && JSON.stringify(this.props.trackDetails.settings) !== JSON.stringify(prevProps.trackDetails.settings)) {
            // The track's own settings have changed (a remix was published as it): start from them.
            this.keepSettings();
        }
    }

    componentWillUnmount() {
        desk.focusOn(null);
        if (this.stopWatching) this.stopWatching();
        this.off();
        cancelAnimationFrame(this.frame);
        this.props.onSetPageTracks([]);
    }

    loadPiece() {
        const url = this.props.trackDetails.piece;
        engine.fetchPiece(url).then((piece) => {
            if (this.props.trackDetails.piece !== url) return;
            this.setState({piece});
            this.keepSettings();
        }).catch((error) => {
            console.error(error);
            this.setState({failed: true});
        });
    }

    keepSettings() {
        // While logged in, what is changed about the track is fetched and then saved as it changes.
        const {piece, slug, settings} = this.props.trackDetails;
        loadSettings(piece, slug, this.props.authToken, settings);
        if (this.stopWatching) this.stopWatching();
        const {remix} = this.props.trackDetails;
        const stopSaving = watchSettings(piece, slug, () => this.props.authToken, !!(remix && remix.mine));
        const stopHistory = watchHistory(piece);
        this.stopWatching = () => {
            stopSaving();
            stopHistory();
        };
    }

    isActive() {
        // Whether this track is the one in the player.
        const {trackContext, trackDetails, playState} = this.props;
        return trackContext != null
            && trackContext.trackSlug === trackDetails.slug
            && playState !== PlayState.Initial
            && playState !== PlayState.Error
            && engine.piece != null
            && engine.piece.url === trackDetails.piece;
    }

    isHeard() {
        // Whether this track is the one the page's engine is playing or holding: in the player, or playing
        // on a deck of the mixer.
        if (this.isActive()) return true;
        const which = this.deckName();
        return which != null && desk.deck(which).playing;
    }

    deckName() {
        // The deck that this track is on in the mixer, playing or loaded and waiting, if it is on one.
        const url = this.props.trackDetails.piece;
        return ["a", "b"].find((which) => {
            const deck = desk.deck(which);
            const track = desk.tracks[which];
            return deck.setUpUrl === url && track && track.piece === url && (deck.playing || desk.cued[which]);
        }) || null;
    }

    getTrackContext() {
        const {trackDetails} = this.props;
        return {
            trackSlug: trackDetails.slug,
            title: trackDetails.title,
            piece: trackDetails.piece,
            settings: trackDetails.settings,
            time: trackDetails.time
        };
    }

    updatePageTracks() {
        this.props.onSetPageTracks([this.getTrackContext()]);
    }

    chooseSection(i, evenIfOff = false) {
        // A section that is turned off is not played, except from the editor, to hear it.
        const entry = engine.getEntries(this.state.piece.url)[i];
        if (!entry || (entry.off && !evenIfOff)) return;

        // A track that is on a deck is worked on there. Playing, it goes to the section on its next bar line.
        // Loaded and waiting beside a deck that is playing, the section is the one it will start on: it is
        // not started, which would cut off what is heard.
        const which = this.deckName();
        if (which && (desk.deck(which).playing || desk.anyPlaying())) {
            desk.deck(which).jump(i, evenIfOff);
            this.forceUpdate();
            return;
        }

        if (this.isActive() && this.props.playState === PlayState.Playing) {
            engine.jump(i, evenIfOff);
            return;
        }

        // Not playing: start the track from this section.
        if (this.props.playState === PlayState.Loading) return;
        const trackContext = this.getTrackContext();
        this.props.onLoadPlaylist([{...trackContext, isPlaying: false}]);
        this.props.onPlayTrack(trackContext, i);
    }

    setShift(def, control, value) {
        engine.setShift(this.state.piece.url, def, control, value);
        this.forceUpdate();
    }

    setControl(def, control, value) {
        engine.setControl(this.state.piece.url, def, control, value);
        this.forceUpdate();
    }

    clearControl(def, control) {
        engine.clearControl(this.state.piece.url, def, control);
        this.forceUpdate();
    }

    setMix(def, values) {
        engine.setMix(this.state.piece.url, def, values);
        this.forceUpdate();
    }

    setSends(def, sends) {
        engine.setSends(this.state.piece.url, def, sends);
        this.forceUpdate();
    }

    formatPan(pan) {
        const amount = Math.round(Math.abs(pan) * 100);
        return amount === 0 ? "C" : `${pan < 0 ? "L" : "R"}${amount}`;
    }

    editSection(entry) {
        // Open a section in the editor. One of the track's own is first copied, and the copy takes its
        // place in the order; the track's own stays as it was, to be added again.
        const url = this.state.piece.url;
        let id = entry.source;

        if (typeof id === "number") {
            const section = this.state.piece.sections[id];
            id = engine.makeSection(url, {name: section.name, bars: section.bars, base: id});
            this.forked = {id, source: entry.source};
            engine.setEntries(url, engine.getEntries(url).map((other) => (other.id === entry.id ? {...other, source: id} : other)));
        } else {
            this.forked = null;
        }

        this.setState({editing: {id, entry: entry.id}});
    }

    newSection() {
        const url = this.state.piece.url;
        const id = engine.makeSection(url, {name: "new section", bars: 4, base: null});
        const entry = engine.newEntry(id);
        engine.setEntries(url, engine.getEntries(url).concat(entry));
        this.forked = null;
        this.setState({editing: {id, entry: entry.id}});
    }

    closeEditor() {
        // A copy of one of the track's sections that was opened and left unchanged is given back.
        const url = this.state.piece.url;
        const {id, entry} = this.state.editing;
        const spec = engine.getSpec(url, id);

        if (this.forked && this.forked.id === id && spec) {
            const section = this.state.piece.sections[this.forked.source];
            const unchanged = spec.name === section.name && spec.bars === section.bars
                && spec.off.length === 0 && spec.removed.length === 0 && spec.added.length === 0;
            if (unchanged) {
                engine.setEntries(url, engine.getEntries(url).map((other) => (other.id === entry ? {...other, source: this.forked.source} : other)));
                engine.dropSection(url, id);
            }
        }

        this.forked = null;
        if (this.loopBefore != null) {
            // It was being heard from the editor: closing the editor stops it.
            if (engine.playing) this.props.onPause();
            engine.setLoop(this.loopBefore);
            this.loopBefore = null;
        }
        this.setState({editing: null});
    }

    hearSection(entryId) {
        // Play a section round and round, from the editor.
        const slot = engine.getEntries(this.state.piece.url).findIndex((entry) => entry.id === entryId);
        if (slot < 0) return;
        if (this.loopBefore == null) this.loopBefore = engine.loop;
        engine.setLoop(true);
        this.chooseSection(slot, true);
    }

    stopHearing() {
        // Stop the section that was being heard from the editor, and put the loop switch back as it was.
        this.props.onPause();
        if (this.loopBefore != null) {
            engine.setLoop(this.loopBefore);
            this.loopBefore = null;
        }
    }

    setSectionOff(entry, off) {
        // Turn a section off or on. Off, it keeps its place in the order but is never played.
        const url = this.state.piece.url;
        engine.setEntries(url, engine.getEntries(url).map((other) =>
            (other.id === entry.id ? {id: other.id, source: other.source, ...(off ? {off} : {})} : other)));
    }

    moveSection(from, to) {
        const entries = engine.getEntries(this.state.piece.url).slice();
        if (to < 0 || to >= entries.length || from === to) return;
        entries.splice(to, 0, entries.splice(from, 1)[0]);
        engine.setEntries(this.state.piece.url, entries);
    }

    addSection(source, at) {
        const entries = engine.getEntries(this.state.piece.url).slice();
        entries.splice(at, 0, engine.newEntry(source));
        engine.setEntries(this.state.piece.url, entries);
    }

    renderRemoving(url, entries) {
        // Asks before a section is taken out. Any section can be added again; one the listener made or
        // changed can be forgotten for good here, if it is not played anywhere else in the order.
        const at = entries.findIndex((entry) => entry.id === this.state.removing);
        const entry = entries[at];
        const close = () => this.setState({removing: null});
        const own = entry && typeof entry.source === "number";
        const elsewhere = entry && entries.some((other, i) => i !== at && other.source === entry.source);

        return (
            <Dialog open={entry != null} onClose={close} maxWidth="xs" fullWidth aria-labelledby="remove-section-title">
                <DialogTitle id="remove-section-title">
                    Take out {entry ? `\u201c${engine.getSection(url, entry.source).name}\u201d` : "this section"}?
                </DialogTitle>
                <DialogContent className="track-info">
                    <p>
                        The track will play on without it here.
                        {own || !elsewhere ? " It can be added again from \u201cAdd a section\u201d." : ""}
                        {!own && elsewhere ? " It is still played elsewhere in the order." : ""}
                        {!own && !elsewhere ? " This is a section you made or changed: it is kept for you unless you choose to forget it." : ""}
                    </p>
                </DialogContent>
                <DialogActions>
                    <Button onClick={close}>Cancel</Button>
                    {!own && !elsewhere &&
                    <Button onClick={() => {
                        if (at >= 0) {
                            engine.dropSection(url, entry.source);
                            this.removeSection(at);
                        }
                        close();
                    }}>
                        Take it out and forget it
                    </Button>
                    }
                    <Button color="primary" variant="contained" onClick={() => {
                        if (at >= 0) this.removeSection(at);
                        close();
                    }}>
                        Take it out
                    </Button>
                </DialogActions>
            </Dialog>
        );
    }

    sparedSections(url, entries) {
        // The sections the listener has made that are not in the order: they can be added again.
        return Object.values(engine.getMade(url).specs)
            .filter((spec) => !entries.some((entry) => entry.source === spec.id));
    }

    removeSection(at) {
        const entries = engine.getEntries(this.state.piece.url).slice();
        if (entries.length === 1) return;
        entries.splice(at, 1);
        engine.setEntries(this.state.piece.url, entries);
    }

    setTempo(bpm) {
        engine.setRate(this.state.piece.url, bpm / this.state.piece.bpm);
        this.forceUpdate();
    }

    openSounds() {
        // The sounds that are open on this track's page, in the order they were opened: all of them to begin with.
        // Kept by the engine, so it is the same on coming back.
        return engine.openSounds(this.state.piece.url);
    }

    toggleSound(def) {
        const open = this.openSounds();
        const at = open.indexOf(def);
        this.noteSounds();
        if (at >= 0) open.splice(at, 1); else open.push(def);
        this.forceUpdate();
    }

    removeSound(id) {
        this.noteSounds();
        engine.removeSound(this.state.piece.url, id);
    }

    closeSounds() {
        // Put every open sound away at once. Each can be opened again from its button below.
        this.noteSounds();
        this.openSounds().length = 0;
        this.forceUpdate();
    }

    // A sound that is opened grows out of its button, and one that is put away shrinks back into it; the
    // others glide to where that leaves them. Where each was is noted before the change, and after it each
    // is drawn as if still there and let go (the browser's own animation; nothing is laid out twice).
    soundPlaces = null;

    soundElements() {
        const root = this.soundsRef.current;
        return root ? [...root.querySelectorAll("[data-sound]")] : [];
    }

    noteSounds() {
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        this.soundPlaces = {};
        this.soundPanels = {};
        this.soundElements().forEach((element) => {
            this.soundPlaces[element.dataset.sound] = element.getBoundingClientRect();
            // A picture of each open panel, for the one that is put away to be seen shrinking (see shrinkSound).
            if (element.classList.contains("sound")) {
                const copy = element.cloneNode(true);
                const drawn = element.querySelectorAll("canvas");
                copy.querySelectorAll("canvas").forEach((canvas, i) => {
                    try {
                        canvas.getContext("2d").drawImage(drawn[i], 0, 0);
                    } catch (error) {
                        // It is drawn empty.
                    }
                });
                this.soundPanels[element.dataset.sound] = copy;
            }
        });
    }

    shrinkSound(copy, was, now) {
        // A panel that has been put away is gone from the page, so a picture of it, where it was, is what
        // shrinks into its button and fades. The picture lies over the page in a layer of its own, which
        // takes no clicks and is taken away when it is done.
        const root = this.soundsRef.current;
        if (!root || !copy) return;
        const layer = document.createElement("div");
        layer.className = "open-sounds"; // So that the picture is drawn as a panel is.
        layer.setAttribute("aria-hidden", "true");
        Object.assign(layer.style, {
            position: "fixed", inset: "0", display: "block", overflow: "visible", pointerEvents: "none",
            maskImage: "none", webkitMaskImage: "none", minHeight: "0", zIndex: "3",
        });
        Object.assign(copy.style, {
            position: "absolute", left: `${was.left}px`, top: `${was.top}px`, width: `${was.width}px`,
            height: `${was.height}px`, boxSizing: "border-box", margin: "0", overflow: "hidden",
        });
        layer.appendChild(copy);
        root.appendChild(layer);

        const animation = copy.animate([
            {transformOrigin: "top left", transform: "none", opacity: 1},
            {
                transformOrigin: "top left", opacity: 0,
                transform: `translate(${now.left - was.left}px, ${now.top - was.top}px) scale(${now.width / was.width}, ${now.height / was.height})`,
            },
        ], {duration: 240, easing: "cubic-bezier(0.4, 0, 0.6, 1)", fill: "forwards"});
        const done = () => layer.remove();
        animation.onfinish = done;
        animation.oncancel = done;
    }

    glideSounds() {
        const places = this.soundPlaces;
        if (!places) return;
        const panels = this.soundPanels || {};
        this.soundPlaces = null;
        this.soundPanels = null;

        this.soundElements().forEach((element) => {
            const was = places[element.dataset.sound];
            const now = element.getBoundingClientRect();
            if (!was || !now.width || !now.height || !element.animate) return;
            const [dx, dy] = [was.left - now.left, was.top - now.top];
            const [sx, sy] = [was.width / now.width, was.height / now.height];
            if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) return;

            // A sound that was put away: its panel is seen shrinking into its button, which fades in where
            // it is. The button is never drawn at the panel's size, which would show its name very large.
            if (element.classList.contains("sound-chip") && panels[element.dataset.sound]) {
                this.shrinkSound(panels[element.dataset.sound], was, now);
                element.animate([{opacity: 0}, {opacity: 0, offset: 0.5}, {opacity: 1}], {duration: 240, easing: "linear"});
                return;
            }

            // A panel grows out of its button, and whatever else has moved glides to its new place.
            element.animate([
                {transformOrigin: "top left", transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`},
                {transformOrigin: "top left", transform: "none"},
            ], {duration: 220, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)"});
        });
    }

    handleSoundKey(e, def) {
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            this.toggleSound(def);
        }
    }

    formatShift(shift, value) {
        const text = (value > 0 ? "+" : "") + value.toFixed(1);
        return shift.unit === "semitones" ? `${text} st` : text;
    }

    // What a sound's dial shows: its value once turned, and until then where the track was made with it, which
    // is also where a turn starts from. A track made with a value beyond the dial's range has a dial that
    // reaches it, so that a small turn is a small change. Where the track's value is not known the dial shows
    // none and rests in the middle.
    presetProps(value, preset, min, max) {
        if (preset == null) {
            return value != null ? {text: this.formatValue(value)} : {text: "\u2014", title: "Not turned: plays as the track was written"};
        }
        const range = {min: Math.min(min, preset), max: Math.max(max, preset), rest: preset};
        if (value != null) return {...range, text: this.formatValue(value)};
        return {...range, text: this.formatValue(preset), title: "As the track was written"};
    }

    formatValue(value) {
        const size = Math.abs(value);
        return size >= 1000 ? value.toFixed(0) : size >= 100 ? value.toFixed(0) : size >= 10 ? value.toFixed(1) : size >= 0.1 || size === 0 ? value.toFixed(2) : value.toFixed(3);
    }

    drawFrame() {
        this.frame = requestAnimationFrame(() => this.drawFrame());

        const {piece} = this.state;
        if (!piece) return;

        const isActive = this.isActive();
        const heard = this.isHeard();

        // Where it is in the section.
        const element = this.positionRef.current;
        if (element) {
            const position = isActive || this.deckName() != null ? engine.position() : null;
            const text = position ? (engine.playing ? `${position.bar} / ${position.bars}` : `${position.bars}`) : element.textContent;
            if (element.textContent !== text) element.textContent = text;
        }

        // A light on each sound while a note of it is sounding.
        Object.keys(this.lightRefs).forEach((def) => {
            const light = this.lightRefs[def];
            if (light) light.classList.toggle("on", heard && engine.playing && (engine.sounding[def] || 0) > 0);
        });
    }
}

const mapReduxStateToProps = (state) => ({
    trackContext: state.track.trackContext,
    playState: state.track.playState,
    authToken: state.identity.authToken,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onPlayTrack: (trackContext, section) => dispatch(playTrack(trackContext, section)),
    onPause: () => dispatch(pause()),
    onLoadPlaylist: (playlist) => dispatch(loadPlaylist(playlist)),
    onSetPageTracks: (tracks) => dispatch(setPageTracks(tracks)),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(Instrument);
