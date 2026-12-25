import React from "react";
import * as PropTypes from "prop-types";
import {random, seedOf} from "../covers";

let made = 0;

const arc = (cx, cy, inner, outer, from, to) => {
    // A piece of a ring, between two angles in turns from the top.
    const point = (radius, turn) => {
        const angle = (turn - 0.25) * Math.PI * 2;
        return `${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`;
    };
    const large = to - from > 0.5 ? 1 : 0;
    return `M ${point(outer, from)} A ${outer} ${outer} 0 ${large} 1 ${point(outer, to)} `
        + `L ${point(inner, to)} A ${inner} ${inner} 0 ${large} 0 ${point(inner, from)} Z`;
};

// The picture of a track or a remix (see modules/covers.py for what one may be). One with no picture
// chosen has a pattern drawn from its title, so that it always has the same one. Nothing is written on a
// picture: a play button may be drawn over it.
export default class Cover extends React.Component {

    static propTypes = {
        cover: PropTypes.object, // The picture, as the server sends it - may be null
        name: PropTypes.string.isRequired, // The track's title, for a track that has no picture.
        size: PropTypes.number.isRequired, // The length of a side, in pixels.
        round: PropTypes.bool, // A circle, as a person's picture is.
    };

    // Each drawing has filters of its own, which are found by a name that no other drawing on the page has.
    id = `cover-${++made}`;

    render() {
        const {size, name} = this.props;
        const cover = this.props.cover || {kind: "art", style: "flow", seed: seedOf(name)};
        const style = {borderRadius: this.props.round ? "50%" : `${Math.max(4, Math.round(size * 0.08))}px`};

        if (cover.kind === "still" || cover.kind === "image") {
            return <img className="avatar cover" alt="" width={size} height={size} src={cover.url || cover.image} style={style}/>;
        }

        return (
            <svg className="avatar cover" aria-hidden="true" width={size} height={size} viewBox="0 0 100 100" style={style}>
                {cover.kind === "data" ? this.renderDrawing(cover) : this.renderArt(cover)}
            </svg>
        );
    }

    renderDrawing(cover) {
        // The track as a ring, read like a clock from the top: a piece for each section, as wide as it is
        // long, and a band for each sound from the middle outwards, brighter where the sound is busier.
        const next = random(cover.seed);
        const hue = Math.floor(next() * 360);
        const spread = 120 + Math.floor(next() * 160);
        const sections = cover.sections || [];
        const bars = sections.reduce((sum, section) => sum + section.bars, 0) || 1;
        const sounds = Math.max(1, ...sections.map((section) => section.levels.length));
        const inner = 14;
        const band = (47 - inner) / sounds;
        const gap = sections.length > 1 ? Math.min(0.004, 0.2 / sections.length) : 0;

        const pieces = [];
        let from = 0;
        sections.forEach((section, s) => {
            const to = from + section.bars / bars;
            for (let i = 0; i < section.levels.length; i++) {
                const level = Number(section.levels[i]);
                if (level > 0) {
                    pieces.push(
                        <path key={`${s} ${i}`} d={arc(50, 50, inner + band * i + 0.4, inner + band * (i + 1) - 0.4, from + gap, to - gap)}
                              fill={`hsl(${(hue + spread * i / sounds) % 360}, 70%, ${42 + level * 2.5}%)`}
                              opacity={0.25 + level / 12}/>
                    );
                }
            }
            from = to;
        });

        return (
            <React.Fragment>
                <rect width="100" height="100" fill={`hsl(${hue}, 35%, 8%)`}/>
                <circle cx="50" cy="50" r="48" fill={`hsl(${hue}, 30%, 11%)`}/>
                {pieces}
            </React.Fragment>
        );
    }

    renderArt(cover) {
        const next = random(cover.seed);
        const hue = Math.floor(next() * 360);
        const hues = [hue, (hue + 30 + Math.floor(next() * 50)) % 360, (hue + 150 + Math.floor(next() * 90)) % 360];
        const noise = 1 + Math.floor(next() * 9999);
        const filter = `${this.id}-filter`;
        const gradient = `${this.id}-gradient`;

        if (cover.style === "rings") {
            // Rings round a point that is off to one side, pulled about as if seen through water.
            const cx = 20 + next() * 60;
            const cy = 20 + next() * 60;
            const rings = [];
            for (let i = 0, radius = 4; radius < 120; i++) {
                const width = 2 + next() * 7;
                rings.push(<circle key={i} cx={cx} cy={cy} r={radius} fill="none" strokeWidth={width}
                                   stroke={`hsl(${hues[i % 3]}, ${55 + next() * 30}%, ${30 + next() * 35}%)`}/>);
                radius += width + 1 + next() * 5;
            }
            return (
                <React.Fragment>
                    <defs>
                        <filter id={filter} x="-20%" y="-20%" width="140%" height="140%">
                            <feTurbulence type="fractalNoise" baseFrequency={0.012 + next() * 0.02} numOctaves="2" seed={noise}/>
                            <feDisplacementMap in="SourceGraphic" scale={14 + next() * 22} xChannelSelector="R" yChannelSelector="G"/>
                        </filter>
                    </defs>
                    <rect width="100" height="100" fill={`hsl(${hues[0]}, 45%, 9%)`}/>
                    <g filter={`url(#${filter})`}>{rings}</g>
                </React.Fragment>
            );
        }

        if (cover.style === "haze") {
            // Soft lights in the dark.
            const lights = [];
            for (let i = 0; i < 6; i++) {
                lights.push(<circle key={i} cx={next() * 100} cy={next() * 100} r={14 + next() * 26}
                                    fill={`hsl(${hues[i % 3]}, ${60 + next() * 30}%, ${35 + next() * 30}%)`} opacity={0.55 + next() * 0.35}/>);
            }
            return (
                <React.Fragment>
                    <defs>
                        <filter id={filter} x="-50%" y="-50%" width="200%" height="200%">
                            <feGaussianBlur stdDeviation={9 + next() * 6}/>
                        </filter>
                        <filter id={`${filter}-grain`}>
                            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1" seed={noise}/>
                            <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.09 0"/>
                        </filter>
                    </defs>
                    <rect width="100" height="100" fill={`hsl(${hues[0]}, 50%, 7%)`}/>
                    <g filter={`url(#${filter})`}>{lights}</g>
                    <rect width="100" height="100" filter={`url(#${filter}-grain)`}/>
                </React.Fragment>
            );
        }

        // "flow": bands of colour, bent as if they were poured.
        const angle = Math.floor(next() * 180);
        const bands = [];
        for (let i = 0, at = -60; at < 160; i++) {
            const width = 6 + next() * 22;
            bands.push(<rect key={i} x="-60" y={at} width="220" height={width + 0.5} fill={`url(#${gradient}-${i % 3})`}/>);
            at += width;
        }
        return (
            <React.Fragment>
                <defs>
                    {[0, 1, 2].map((i) =>
                        <linearGradient key={i} id={`${gradient}-${i}`} x1="0" y1="0" x2="1" y2="0">
                            <stop offset="0" stopColor={`hsl(${hues[i]}, 65%, ${14 + i * 6}%)`}/>
                            <stop offset={0.3 + i * 0.15} stopColor={`hsl(${hues[(i + 1) % 3]}, 70%, ${36 + i * 8}%)`}/>
                            <stop offset="1" stopColor={`hsl(${hues[(i + 2) % 3]}, 60%, ${12 + i * 5}%)`}/>
                        </linearGradient>
                    )}
                    <filter id={filter} x="-20%" y="-20%" width="140%" height="140%">
                        <feTurbulence type="fractalNoise" baseFrequency={0.006 + next() * 0.012} numOctaves="3" seed={noise}/>
                        <feDisplacementMap in="SourceGraphic" scale={50 + next() * 60} xChannelSelector="R" yChannelSelector="B"/>
                    </filter>
                </defs>
                <rect width="100" height="100" fill={`hsl(${hues[0]}, 50%, 9%)`}/>
                <g filter={`url(#${filter})`}>
                    <g transform={`rotate(${angle} 50 50)`}>{bands}</g>
                </g>
            </React.Fragment>
        );
    }
}
