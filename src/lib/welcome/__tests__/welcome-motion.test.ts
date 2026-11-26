import { sampleLettermark, LETTERMARK_INK } from '../lettermark';
import {
    bounce,
    createLaunchNetwork,
    lineBand,
    NETWORK_DOT_OPACITY,
    NETWORK_DOT_RADIUS,
    NETWORK_LINK_DISTANCE,
    networkPoint,
    visiblePointCount,
} from '../launch-network';
import {
    appScale,
    dotsAlpha,
    gatherInk,
    gatherProgress,
    gatherRadius,
    launchDurationMs,
    LAUNCH_DISSOLVE_MS,
    LAUNCH_TIMELINE_MS,
    lockAmount,
    gatherDot,
    revealGeometry,
    revealPlays,
    washAlpha,
    zoomScale,
} from '../launch-timeline';
import {
    ALERT_FIRES_AFTER_S,
    alertHeadY,
    alertShiftAt,
    ALERTS,
    createWelcomeNetworkModel,
    DEFAULT_NODE_COUNT,
    NODE_STRIDE,
    placeNode,
    SAVANT,
    SAVANT_CHAT,
    SAVANT_WAVE_SLOTS,
    savantPace,
    SCENE,
    stakePulseAt,
    waveLight,
    welcomeNodeCount,
    type WelcomeInks,
} from '../network-scenes';

describe('the lettermark’s points', () => {
    it('gives exactly as many points as asked, every one inside the glyph’s bounds', () => {
        for (const count of [48, 128, 256]) {
            const points = sampleLettermark(count);
            expect(points).toHaveLength(count);
            const halfHeight = LETTERMARK_INK.height / LETTERMARK_INK.width / 2;
            for (const [x, y] of points) {
                expect(Math.abs(x)).toBeLessThanOrEqual(0.5);
                expect(Math.abs(y)).toBeLessThanOrEqual(halfHeight);
            }
        }
    });

    it('is the same on every call', () => {
        expect(sampleLettermark(128)).toEqual(sampleLettermark(128));
    });

    it('leaves no holes: every cell of the chosen grid holds a point', () => {
        for (const count of [48, 128, 129, 130, 200, 256]) {
            const points = sampleLettermark(count);
            const cells = new Set(points.map(([x, y]) => `${x.toFixed(4)}:${y.toFixed(4)}`));
            // The surplus only doubles up on cells: never more than one extra per cell,
            // and the grid itself is the fullest that fits.
            expect(points).toHaveLength(count);
            expect(count - cells.size).toBeLessThanOrEqual(cells.size);
            expect(cells.size).toBeGreaterThan(count * 0.7);
        }
    });
});

describe('the launch timeline', () => {
    it('plays only once Welcome is behind them, never on a launch that opens on Welcome', () => {
        expect(revealPlays('first')).toBe(false);
        expect(revealPlays('returning')).toBe(true);
    });

    it('plays at half its own speed, and dissolves under reduced motion', () => {
        expect(launchDurationMs(false)).toBe(2200);
        expect(launchDurationMs(true)).toBe(LAUNCH_DISSOLVE_MS);
    });

    it('starts the gathering from where the waiting network stands, at its brightness', () => {
        expect(dotsAlpha(0)).toBe(NETWORK_DOT_OPACITY);
        const g = revealGeometry(402, 874);
        const net = createLaunchNetwork(402, 874, 128);
        const now = 1_791_400_000_000;
        for (let i = 0; i < net.count; i++) {
            const stood = networkPoint(net, i, now);
            // Not one point moves as the gathering takes over…
            const leaving = gatherDot(stood[0], stood[1], 0.1, 0.05, gatherProgress(0, 1), g);
            expect(leaving[0]).toBeCloseTo(stood[0], 6);
            expect(leaving[1]).toBeCloseTo(stood[1], 6);
            // …and every one ends in its place in the glyph.
            const placed = gatherDot(stood[0], stood[1], 0.1, 0.05, 1, g);
            expect(placed[0]).toBeCloseTo(g.cx + 0.1 * g.glyph, 6);
            expect(placed[1]).toBeCloseTo(g.cy + 0.05 * g.glyph, 6);
        }
    });

    it('has every dot in the glyph before it locks', () => {
        expect(gatherProgress(LAUNCH_TIMELINE_MS.lock, 1)).toBe(1);
        expect(gatherProgress(LAUNCH_TIMELINE_MS.gatherStart, 0)).toBe(0);
    });

    it('locks, then grows the mask from the glyph as it stands, past the screen', () => {
        expect(lockAmount(LAUNCH_TIMELINE_MS.lock)).toBe(0);
        expect(lockAmount(LAUNCH_TIMELINE_MS.lock + LAUNCH_TIMELINE_MS.lockSpan)).toBe(1);
        expect(zoomScale(LAUNCH_TIMELINE_MS.zoom)).toBe(1);
        expect(zoomScale(LAUNCH_TIMELINE_MS.end)).toBeGreaterThan(40);
        expect(washAlpha(LAUNCH_TIMELINE_MS.end)).toBe(0);
    });

    it('keeps every point thin: it arrives at the network’s own size, nothing swells', () => {
        for (const r0 of [0.8, 1.5, 2.2]) {
            expect(gatherRadius(r0, 0)).toBe(r0);
            expect(gatherRadius(r0, 1)).toBe(NETWORK_DOT_RADIUS);
            for (let e = 0; e <= 1; e += 0.1) {
                const r = gatherRadius(r0, e);
                expect(r).toBeGreaterThanOrEqual(Math.min(r0, NETWORK_DOT_RADIUS) - 1e-9);
                expect(r).toBeLessThanOrEqual(Math.max(r0, NETWORK_DOT_RADIUS) + 1e-9);
            }
        }
    });

    it('turns every point white together, over the whole gathering', () => {
        const T = LAUNCH_TIMELINE_MS;
        expect(gatherInk(T.gatherStart)).toBe(0);
        expect(gatherInk(T.gatherStart + T.gatherStagger + T.gatherSpan)).toBe(1);
        let last = 0;
        for (let t = T.gatherStart; t <= T.lock; t += 10) {
            expect(gatherInk(t)).toBeGreaterThanOrEqual(last);
            last = gatherInk(t);
        }
    });

    it('fills the glyph in over the dots before they go', () => {
        const T = LAUNCH_TIMELINE_MS;
        const filled = T.lock + T.lockSpan / 2;
        expect(lockAmount(filled)).toBe(1);
        expect(dotsAlpha(filled)).toBe(1);
        expect(dotsAlpha(T.lock + T.lockSpan)).toBe(0);
        expect(T.lock + T.lockSpan).toBeLessThanOrEqual(T.zoom);
    });

    it('settles the app to its own size by the end', () => {
        expect(appScale(LAUNCH_TIMELINE_MS.zoom)).toBeGreaterThan(1);
        expect(appScale(LAUNCH_TIMELINE_MS.end)).toBe(1);
    });
});

describe('the welcome network', () => {
    const inks: WelcomeInks = {
        accent: [0.6, 0.7, 0.9],
        lavender: [0.5, 0.5, 0.8],
        red: [1, 0.5, 0.5],
        ink: [1, 1, 1],
    };
    const motion = {
        t: 3.7,
        stakePulse: 0,
        alertShift: 0.4,
        savantWave: 0.37,
        savantOutput: 0.5,
    };

    it('follows the subnet list’s size, kept drawable, and falls back when it is unknown', () => {
        expect(welcomeNodeCount(0)).toBe(DEFAULT_NODE_COUNT);
        expect(welcomeNodeCount(129)).toBe(129);
        expect(welcomeNodeCount(3)).toBe(48);
        expect(welcomeNodeCount(10_000)).toBe(256);
    });

    it('places every node of every scene at a finite, visible-or-faded spot', () => {
        for (const count of [48, 128, 256]) {
            const model = createWelcomeNetworkModel(count);
            const out = new Array(count * NODE_STRIDE);
            for (const scene of Object.values(SCENE)) {
                for (let i = 0; i < count; i++)
                    placeNode(scene, i, model, motion, inks, out, i * NODE_STRIDE);
                for (const value of out) expect(Number.isFinite(value)).toBe(true);
                for (let i = 0; i < count; i++) {
                    const alpha = out[i * NODE_STRIDE + 3];
                    expect(alpha).toBeGreaterThanOrEqual(0);
                    expect(alpha).toBeLessThanOrEqual(1);
                }
            }
        }
    });

    it.each([
        [SCENE.network, 0, 205.33012852301616, 311.97409252210366],
        [SCENE.network, 64, 135.9577393486822, 235.81747383688673],
        [SCENE.stake, 0, 330.45610078490927, 215.9073077824083],
        [SCENE.stake, 64, 195, 194],
        [SCENE.watch, 0, 255.5641818183798, 115.4417712117692],
        [SCENE.watch, 76, 277, 175.8],
        [SCENE.watch, 80, 150, 90],
        [SCENE.watch, 127, 240, 346],
    ])('preserves the opening phone attitude in scene %i, node %i', (scene, i, x, y) => {
        // Captured before removing phone tracking, at its neutral reading and t = 3.7.
        const model = createWelcomeNetworkModel(128);
        const out = new Array(NODE_STRIDE);
        placeNode(scene, i, model, motion, inks, out, 0);
        expect(out[0]).toBeCloseTo(x, 12);
        expect(out[1]).toBeCloseTo(y, 12);
    });

    it('gathers the intro’s lettermark and the keys slide into the same glyph', () => {
        const model = createWelcomeNetworkModel(DEFAULT_NODE_COUNT);
        const glyph = new Array(NODE_STRIDE);
        const keys = new Array(NODE_STRIDE);
        for (let i = 0; i < model.count; i++) {
            placeNode(SCENE.lettermark, i, model, motion, inks, glyph, 0);
            placeNode(SCENE.keys, i, model, motion, inks, keys, 0);
            expect(keys[0]).toBe(glyph[0]);
            expect(keys[1]).toBe(glyph[1]);
        }
    });

    it('fills every neural-net slot and leaves the rest as dust', () => {
        const model = createWelcomeNetworkModel(DEFAULT_NODE_COUNT);
        expect(new Set(model.brainNodes).size).toBe(model.brainNodes.length);
        expect(model.brain.filter(slot => slot >= 0)).toHaveLength(model.brainNodes.length);
    });

    it('swells the stake’s centre only for a moment after a drop lands', () => {
        const samples = Array.from({ length: 400 }, (_, k) => stakePulseAt(k * 0.05, 128));
        expect(Math.max(...samples)).toBeGreaterThan(0.5);
        expect(samples.filter(p => p === 0).length).toBeGreaterThan(0);
    });

    it('fires the alert once, 1.5 s after its slide comes on screen', () => {
        const startedAt = 7.3;
        const step = 1 / 120;
        const crossings: number[] = [];
        let above = alertHeadY(alertShiftAt(startedAt, startedAt)) < ALERTS.threshold;
        for (let t = startedAt + step; t < startedAt + 5; t += step) {
            const now = alertHeadY(alertShiftAt(t, startedAt)) < ALERTS.threshold;
            if (now && !above) crossings.push(t - startedAt);
            above = now;
        }
        expect(crossings).toHaveLength(1);
        expect(crossings[0]).toBeCloseTo(ALERT_FIRES_AFTER_S, 1);
    });
});

describe('the launch network', () => {
    it('shows as many points as the old network did, and keeps the rest for the lettermark', () => {
        const net = createLaunchNetwork(402, 874, 128);
        expect(net.visible).toBe(visiblePointCount(402 * 874));
        expect(net.visible).toBeGreaterThanOrEqual(20);
        expect(net.visible).toBeLessThan(net.count);
    });

    it('links only visible points, near ones, at most two links a point', () => {
        const net = createLaunchNetwork(402, 874, 128);
        expect(net.links.length / 2).toBeLessThanOrEqual(net.visible * 2);
        for (let k = 0; k < net.links.length; k += 2) {
            expect(net.links[k]).toBeLessThan(net.visible);
            expect(net.links[k + 1]).toBeLessThan(net.visible);
        }
    });

    it('is the same frame for anyone drawing the same moment', () => {
        const a = createLaunchNetwork(402, 874, 128);
        const b = createLaunchNetwork(402, 874, 128);
        expect(networkPoint(a, 7, 123_456)).toEqual(networkPoint(b, 7, 123_456));
    });

    it('keeps every point on the screen, bouncing off its edges', () => {
        for (const elapsed of [0, 1e3, 1e6, 1.79e12]) {
            const x = bounce(10, 0.018, elapsed, 402);
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThanOrEqual(402);
        }
    });

    it('fades lines by length and drops those too long', () => {
        expect(lineBand(1)).toBe(0);
        expect(lineBand(NETWORK_LINK_DISTANCE - 1)).toBe(2);
        expect(lineBand(NETWORK_LINK_DISTANCE)).toBe(-1);
    });
});

describe('Savant’s net', () => {
    it('lights one layer after the next, then rests, with no light at the wave’s seam', () => {
        const peaks = SAVANT.layers.map((_, layer) => {
            let best = 0;
            let at = -1;
            for (let k = 0; k < 1000; k++) {
                const light = waveLight(k / 1000, layer);
                if (light > best) [best, at] = [light, k / 1000];
            }
            return at;
        });
        for (let layer = 1; layer < peaks.length; layer++) {
            expect(peaks[layer]).toBeGreaterThan(peaks[layer - 1]);
        }
        const rest = (SAVANT_WAVE_SLOTS - 0.5) / SAVANT_WAVE_SLOTS;
        for (let layer = 0; layer < SAVANT.layers.length; layer++) {
            expect(waveLight(rest, layer)).toBe(0);
            expect(waveLight(0, layer)).toBe(0);
            expect(waveLight(1, layer)).toBe(0);
        }
    });

    it('runs quick while Savant thinks, holds the output while it types, calms when done', () => {
        const thinking = savantPace(SAVANT_CHAT.thinkMs / 2);
        const typing = savantPace(SAVANT_CHAT.thinkMs + SAVANT_CHAT.typeMs / 2);
        const done = savantPace(SAVANT_CHAT.thinkMs + SAVANT_CHAT.typeMs + 2000);
        expect(thinking[1]).toBe(0);
        expect(typing[1]).toBeGreaterThan(0.5);
        expect(done[1]).toBe(0);
        expect(thinking[0]).toBeGreaterThan(typing[0]);
        expect(typing[0]).toBeGreaterThan(done[0]);
        expect(done[0]).toBeGreaterThan(0);
    });
});
