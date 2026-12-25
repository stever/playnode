import React, {Suspense} from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link} from "react-router-dom";
import axios from "axios";
import Button from "@material-ui/core/Button";
import ContentContainer from "./ContentContainer";
import NotFound from "./NotFound";
import Choice from "./Choice";
import {sizeOf} from "./AdminThemes";
import {watch} from "../unsaved";
import {changed, clearDraft, formatColour, hexOf, paletteFrom, parseColour, showDraft, wear} from "../siteTheme";

// The code editor is fetched when a theme is opened, not with the rest of the site.
const HtmlEditor = React.lazy(() => import("./HtmlEditor"));

// The colours of a theme: the variables of the default theme (static/theme/theme.css), with what each is.
const COLOURS = [
    ["Text", [
        ["text", "Text"],
        ["text-strong", "Headings and strong words"],
        ["text-dim", "Quiet words"],
        ["icon", "Icons"],
        ["inactive", "What is switched off"],
        ["link", "Links"],
        ["link-visited", "Links that were followed, or are under the pointer"],
        ["accent", "What is playing or switched on"],
        ["favourite", "Stars"],
        ["outline", "The edge round headings that lie over the visuals"],
    ]],
    ["Surfaces", [
        ["page", "The page"],
        ["panel", "Panels"],
        ["panel-clear", "Panels that let the visuals show"],
        ["panel-solid", "Solid panels"],
        ["panel-alt", "Every second row of a list"],
        ["raised", "Buttons, and the empty part of a meter"],
        ["table-head", "The headings of a table"],
        ["bar", "The player bar"],
        ["header-top", "The header's glass, at its top"],
        ["header-bottom", "The header's glass, where it clears"],
        ["scroll-thumb", "The scrollbar"],
    ]],
    ["Lines", [
        ["line", "Edges"],
        ["line-strong", "Strong edges"],
        ["rule", "Rules between things"],
    ]],
    ["Dialogs and buttons", [
        ["dialog", "Dialogs"],
        ["button", "Buttons"],
        ["button-hover", "Buttons under the pointer"],
        ["button-text", "The words on buttons"],
    ]],
];

// Fonts that need no file: each is a list, and the first that a visitor's device has is used.
const SYSTEM_FONTS = [
    ["System sans-serif", 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'],
    ["System serif", 'Georgia, "Times New Roman", serif'],
    ["System monospace", 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'],
    ["Rounded", 'ui-rounded, "Hiragino Maru Gothic ProN", Quicksand, Nunito, sans-serif'],
    ["Humanist", 'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", sans-serif'],
    ["Verdana", 'Verdana, Geneva, "DejaVu Sans", sans-serif'],
];

const FONT_ROLES = [
    ["body", "Most text and headings", "sans-serif"],
    ["mono", "Track names, times and sections", "monospace"],
    ["label", "Small headings", "sans-serif"],
];

const FONT_FILE = /\.(woff2|woff|ttf|otf)$/i;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg)$/i;

// A file's name as a theme keeps it: plain letters, in the folder for its kind.
function fileName(file) {
    const clean = file.name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "") || "file";
    return FONT_FILE.test(clean) ? `fonts/${clean}` : clean;
}

// What a font file's name says of the font: "oxanium-latin-600-normal.woff2" is Oxanium at 600.
function faceOf(name) {
    const words = name.replace(/^.*\//, "").replace(FONT_FILE, "").split(/[-_ ]+/).filter(Boolean);
    const face = {family: "", weight: 400, style: "normal", file: name};
    const family = [];
    let named = true;
    words.forEach((word) => {
        const lower = word.toLowerCase();
        if (/^[1-9]00$/.test(word)) face.weight = Number(word);
        else if (lower === "bold") face.weight = 700;
        else if (lower === "italic") face.style = "italic";
        else if (["latin", "normal", "regular", "variable", "ext", "webfont"].includes(lower)) named = named && family.length === 0;
        else if (named && family.length < 3) { family.push(word[0].toUpperCase() + word.slice(1)); return; }
        named = family.length === 0;
    });
    face.family = family.join(" ").replace(/[^A-Za-z0-9 _-]/g, "") || "Font";
    return face;
}

// One colour: a patch that opens the browser's own chooser, the colour as it is written, and how solid it is.
class ColourField extends React.Component {

    static propTypes = {
        label: PropTypes.string.isRequired,
        value: PropTypes.string.isRequired,
        onChange: PropTypes.func.isRequired,
    };

    state = {typing: null}; // What is in the box while it is being typed in, which need not be a colour yet.

    componentDidUpdate(prevProps) {
        // Changed from elsewhere (a whole set of colours made, or put back): what was typed no longer stands.
        const typed = parseColour(this.state.typing);
        if (prevProps.value !== this.props.value && this.state.typing != null && document.activeElement !== this.box.current &&
            !(typed && hexOf(typed) === hexOf(parseColour(this.props.value) || {r: 0, g: 0, b: 0}))) {
            this.setState({typing: null});
        }
    }

    box = React.createRef();

    render() {
        const {label, value, onChange} = this.props;
        const colour = parseColour(value) || {r: 0, g: 0, b: 0, a: 1};
        const set = (changed) => onChange(formatColour({...colour, ...changed}));
        return (
            <div className="colour-field">
                <span className="colour-name">{label}</span>
                <label className="colour-patch" title="Choose a colour">
                    <span style={{backgroundColor: value}}/>
                    <input type="color" value={hexOf(colour)} aria-label={label}
                           onChange={(e) => set(parseColour(e.target.value) ? {...parseColour(e.target.value), a: colour.a} : {})}/>
                </label>
                {/* A colour is taken as it is typed once it is whole ("#rrggbb" or "rgba(...)"), and a short one
                    ("#rgb") when the box is left; until then what is typed is left alone. */}
                <input type="text" className="colour-text" ref={this.box} spellCheck={false} aria-label={`${label}, as it is written`}
                       value={this.state.typing != null ? this.state.typing : hexOf(colour)}
                       onChange={(e) => {
                           const text = e.target.value;
                           this.setState({typing: text});
                           const typed = parseColour(text);
                           if (/^\s*#[0-9a-f]{6}\s*$/i.test(text)) onChange(formatColour({...typed, a: colour.a}));
                           else if (typed && /^\s*rgb/i.test(text)) onChange(formatColour(typed));
                       }}
                       onBlur={() => {
                           const typed = parseColour(this.state.typing);
                           if (typed && /^\s*#[0-9a-f]{3}\s*$/i.test(this.state.typing)) onChange(formatColour({...typed, a: colour.a}));
                           this.setState({typing: null});
                       }}/>
                <input type="number" className="colour-solid" min={0} max={100} step={1} title="How solid it is: 100 lets nothing show through"
                       aria-label={`${label}: how solid, as a percentage`} value={Math.round(colour.a * 100)}
                       onChange={(e) => set({a: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100})}/>
                <span className="colour-unit">%</span>
            </div>
        );
    }
}

// For the site's admin: the theme builder. A theme is its settings (colours, fonts, backdrop, logo,
// corners and CSS of its own) and its files. While this page is open the whole site wears the theme as it
// is being changed, so that every change is seen at once on the real thing; nothing is kept, and no
// visitor sees it, until it is saved.
class ThemeBuilder extends React.Component {

    static propTypes = {
        themeKey: PropTypes.string.isRequired,
        authToken: PropTypes.string, // Redux identity state - may be null
    };

    state = {
        theme: null, // As the server has it: {key, name, settings, files, inUse, limits}.
        name: "",
        settings: null, // As it is being changed.
        files: [],
        palette: null, // {page, accent}: the two colours a whole set is made from.
        missing: false,
        saving: false,
        saved: false,
        uploading: false,
        failed: null,
    };

    upload = React.createRef();
    shown = null; // The settings that are on the page.
    asked = 0;

    render() {
        if (this.state.missing) return <NotFound/>;
        const {theme, name, settings, files} = this.state;
        if (!theme) return <div/>;

        const changed = name !== theme.name || JSON.stringify(settings) !== JSON.stringify(theme.settings);
        const busy = this.state.saving || this.state.uploading;
        const images = files.filter((file) => file.kind === "image");
        const fonts = files.filter((file) => file.kind === "font");
        const families = Array.from(new Set(settings.faces.map((face) => face.family).filter(Boolean)));
        const palette = this.state.palette || {page: settings.colors.page, accent: settings.colors.accent};
        const fileOptions = (list, none) => [{value: "", label: none}, ...list.map((file) => ({value: file.name, label: file.name}))];
        const number = (value, least, most, onChange, label) => (
            <input type="number" className="theme-number" min={least} max={most} value={value} aria-label={label}
                   onChange={(e) => onChange(Math.max(least, Math.min(most, Math.round(Number(e.target.value)) || least)))}/>
        );

        const actions = (
            <span className="account-end">
                {/* Always there, so that nothing moves when it shows. */}
                <span className="admin-saved" style={{visibility: this.state.saved && !changed ? undefined : "hidden"}}>Saved</span>
                <Button variant="outlined" color="primary" disabled={!changed || busy} onClick={() => this.putBack()}>Put back</Button>
                <Button variant="contained" color="primary" disabled={!changed || busy || !name.trim()} onClick={() => this.save()}>Save</Button>
            </span>
        );

        return (
            <ContentContainer>
                <div className="page account admin theme-builder">
                    <div className="account-top">
                        <h1>Theme builder</h1>
                        <span className="account-end">
                            <Button component={Link} to="/admin/themes" variant="outlined" color="primary">Themes</Button>
                            {theme.inUse
                                ? <span className="theme-in-use" title="This is the theme that visitors see. A change shows to them when it is saved.">In use</span>
                                : <Button variant="outlined" color="primary" disabled={busy || changed}
                                          title={changed ? "Save the theme first" : "Make this the theme that visitors see"}
                                          onClick={() => this.use()}>Use this theme</Button>}
                        </span>
                    </div>
                    <p className="note">
                        The whole site is shown in this theme while this page is open, so each change is seen at once.
                        {theme.inUse ? " Visitors see a change when it is saved." : " Visitors do not see this theme unless it is put in use."}
                    </p>
                    <div className="theme-actions">{actions}</div>
                    {this.state.failed && <p className="failed">{this.state.failed}</p>}

                    <div className="account-columns">
                        <div className="account-column">
                            <div className="cards">
                                <div className="card track-info">
                                    <h2>Name</h2>
                                    <div className="remix-title">
                                        <input type="text" maxLength={60} value={name} aria-label="The theme's name"
                                               onChange={(e) => this.setState({name: e.target.value, saved: false})}/>
                                    </div>
                                </div>

                                <div className="card track-info">
                                    <h2>Start from two colours</h2>
                                    <ColourField label="The page" value={palette.page} onChange={(page) => this.setState({palette: {...palette, page}})}/>
                                    <ColourField label="What stands out" value={palette.accent} onChange={(accent) => this.setState({palette: {...palette, accent}})}/>
                                    <div className="theme-line">
                                        <Button size="small" variant="outlined" color="primary" onClick={() => this.fill(palette)}>Make the colours from these</Button>
                                    </div>
                                    <p className="note">Works out every colour below from the two, for a dark page or a light one. Each can then be changed by itself.</p>
                                </div>

                                {COLOURS.map(([group, colours]) => (
                                    <div key={group} className="card track-info">
                                        <h2>{group}</h2>
                                        {colours.map(([key, label]) => (
                                            <ColourField key={key} label={label} value={settings.colors[key]}
                                                         onChange={(value) => this.change({colors: {...settings.colors, [key]: value}})}/>
                                        ))}
                                        {group === "Text" && (
                                            <div className="theme-line">
                                                <span className="colour-name">The browser's own parts (scrollbars, boxes to type in)</span>
                                                <Choice value={settings.scheme} ariaLabel="Whether the browser's own parts are drawn for a dark page or a light one"
                                                        options={[{value: "dark", label: "For a dark page"}, {value: "light", label: "For a light page"}]}
                                                        onChange={(scheme) => this.change({scheme})}/>
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="account-column">
                            <div className="cards">
                                <div className="card track-info theme-sample">
                                    <h2>Sample</h2>
                                    <p>Text as it is read, with <b>strong words</b>, <span className="dim">quiet words</span>, <a href="#sample" onClick={(e) => e.preventDefault()}>a link</a> and
                                        a <span className="starred">★</span> star. <span className="playing">Playing</span></p>
                                    <p className="mono">landslip &nbsp; 139 BPM &nbsp; 05:12</p>
                                    <div className="sample-table">
                                        <div className="head">Small heading</div>
                                        <div>One row of a list</div>
                                        <div className="alt">Every second row</div>
                                        <div>One row of a list</div>
                                    </div>
                                    <div className="theme-line">
                                        <Button variant="contained" color="primary">Button</Button>
                                        <Button variant="outlined" color="primary">Outline</Button>
                                        <Button variant="contained" color="primary" disabled>Off</Button>
                                    </div>
                                </div>

                                <div className="card track-info">
                                    <h2>Fonts</h2>
                                    {FONT_ROLES.map(([role, label, kind]) => {
                                        const options = [
                                            ...families.map((family) => ({value: `"${family}", ${kind}`, label: family})),
                                            ...SYSTEM_FONTS.map(([system, value]) => ({value, label: system})),
                                        ];
                                        if (!options.some((option) => option.value === settings.fonts[role])) {
                                            options.push({value: settings.fonts[role], label: "As written below"});
                                        }
                                        return (
                                            <div key={role} className="theme-font">
                                                <div className="theme-line">
                                                    <span className="colour-name">{label}</span>
                                                    <Choice value={settings.fonts[role]} options={options} ariaLabel={`The font for: ${label}`}
                                                            onChange={(value) => this.change({fonts: {...settings.fonts, [role]: value}})}/>
                                                </div>
                                                <input type="text" className="theme-text" spellCheck={false} maxLength={200} value={settings.fonts[role]}
                                                       aria-label={`${label}: the fonts by name, the first that is found is used`}
                                                       onChange={(e) => this.change({fonts: {...settings.fonts, [role]: e.target.value}})}/>
                                            </div>
                                        );
                                    })}
                                    <h2 className="theme-sub">Fonts of the theme's own</h2>
                                    {settings.faces.length === 0 && <p className="note">None. Add a font file (WOFF2 is best) to use a font that visitors need not have.</p>}
                                    {settings.faces.map((face, i) => {
                                        const set = (part) => this.change({faces: settings.faces.map((other, j) => j === i ? {...face, ...part} : other)});
                                        return (
                                            <div key={i} className="theme-face">
                                                <input type="text" className="theme-text" maxLength={60} value={face.family} aria-label="The font's name"
                                                       title="The name the font is chosen by. Files with one name are one font in several weights."
                                                       onChange={(e) => set({family: e.target.value})}/>
                                                <Choice value={face.weight} ariaLabel="The weight it is used for"
                                                        title="The weight this file is used for: 400 is normal text, 700 is bold. It need not be the file's own."
                                                        options={[100, 200, 300, 400, 500, 600, 700, 800, 900].map((weight) => ({value: weight, label: String(weight)}))}
                                                        onChange={(weight) => set({weight})}/>
                                                <Choice value={face.style} ariaLabel="Upright or italic"
                                                        options={[{value: "normal", label: "Upright"}, {value: "italic", label: "Italic"}]}
                                                        onChange={(style) => set({style})}/>
                                                <Choice value={face.file} ariaLabel="The font file" className="theme-face-file"
                                                        options={fonts.some((file) => file.name === face.file) ? fonts.map((file) => ({value: file.name, label: file.name}))
                                                            : [{value: face.file, label: `${face.file} (missing)`}, ...fonts.map((file) => ({value: file.name, label: file.name}))]}
                                                        onChange={(file) => set({file})}/>
                                                <button className="theme-x" title="Take this font out" aria-label={`Take out ${face.family} ${face.weight}`}
                                                        onClick={() => this.change({faces: settings.faces.filter((other, j) => j !== i)})}>×</button>
                                            </div>
                                        );
                                    })}
                                    <div className="theme-line">
                                        <Button size="small" variant="outlined" color="primary" disabled={busy}
                                                onClick={() => this.choose(".woff2,.woff,.ttf,.otf", true, (names) => this.addFaces(names))}>Add font files</Button>
                                    </div>
                                </div>

                                <div className="card track-info">
                                    <h2>Backdrop</h2>
                                    <div className="theme-line">
                                        <span className="colour-name">A picture behind the page</span>
                                        <Choice value={settings.backdrop.kind === "image" ? settings.backdrop.file : ""} options={fileOptions(images, "None: the page's colour")}
                                                ariaLabel="The picture behind the page"
                                                onChange={(file) => this.change({backdrop: {...settings.backdrop, kind: file ? "image" : "none", file}})}/>
                                        <Button size="small" variant="outlined" color="primary" disabled={busy}
                                                onClick={() => this.choose("image/*", false, ([file]) => this.change({backdrop: {...this.state.settings.backdrop, kind: "image", file}}))}>Add a picture</Button>
                                    </div>
                                    <div className="theme-line">
                                        <span className="colour-name">How it fills the page</span>
                                        <Choice value={settings.backdrop.fit} disabled={settings.backdrop.kind !== "image"} ariaLabel="How the picture fills the page"
                                                options={[{value: "tile", label: "Repeated, as tiles"}, {value: "cover", label: "Stretched to cover"}, {value: "centre", label: "Once, in the middle"}]}
                                                onChange={(fit) => this.change({backdrop: {...settings.backdrop, fit}})}/>
                                    </div>
                                    <p className="note">The backdrop fades out to show the visuals while a track plays.</p>
                                </div>

                                <div className="card track-info">
                                    <h2>Logo</h2>
                                    <div className="theme-line">
                                        <span className="colour-name">At the top left of every page</span>
                                        <Choice value={settings.logo.kind === "image" ? settings.logo.file : ""} options={fileOptions(images, "The site's name, in words")}
                                                ariaLabel="The logo" onChange={(file) => this.setLogo(file)}/>
                                        <Button size="small" variant="outlined" color="primary" disabled={busy}
                                                onClick={() => this.choose("image/*", false, ([file]) => this.setLogo(file))}>Add a picture</Button>
                                    </div>
                                    {settings.logo.kind === "image" ? (
                                        <div className="theme-line">
                                            <span className="colour-name">Its size, in pixels</span>
                                            {number(settings.logo.width, 8, 400, (width) => this.change({logo: {...settings.logo, width}}), "The logo's width")}
                                            <span className="colour-unit">wide</span>
                                            {number(settings.logo.height, 8, 60, (height) => this.change({logo: {...settings.logo, height}}), "The logo's height")}
                                            <span className="colour-unit">high</span>
                                        </div>
                                    ) : (
                                        <React.Fragment>
                                        <div className="theme-line">
                                            <span className="colour-name">An icon before the name</span>
                                            <Choice value={settings.logo.icon || "none"} ariaLabel="The icon before the site's name"
                                                    options={[{value: "player", label: `${window.SITE.player.name}'s own`}, {value: "none", label: "None"},
                                                        ...images.map((file) => ({value: file.name, label: file.name}))]}
                                                    onChange={(icon) => this.change({logo: {...settings.logo, icon}})}/>
                                            <Button size="small" variant="outlined" color="primary" disabled={busy}
                                                    onClick={() => this.choose("image/*", false, ([file]) => {
                                                        if (IMAGE_FILE.test(file)) this.change({logo: {...this.state.settings.logo, icon: file}});
                                                    })}>Add an icon</Button>
                                        </div>
                                        <div className="theme-line">
                                            <span className="colour-name">The name's lettering</span>
                                            <Choice value={settings.logo.font} ariaLabel="The font of the site's name"
                                                    options={[{value: "body", label: "The text font"}, {value: "mono", label: "The track-name font"}, {value: "label", label: "The small-heading font"}]}
                                                    onChange={(font) => this.change({logo: {...settings.logo, font}})}/>
                                            {number(settings.logo.size, 10, 40, (size) => this.change({logo: {...settings.logo, size}}), "The size of the site's name")}
                                            <span className="colour-unit">px</span>
                                            <Choice value={settings.logo.weight} ariaLabel="The weight of the site's name"
                                                    options={[300, 400, 500, 600, 700, 800, 900].map((weight) => ({value: weight, label: String(weight)}))}
                                                    onChange={(weight) => this.change({logo: {...settings.logo, weight}})}/>
                                        </div>
                                        <p className="note">The name is the site's own, which is set on the site's settings page. A picture, chosen above, takes the place of both the icon and the name.</p>
                                        </React.Fragment>
                                    )}
                                </div>

                                <div className="card track-info">
                                    <h2>Corners</h2>
                                    <div className="theme-line">
                                        <input type="range" className="theme-range" min={0} max={20} step={1} value={settings.corners} aria-label="How round the corners are"
                                               onChange={(e) => this.change({corners: Number(e.target.value)})}/>
                                        <span className="colour-unit">{settings.corners === 0 ? "Square" : `${settings.corners} px`}</span>
                                    </div>
                                    <p className="note">How round buttons and boxes are. Panels are rounder by a third, and large panels by twice.</p>
                                </div>

                                <div className="card track-info">
                                    <h2>Files</h2>
                                    {files.length === 0 && <p className="note">None yet.</p>}
                                    {files.map((file) => (
                                        <div key={file.name} className="theme-file">
                                            <a href={`/themes/${theme.key}/${file.name}`} target="_blank" rel="noopener noreferrer">{file.name}</a>
                                            <span className="colour-unit">{sizeOf(file.size)}</span>
                                            <button className="theme-x" disabled={busy} title="Remove this file" aria-label={`Remove ${file.name}`}
                                                    onClick={() => this.removeFile(file.name)}>×</button>
                                        </div>
                                    ))}
                                    <div className="theme-line">
                                        <Button size="small" variant="outlined" color="primary" disabled={busy}
                                                onClick={() => this.choose("", true, () => {})}>Add files</Button>
                                    </div>
                                    <p className="note">
                                        Pictures, fonts and icons, up to {sizeOf(theme.limits.file)} each. While this theme is in use each is also
                                        at <code>/theme/</code> and its name, which is how the site's HTML for every page, and the CSS below, call them.
                                        Files are kept as soon as they are added or removed.
                                    </p>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="cards">
                        <div className="card track-info theme-css">
                            <h2>CSS of its own</h2>
                            <p className="note">
                                Rules for anything the settings above do not reach, added after everything else. Every colour and font
                                above is a variable, such as <code>var(--accent)</code>.
                            </p>
                            <Suspense fallback={<div className="html-editor"/>}>
                                <HtmlEditor language="css" value={settings.css} ariaLabel="The theme's own CSS" onChange={(css) => this.change({css})}/>
                            </Suspense>
                        </div>
                    </div>

                    <div className="theme-actions end">{actions}</div>
                    <input type="file" ref={this.upload} style={{display: "none"}} onChange={(e) => this.handleFiles(e)}/>
                </div>
            </ContentContainer>
        );
    }

    componentDidMount() {
        document.title = `Theme builder - ${window.SITE.name}`;
        this.fetch();
        this.unwatch = watch(() => {
            const {theme, name, settings} = this.state;
            return !!theme && !!settings && (name !== theme.name || JSON.stringify(settings) !== JSON.stringify(theme.settings));
        });
    }

    componentDidUpdate(prevProps) {
        if (prevProps.authToken !== this.props.authToken) this.fetch();
        if (this.state.settings && this.state.settings !== this.shown) {
            // A moment after the last change, so that a colour being dragged does not ask for every step.
            this.shown = this.state.settings;
            clearTimeout(this.timer);
            this.timer = setTimeout(() => this.show(), 80);
        }
    }

    componentWillUnmount() {
        this.gone = true;
        this.unwatch();
        clearTimeout(this.timer);
        clearDraft();
    }

    headers() {
        return this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
    }

    at(rest = "") {
        return `/api/admin/themes/${this.props.themeKey}${rest}`;
    }

    async fetch() {
        try {
            const theme = (await axios.get(this.at(), {headers: this.headers()})).data;
            if (this.gone) return;
            document.title = `${theme.name} - Theme builder - ${window.SITE.name}`;
            this.setState({theme, name: theme.name, settings: theme.settings, files: theme.files, missing: false});
        } catch (error) {
            if (!this.gone) this.setState({missing: true});
        }
    }

    change(part) {
        this.setState({settings: {...this.state.settings, ...part}, saved: false});
    }

    // The theme as it is being changed, put on the page. The server writes the stylesheet, as it does the
    // one that visitors get, so the two cannot differ.
    async show() {
        const asked = ++this.asked;
        try {
            const css = (await axios.post(this.at("/css"), {settings: this.state.settings}, {headers: this.headers(), responseType: "text"})).data;
            if (this.gone || asked !== this.asked) return;
            showDraft(css);
            if (this.state.failed && this.state.failed.startsWith("Not shown")) this.setState({failed: null});
        } catch (error) {
            const what = error.response && error.response.data && error.response.data.error;
            if (!this.gone && asked === this.asked) this.setState({failed: `Not shown: the ${what || "theme"} is not as it should be.`});
        }
    }

    fill(palette) {
        const made = paletteFrom(palette.page, palette.accent, this.state.settings.colors.favourite);
        this.change({scheme: made.scheme, colors: {...this.state.settings.colors, ...made.colors}});
    }

    putBack() {
        const {theme} = this.state;
        this.setState({name: theme.name, settings: theme.settings, palette: null, failed: null});
    }

    async save() {
        this.setState({saving: true, failed: null});
        try {
            const theme = (await axios.put(this.at(), {name: this.state.name, settings: this.state.settings}, {headers: this.headers()})).data;
            // If this page wears the theme (as the site's, or as this user's own choice), it wears it as saved
            // when the builder is left.
            changed(theme.key, theme.css);
            if (this.gone) return;
            document.title = `${theme.name} - Theme builder - ${window.SITE.name}`;
            this.setState({theme, name: theme.name, settings: theme.settings, files: theme.files, saving: false, saved: true});
        } catch (error) {
            const what = error.response && error.response.data && error.response.data.error;
            if (!this.gone) this.setState({saving: false, failed: what ? `That could not be saved: the ${what} is not as it should be.` : "That could not be saved."});
        }
    }

    async use() {
        this.setState({saving: true, failed: null});
        try {
            const site = (await axios.put("/api/admin/site", {theme: this.props.themeKey}, {headers: this.headers()})).data;
            window.SITE = {...window.SITE, theme: site.theme};
            wear(site.themeCss);
            if (!this.gone) this.setState({theme: {...this.state.theme, inUse: true}, saving: false});
        } catch (error) {
            if (!this.gone) this.setState({saving: false, failed: "The theme could not be put in use."});
        }
    }

    // ---------- files ----------

    // choose opens the browser's file chooser; `then` is given the names the files were kept under.
    choose(accept, several, then) {
        const input = this.upload.current;
        input.accept = accept;
        input.multiple = several;
        input.value = "";
        this.chosen = then;
        input.click();
    }

    async handleFiles(e) {
        const chosen = Array.from(e.target.files || []);
        if (chosen.length === 0) return;
        this.setState({uploading: true, failed: null});
        const kept = [];
        let files = this.state.files;
        let failed = null;
        for (const file of chosen) {
            const name = fileName(file);
            if (file.size > this.state.theme.limits.file) {
                failed = `${file.name} is larger than ${sizeOf(this.state.theme.limits.file)}.`;
                continue;
            }
            try {
                const theme = (await axios.put(this.at(`/files/${name}`), file, {headers: {...this.headers(), "Content-Type": "application/octet-stream"}})).data;
                files = theme.files;
                kept.push(name);
            } catch (error) {
                const what = error.response && error.response.data && error.response.data.error;
                failed = what === "name" ? `${file.name} is not a kind of file a theme has.`
                    : what === "room" ? "The theme has no room for more files." : `${file.name} could not be added.`;
            }
        }
        if (this.gone) return;
        this.setState({files, uploading: false, failed});
        if (kept.length > 0 && this.chosen) this.chosen(kept);
        // What is shown may name a file that has only now come.
        this.show();
    }

    async removeFile(name) {
        this.setState({uploading: true, failed: null});
        try {
            const theme = (await axios.delete(this.at(`/files/${name}`), {headers: this.headers()})).data;
            if (!this.gone) this.setState({files: theme.files, uploading: false});
        } catch (error) {
            if (!this.gone) this.setState({uploading: false, failed: `${name} could not be removed.`});
        }
    }

    addFaces(names) {
        const added = names.filter((name) => FONT_FILE.test(name)).map(faceOf);
        this.change({faces: [...this.state.settings.faces.filter((face) => !names.includes(face.file)), ...added]});
    }

    // A picture as the logo, at its own size or as large as the header has room for.
    setLogo(file) {
        const logo = this.state.settings.logo;
        if (!file) {
            this.change({logo: {...logo, kind: "name"}});
            return;
        }
        if (!IMAGE_FILE.test(file)) return;
        const picture = new Image();
        picture.onload = () => {
            if (this.gone) return;
            const wide = picture.naturalWidth || 120;
            const high = picture.naturalHeight || 40;
            const scale = Math.min(1, 41 / high, 400 / wide);
            this.change({logo: {...this.state.settings.logo, kind: "image", file, width: Math.max(8, Math.round(wide * scale)), height: Math.max(8, Math.round(high * scale))}});
        };
        picture.onerror = () => {
            if (!this.gone) this.change({logo: {...this.state.settings.logo, kind: "image", file, width: logo.width || 120, height: logo.height || 40}});
        };
        picture.src = `/themes/${this.props.themeKey}/${file}`;
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
});

export default connect(mapReduxStateToProps)(ThemeBuilder);
