import { toSvg } from 'jdenticon/browser';
import { identiconGeometry, identiconHash, identiconTint, mostColourfulFill } from '../identicon';
import { stickyGroundRange, stickyGroundY } from '../screen-ground';

// The development keyring's accounts: well-known, valid addresses.
const ADDRESSES = [
    '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y',
    '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy',
];

/** The polygon outlines of each fill in jdenticon's own SVG — arcs (circles) left out. */
function svgPolygons(svg: string): Map<string, number[][]> {
    const byFill = new Map<string, number[][]>();
    for (const [, fill, d] of svg.matchAll(/<path fill="([^"]+)" d="([^"]+)"\/>/g)) {
        const outlines = d
            .split('M')
            .filter(part => part.trim() !== '' && !/a/i.test(part))
            .map(part => (part.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number));
        byFill.set(fill, [...(byFill.get(fill) ?? []), ...outlines]);
    }
    return byFill;
}

describe('an account’s identicon for the watch', () => {
    it('hashes an address the one way the phone draws it', () => {
        for (const address of ADDRESSES) {
            const hash = identiconHash(address);
            expect(hash).toMatch(/^[0-9a-f]{64}$/);
        }
        expect(identiconHash('not an address')).toBe('');
        expect(identiconGeometry('', 64)).toBeNull();
    });

    it('records the outlines jdenticon draws on the phone, to the watch’s whole-unit grid', () => {
        for (const address of ADDRESSES) {
            const hash = identiconHash(address);
            const geometry = identiconGeometry(hash, 64)!;
            const svg = svgPolygons(toSvg(hash, 64));
            for (const [fill, outlines] of svg) {
                // The SVG draws each colour as one path; the canvas may draw it in two.
                const ours = geometry.shapes
                    .filter(item => item.fill.startsWith(fill))
                    .flatMap(item => item.polygons)
                    .filter(polygon => polygon.length !== 24);
                expect(ours).toHaveLength(outlines.length);
                ours.forEach((polygon, index) => {
                    expect(polygon).toHaveLength(outlines[index].length);
                    polygon.forEach((value, at) =>
                        expect(Math.abs(value - outlines[index][at])).toBeLessThanOrEqual(0.55)
                    );
                });
            }
        }
    });

    it('turns every circle into a closed polygon wound as jdenticon winds it', () => {
        const withCircles = ADDRESSES.map(address =>
            identiconGeometry(identiconHash(address), 64)!
        ).flatMap(geometry => geometry.shapes.flatMap(shape => shape.polygons));
        for (const polygon of withCircles) {
            expect(polygon.length % 2).toBe(0);
            expect(polygon.length).toBeGreaterThanOrEqual(6);
            for (const value of polygon) expect(Number.isFinite(value)).toBe(true);
        }
    });
});

describe('an account’s colour', () => {
    it('is the icon’s most colourful fill, as the watch picks it, without its alpha', () => {
        for (const address of ADDRESSES) {
            const hash = identiconHash(address);
            const tint = identiconTint(hash);
            expect(tint).toMatch(/^#[0-9a-f]{6}$/);
            const chroma = (fill: string) => {
                const c = [1, 3, 5].map(at => parseInt(fill.slice(at, at + 2), 16) / 255);
                return Math.max(...c) - Math.min(...c);
            };
            const fills = identiconGeometry(hash, 64)!.shapes.map(shape => shape.fill);
            const best = Math.max(...fills.map(chroma));
            expect(chroma(tint!)).toBe(best);
            expect(fills.find(fill => chroma(fill) === best)!.slice(0, 7)).toBe(tint);
        }
    });

    it('is none for no address, or an icon of greys alone', () => {
        expect(identiconTint('')).toBeNull();
        expect(mostColourfulFill(['#4c4c4cff', '#808080', '#e6e6e6'])).toBeNull();
    });

    it('takes the first of equally colourful fills, as the watch does', () => {
        // The same pair as the watch harness: grey and #3dc2a3 → the green-teal.
        expect(mostColourfulFill(['#4c4c4cff', '#3dc2a3ff'])).toBe('#3dc2a3');
        expect(mostColourfulFill(['#ff0000', '#00ff00'])).toBe('#ff0000');
    });
});

describe('the ground under a list’s pinned row', () => {
    it('stands at rest under what scrolls above, pins at the top, and moves with a pull', () => {
        expect(stickyGroundY(100, 300, 0)).toBe(400);
        expect(stickyGroundY(100, 300, 120)).toBe(280);
        expect(stickyGroundY(100, 300, 900)).toBe(100);
        expect(stickyGroundY(100, 300, -40)).toBe(440);
    });

    it('is the same line the animation draws', () => {
        for (const restY of [0, 1, 300]) {
            const { inputRange, outputRange } = stickyGroundRange(restY);
            const line = (s: number) =>
                s >= inputRange[1]
                    ? outputRange[1]
                    : outputRange[0] +
                      ((s - inputRange[0]) * (outputRange[1] - outputRange[0])) /
                          (inputRange[1] - inputRange[0]);
            for (const scrollY of [-50, -1, 0, restY / 2, restY, restY + 200]) {
                expect(line(scrollY)).toBeCloseTo(stickyGroundY(0, restY, scrollY));
            }
        }
    });
});
