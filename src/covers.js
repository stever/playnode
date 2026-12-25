// The picture of a track or a remix is never uploaded as someone's own image. It is one of three things
// (see modules/covers.py): a still from one of the site's visuals, a drawing made from the track's own
// notes, or a pattern drawn from a number. This makes the first two; Cover.js draws them all.
import axios from "axios";
import butterchurn from "butterchurn";
import butterchurnExtraImages from "butterchurn/lib/butterchurnExtraImages.min";
import {fetchPreset} from "./presets";
import {notesOf} from "./sections";

const STILL_SIZE = 320;
const FRAME_SECONDS = 1 / 30;

export function randomSeed() {
    return Math.floor(Math.random() * 4294967296);
}

export function seedOf(name) {
    let hash = 2166136261;
    for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619) >>> 0;
    return hash;
}

export function random(seed) {
    // Numbers from 0 up to 1 that are the same each time for the same seed.
    let state = seed || 1;
    return () => {
        state ^= state << 13;
        state >>>= 0;
        state ^= state >>> 17;
        state ^= state << 5;
        state >>>= 0;
        return state / 4294967296;
    };
}

export async function randomPresetId(exclude) {
    // One of the site's visuals, by chance, and not the one given if there is another.
    const response = await axios.get('/api/presets/random', {params: exclude != null ? {exclude} : {}});
    return String(response.data);
}

let audioContext = null;

export async function renderStill(presetId, moment) {
    // A moment of one of the site's visuals, as a JPEG in a data address, with the visual's name:
    // {image, preset}. It is drawn off the page, without the track playing: the visual is fed a made-up
    // beat for as many frames as `moment` says (a number from 0 up to 1 picks between 2 and 8 seconds in),
    // so the same visual and moment give much the same picture each time.
    const {name, preset} = await fetchPreset(presetId);

    // The visuals want an audio context, though nothing is played through this one.
    if (!audioContext) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        audioContext = new AudioContext();
    }

    const canvas = document.createElement("canvas");
    canvas.width = STILL_SIZE;
    canvas.height = STILL_SIZE;

    const visualizer = butterchurn.createVisualizer(audioContext, canvas, {
        width: STILL_SIZE,
        height: STILL_SIZE,
        pixelRatio: 1,
        textureRatio: 1,
    });

    try {
        visualizer.loadExtraImages(butterchurnExtraImages.getImages());
        visualizer.loadPreset(preset, 0);

        const frames = Math.round((2 + Math.max(0, Math.min(1, moment)) * 6) / FRAME_SECONDS);
        const size = 1024; // The length of the sound that the visuals look at for each frame.
        const mono = new Uint8Array(size);
        const left = new Uint8Array(size);
        const right = new Uint8Array(size);
        const next = random(seedOf(`${presetId}`));

        for (let frame = 0; frame < frames; frame++) {
            // A kick on each beat at 140 to the minute, dying away, under a little hiss.
            const beat = (frame * FRAME_SECONDS * 140 / 60) % 1;
            const kick = Math.exp(-beat * 6);
            for (let i = 0; i < size; i++) {
                // Quiet, as a track is once the visuals have settled to its level: loud would wash them out.
                const low = Math.sin(i / size * Math.PI * 2 * (2 + kick * 3)) * 28 * kick;
                const hiss = (next() - 0.5) * 10;
                mono[i] = 128 + low + hiss;
                left[i] = 128 + low + hiss * 0.5;
                right[i] = 128 + low - hiss * 0.5;
            }

            visualizer.render({
                audioLevels: {timeByteArray: mono, timeByteArrayL: left, timeByteArrayR: right},
                elapsedTime: FRAME_SECONDS,
            });

            // Let the page breathe now and then: this is a few hundred frames.
            if (frame % 30 === 29) await new Promise((resolve) => setTimeout(resolve, 0));
        }

        // Read in the same turn as the last frame was drawn, while the drawing is still there.
        visualizer.render({
            audioLevels: {timeByteArray: mono, timeByteArrayL: left, timeByteArrayR: right},
            elapsedTime: FRAME_SECONDS,
        });
        return {image: canvas.toDataURL("image/jpeg", 0.85), preset: name};
    } finally {
        // Give the graphics memory back: a browser allows only so many of these at once.
        const gl = canvas.getContext("webgl2");
        const lose = gl && gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext();
    }
}

function looksEmpty(image) {
    // Whether a still is nearly all dark, nearly all light or nearly all one shade: some visuals are, at
    // some moments, and that makes a poor picture.
    return new Promise((resolve) => {
        const picture = new Image();
        picture.onload = () => {
            const canvas = document.createElement("canvas");
            canvas.width = 16;
            canvas.height = 16;
            const context = canvas.getContext("2d");
            context.drawImage(picture, 0, 0, 16, 16);
            const pixels = context.getImageData(0, 0, 16, 16).data;
            const lights = [];
            for (let i = 0; i < pixels.length; i += 4) lights.push(0.3 * pixels[i] + 0.59 * pixels[i + 1] + 0.11 * pixels[i + 2]);
            const mean = lights.reduce((sum, light) => sum + light, 0) / lights.length;
            const spread = Math.sqrt(lights.reduce((sum, light) => sum + (light - mean) ** 2, 0) / lights.length);
            resolve(mean < 28 || mean > 225 || spread < 14);
        };
        picture.onerror = () => resolve(true);
        picture.src = image;
    });
}

export async function renderGoodStill(presetId, exclude) {
    // A still that has something to see in it: of the visual given or, if there is none or that one comes
    // out empty, of others chosen by chance, a few times over. Answers {image, preset, id}.
    let id = presetId;
    let still = null;
    for (let attempt = 0; attempt < 4; attempt++) {
        if (id == null) id = await randomPresetId(exclude);
        still = {...(await renderStill(id, Math.random())), id};
        if (!(await looksEmpty(still.image))) break;
        exclude = id;
        id = null;
    }
    return still;
}

export function drawingOf(piece, settings) {
    // What a drawing of the track is made from: for each section that plays, in the order they play, its
    // length in bars and how busy each of the track's sounds is in it, as a digit from 0 to 9 a sound.
    // A track whose sections have been put in another order, turned off or edited gives another drawing.
    const sounds = [...new Set(piece.sections.flatMap((section) => notesOf(section).map((note) => note.def)))];
    const muted = new Set(((settings || {}).silenced || {}).muted || []);
    const made = (settings || {}).made || {};
    const disabled = new Set((settings || {}).disabled || []);
    const order = (settings || {}).order || piece.sections.map((_, source) => source);

    const sections = [];
    order.forEach((source, slot) => {
        if (disabled.has(slot)) return;

        // A section that the listener made is drawn as the one it was made from, at its own length and
        // without the sounds that were turned off in it.
        const spec = typeof source === "number" ? null : made[source];
        const base = piece.sections[spec ? spec.base : source];
        if (!base) return;
        const bars = (spec && spec.bars) || base.bars;
        const off = new Set((spec && spec.off) || []);

        const counts = sounds.map((def) => (muted.has(def) || off.has(def)
            ? 0 : notesOf(base).filter((note) => note.def === def).length / base.bars));
        sections.push({bars, counts});
    });

    // Each sound's busiest section is 9, so that a sound with few notes still shows.
    const most = sounds.map((_, i) => Math.max(0.0001, ...sections.map((section) => section.counts[i])));
    return sections.map((section) => ({
        bars: section.bars,
        levels: section.counts.map((count, i) => (count === 0 ? 0 : Math.max(1, Math.round(count / most[i] * 9)))).join("").slice(0, 40),
    })).slice(0, 200);
}
