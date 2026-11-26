/**
 * An account's identicon: one hash, one drawing, on the phone and on the watch alike.
 *
 * The phone draws jdenticon's SVG; the watch cannot, so it is sent the very shapes jdenticon
 * draws — each fill colour with its outlines, circles already turned into polygons wound the
 * way jdenticon winds them, so a nonzero fill cuts the same holes.
 */
import { drawIcon } from 'jdenticon/browser';
import { isHex, isU8a, u8aToHex } from '@polkadot/util';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';

/** The hex public key jdenticon hashes, without 0x; empty for a value that is no address. */
export function identiconHash(
    value: string | Uint8Array | null | undefined,
    prefix?: number
): string {
    if (!value) return '';
    try {
        const address = isU8a(value) || isHex(value) ? encodeAddress(value, prefix) : value;
        return u8aToHex(decodeAddress(address, true, prefix)).substring(2);
    } catch {
        return '';
    }
}

/** One colour of the icon: its outlines, each a flat [x0, y0, x1, y1, …] list. */
export interface IdenticonShape {
    readonly fill: string;
    readonly polygons: readonly (readonly number[])[];
}

export interface IdenticonGeometry {
    /** The square the coordinates live in. */
    readonly size: number;
    readonly shapes: readonly IdenticonShape[];
}

/**
 * Sides of the polygon a circle becomes, and a whole-unit grid for every point: round to the
 * eye on a watch face, and small enough that twenty accounts fit one transfer.
 */
const CIRCLE_SEGMENTS = 12;
const grid = (value: number) => Math.round(value);

/** `rgba(r,g,b,a)` or `#rrggbb[aa]` to `#rrggbb[aa]`. */
function hexColor(style: string): string {
    const rgba = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(style.replace(/\s+/g, ''));
    if (!rgba) return style;
    const channel = (value: number) => value.toString(16).padStart(2, '0');
    return `#${channel(+rgba[1])}${channel(+rgba[2])}${channel(+rgba[3])}${channel(
        Math.round(+rgba[4] * 255)
    )}`;
}

/** The shapes jdenticon draws for an account, recorded off a canvas that only listens. */
export function identiconGeometry(hash: string, size: number): IdenticonGeometry | null {
    if (hash === '') return null;
    const shapes: IdenticonShape[] = [];
    let fill = '';
    let polygons: number[][] = [];
    let current: number[] | null = null;
    const closeCurrent = () => {
        if (current && current.length >= 6) polygons.push(current);
        current = null;
    };
    const ctx = {
        canvas: { width: size, height: size },
        fillStyle: '',
        save() {},
        restore() {},
        translate() {},
        clearRect() {},
        fillRect() {},
        beginPath() {
            fill = ctx.fillStyle;
            polygons = [];
            current = null;
        },
        moveTo(x: number, y: number) {
            closeCurrent();
            current = [grid(x), grid(y)];
        },
        lineTo(x: number, y: number) {
            current?.push(grid(x), grid(y));
        },
        arc(cx: number, cy: number, r: number, start: number, end: number, ccw: boolean) {
            // jdenticon moves to the centre first; that lone point is no outline.
            current = null;
            const circle: number[] = [];
            for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
                const angle = start + ((ccw ? -1 : 1) * (end - start) * i) / CIRCLE_SEGMENTS;
                circle.push(grid(cx + r * Math.cos(angle)), grid(cy + r * Math.sin(angle)));
            }
            polygons.push(circle);
        },
        closePath() {
            closeCurrent();
        },
        fill() {
            closeCurrent();
            if (polygons.length > 0) shapes.push({ fill: hexColor(fill), polygons });
            polygons = [];
        },
    };
    try {
        drawIcon(ctx as unknown as CanvasRenderingContext2D, hash, size);
    } catch {
        return null;
    }
    return { size, shapes };
}

/** Below this the icon is a grey: its page keeps the app's own colour. */
const TINT_MIN_CHROMA = 0.1;
/** Drawn at the size the watch is sent, so both pick from the very same fills. */
const TINT_ICON_SIZE = 64;
const tints = new Map<string, string | null>();

/**
 * The icon's most colourful fill, `#rrggbb` — the colour its account's screens are washed
 * with, the same pick the watch makes (`TAOWatchIconOutlines.tint`): the largest spread
 * between the strongest and weakest channel, the first on a tie, alpha ignored. Null for an
 * icon of greys alone or no icon at all.
 */
export function identiconTint(hash: string): string | null {
    const known = tints.get(hash);
    if (known !== undefined) return known;
    const shapes = identiconGeometry(hash, TINT_ICON_SIZE)?.shapes ?? [];
    const tint = mostColourfulFill(shapes.map(shape => shape.fill));
    tints.set(hash, tint);
    return tint;
}

/** The pick itself, over `#rrggbb[aa]` fills: `#rrggbb`, or null when all are greys. */
export function mostColourfulFill(fills: readonly string[]): string | null {
    let tint: string | null = null;
    let best = TINT_MIN_CHROMA;
    for (const fill of fills) {
        const rgb = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(fill)?.[1];
        if (!rgb) continue;
        const channels = [0, 2, 4].map(at => parseInt(rgb.slice(at, at + 2), 16) / 255);
        const chroma = Math.max(...channels) - Math.min(...channels);
        if (chroma > best) {
            best = chroma;
            tint = `#${rgb.toLowerCase()}`;
        }
    }
    return tint;
}
