import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import { lerp, smooth, welcomeFrameStep } from '../motion';
import {
    ALERTS,
    alertHeadY,
    alertShiftAt,
    createWelcomeNetworkModel,
    NODE_STRIDE,
    placeBlendedNode,
    placeNode,
    savantPace,
    SCENE,
    type WelcomeInks,
} from '../network-scenes';

const root = path.resolve(__dirname, '../../../..');
const screen = 'src/screens/WelcomeScreen.tsx';
const network = 'src/components/welcome/WelcomeNetwork.tsx';
const launch = 'src/components/welcome/LaunchNetwork.tsx';
const art = 'src/components/welcome/WelcomeSlideArt.tsx';
const grid = 'src/components/welcome/WelcomeGrid.tsx';
const source = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

// Execute the actual worklet bodies without mounting native React/Skia in Node.
function worklet(file: string, name: string, scope: Record<string, unknown>) {
    const parsed = ts.createSourceFile(
        file,
        source(file),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
    );
    let callback: ts.Expression | undefined;
    function visit(node: ts.Node) {
        if (
            ts.isVariableDeclaration(node) &&
            node.name.getText(parsed) === name &&
            node.initializer &&
            ts.isCallExpression(node.initializer)
        ) {
            callback = node.initializer.arguments[0];
        }
        ts.forEachChild(node, visit);
    }
    visit(parsed);
    if (!callback) throw new Error(`Missing worklet: ${name}`);
    const js = ts.transpile(`return (${callback.getText(parsed)})`, {
        target: ts.ScriptTarget.ES2022,
    });
    return new Function(...Object.keys(scope), js)(...Object.values(scope));
}
const shared = <T>(value: T) => ({ value });
const unreadable = {
    get value(): never {
        throw new Error('Invisible layer read animated data');
    },
};

function welcomeFrame() {
    const scope = {
        welcomeFrameStep,
        frameElapsedMs: shared(0),
        frameBudgetMs: shared(0),
        clock: shared(0),
        progress: shared(0),
        intro: shared(1),
        exit: shared(0),
        wrap: shared(0),
        laps: shared(0),
        drawnProgress: shared(0),
        drawnIntro: shared(0),
        drawnExit: shared(0),
        drawnWrap: shared(0),
        drawnDrift: shared(0),
        savantStartedAt: shared(0),
        savantWave: shared(0),
        savantOutput: shared(0),
        savantPace,
        alertIndex: 6,
        alertStartedAt: shared(0),
        alertFiredAt: shared(-10),
        alertAbove: shared(true),
        alertHeadY,
        alertShiftAt,
        ALERTS,
        scheduleOnRN: jest.fn(),
        fireAlert: jest.fn(),
    };
    const run = worklet(screen, 'onFrame', scope);
    return { scope, tick: (ms: number | null) => run({ timeSincePreviousFrame: ms }) };
}

describe('welcome frame budget', () => {
    it.each([60, 75, 90, 120, 144])(
        'keeps real elapsed time at %i Hz with 60 publications per second',
        hz => {
            const { scope, tick } = welcomeFrame();
            let updates = 0;
            for (let i = 0; i < hz; i++) {
                const before = scope.clock.value;
                tick(1000 / hz);
                if (scope.clock.value !== before) updates++;
            }
            expect(updates).toBe(60);
            expect(scope.clock.value).toBeCloseTo(1, 12);
        }
    );

    it('skips frames below the deadline tolerance and uses all elapsed time', () => {
        const { scope, tick } = welcomeFrame();
        scope.progress.value = 2.25;
        scope.intro.value = 0.75;
        scope.exit.value = 0.2;
        scope.wrap.value = 0.4;
        scope.laps.value = 7;
        for (const ms of [5, 7]) tick(ms);
        expect(scope.clock.value).toBe(0);
        expect(scope.drawnProgress.value).toBe(0);
        expect(scope.drawnIntro.value).toBe(0);
        expect(scope.savantWave.value).toBe(0);
        expect(scope.scheduleOnRN).not.toHaveBeenCalled();
        tick(7);
        expect(scope.clock.value).toBeCloseTo(0.019, 12);
        expect(scope.drawnProgress.value).toBe(2.25);
        expect(scope.drawnIntro.value).toBe(0.75);
        expect(scope.drawnExit.value).toBe(0.2);
        expect(scope.drawnWrap.value).toBe(0.4);
        expect(scope.drawnDrift.value).toBe(9.65);
    });

    it('publishes the first frame on mount and resume, discarding time away', () => {
        const { scope, tick } = welcomeFrame();
        scope.progress.value = 3;
        tick(null);
        expect(scope.drawnProgress.value).toBe(3);
        expect(scope.clock.value).toBeCloseTo(1 / 60, 12);
        tick(5);
        scope.progress.value = 4;
        tick(null);
        expect(scope.drawnProgress.value).toBe(4);
        expect(scope.clock.value).toBeCloseTo(2 / 60, 12);
        tick(250);
        expect(scope.clock.value).toBeCloseTo(2 / 60 + 0.05, 12);
    });
    it('carries timestamp jitter without halving cadence or changing speed', () => {
        const { scope, tick } = welcomeFrame();
        let updates = 0;
        for (let i = 0; i < 600; i++) {
            const before = scope.clock.value;
            tick(1000 / 60 + (i % 2 === 0 ? -1.5 : 1.5));
            if (scope.clock.value !== before) updates++;
        }
        expect(updates).toBe(600);
        expect(scope.clock.value).toBeCloseTo(10, 10);
    });

    it('fires the alert on its original cue with the capped clock', () => {
        const { scope, tick } = welcomeFrame();
        scope.progress.value = scope.alertIndex;
        scope.alertAbove.value = alertHeadY(alertShiftAt(0, 0)) < ALERTS.threshold;
        for (let i = 0; i < 600; i++) tick(1000 / 120);
        expect(scope.scheduleOnRN).toHaveBeenCalledTimes(1);
        expect(scope.alertFiredAt.value).toBeCloseTo(1.5, 1);
    });

    it('samples the launch wall clock only at the capped cadence', () => {
        const clock = shared(0);
        let now = 10000;
        const run = worklet(launch, 'onFrame', {
            clock,
            frameElapsedMs: shared(0),
            frameBudgetMs: shared(0),
            welcomeFrameStep,
            Date: { now: () => now },
        });
        run({ timeSincePreviousFrame: null });
        expect(clock.value).toBe(now);
        for (let i = 1; i <= 120; i++) {
            const before = clock.value;
            now += 1000 / 120;
            run({ timeSincePreviousFrame: 1000 / 120 });
            if (i % 2 === 1) expect(clock.value).toBe(before);
            else expect(clock.value).toBe(now);
        }
    });
});

describe('grid motion', () => {
    it.each([0, 1, 3.5, 7, -1])('keeps horizontal page drift at %s pages', progress => {
        const offset = worklet(grid, 'offset', {
            still: false,
            progress: shared(progress),
            SLIDE_PER_PAGE: 33,
            MAJOR: 110,
            wrapped: (value: number, period: number) => ((value % period) + period) % period,
        })();
        expect(offset).toBe((((progress * 33) % 110) + 110) % 110);
        expect(worklet(grid, 'transform', { offset: shared(offset) })()).toEqual([
            { translateX: -offset },
        ]);
    });

    it('holds the paper still without reading pager motion', () => {
        expect(worklet(grid, 'offset', { still: true, progress: unreadable })()).toBe(0);
    });

    it('keeps the sweep band centered vertically on the screen', () => {
        const scope = {
            sweep: shared(200),
            BAND: 140,
            vec: (x: number, y: number) => ({ x, y }),
        };
        expect(worklet(grid, 'lightStart', scope)()).toEqual({ x: 0, y: 130 });
        expect(worklet(grid, 'lightEnd', scope)()).toEqual({ x: 0, y: 270 });
    });
});

describe('invisible readers', () => {
    const emptyPath = {};
    const scope = {
        emptyPath,
        weight: () => 0,
        SCENE,
        progress: shared(0),
        wrap: shared(0),
        presence: shared(1),
        clock: unreadable,
        nodes: unreadable,
        savantWave: unreadable,
        savantOutput: unreadable,
        alertFiredAt: unreadable,
        alertStartedAt: unreadable,
        flare: unreadable,
    };
    it.each([
        'sphereEdges',
        'drops',
        'stakeRing',
        'sparks',
        'brainEdges',
        'brainLit0',
        'brainLit1',
        'brainLit2',
        'scanLine',
        'watchScreen',
        'alertHead',
    ])('%s skips geometry and animation inputs', name => {
        const run = worklet(network, name, scope);
        expect(run()).toBe(emptyPath);
        expect(run()).toBe(emptyPath);
    });
    it.each([
        'ringOpacity',
        'brainLitOpacity0',
        'brainLitOpacity1',
        'brainLitOpacity2',
        'flare',
        'headOpacity',
    ])('%s skips animation inputs', name => {
        expect(worklet(network, name, scope)()).toBe(0);
    });
    it.each([0, 1, 2])('does not rebuild unlit brain links (%i)', i => {
        expect(
            worklet(network, `brainLit${i}`, {
                ...scope,
                weight: () => 1,
                [`brainLitOpacity${i}`]: shared(0),
            })({})
        ).toBe(emptyPath);
    });
    it('does not read Savant clock off slide', () => {
        const stillTurn = [{ rotate: 0 }];
        expect(
            worklet(art, 'turn', {
                visible: shared(false),
                reduced: false,
                clock: unreadable,
                stillTurn,
            })()
        ).toBe(stillTurn);
    });
    it('does not read the grid clock when still or hidden, and reuses offscreen sweep points', () => {
        for (const [still, shown] of [
            [true, 1],
            [false, 0],
        ]) {
            expect(
                worklet(grid, 'sweep', {
                    still,
                    presence: shared(shown),
                    clock: unreadable,
                    BAND: 140,
                })()
            ).toBe(-280);
        }
        for (const [name, hidden] of [
            ['lightStart', 'hiddenStart'],
            ['lightEnd', 'hiddenEnd'],
        ]) {
            const point = { x: 0, y: -280 };
            expect(
                worklet(grid, name, {
                    sweep: shared(-280),
                    BAND: 140,
                    [hidden]: point,
                })()
            ).toBe(point);
        }
    });
});

const inks: WelcomeInks = {
    accent: [0.6, 0.7, 0.9],
    lavender: [0.5, 0.5, 0.8],
    red: [1, 0.5, 0.5],
    ink: [1, 1, 1],
};
const motion = {
    t: 3.7,
    stakePulse: 0.2,
    alertShift: 0.4,
    savantWave: 0.37,
    savantOutput: 0.5,
};
describe('contributing node placement', () => {
    it('matches the original two-scene interpolation, including reduced motion and last-to-first wrap', () => {
        const model = createWelcomeNetworkModel(128);
        const scenes = [
            SCENE.network,
            SCENE.stake,
            SCENE.swap,
            SCENE.savant,
            SCENE.keys,
            SCENE.watch,
            SCENE.alerts,
        ];
        const a = new Array(NODE_STRIDE),
            b = new Array(NODE_STRIDE),
            scratch = new Array(NODE_STRIDE);
        const out = new Array(model.count * NODE_STRIDE);
        let largestError = 0;
        for (let k = 0; k < scenes.length; k++) {
            const first = scenes[k],
                second = scenes[(k + 1) % scenes.length];
            for (const f of [0, 0.001, 0.1, 0.3, 0.5, 0.8, 0.999, 1]) {
                for (const reduced of [false, true]) {
                    for (let i = 0; i < model.count; i++) {
                        placeNode(first, i, model, motion, inks, a, 0);
                        placeNode(second, i, model, motion, inks, b, 0);
                        placeBlendedNode(
                            first,
                            second,
                            f,
                            reduced,
                            i,
                            model,
                            motion,
                            inks,
                            out,
                            scratch
                        );
                        const e = smooth((f - model.delay[i] * 0.35) / 0.65);
                        for (let c = 0; c < NODE_STRIDE; c++) {
                            const expected = reduced
                                ? (f < 0.5 ? a[c] : b[c]) * (c === 3 ? Math.abs(f * 2 - 1) : 1)
                                : lerp(a[c], b[c], e);
                            largestError = Math.max(
                                largestError,
                                Math.abs(out[i * NODE_STRIDE + c] - expected)
                            );
                        }
                    }
                }
            }
        }
        expect(largestError).toBeLessThan(1e-12);
    });

    it.each([false, true])('never places the zero-weight scene (reduced=%s)', reduced => {
        const model = createWelcomeNetworkModel(48);
        const out = new Array(48 * NODE_STRIDE),
            scratch = new Array(NODE_STRIDE);
        const forbidden = Object.defineProperty({ ...model }, 'sphere', {
            get(): never {
                throw new Error('Placed zero-weight scene');
            },
        });
        for (let i = 0; i < model.count; i++) {
            placeBlendedNode(
                SCENE.stake,
                SCENE.network,
                0,
                reduced,
                i,
                forbidden,
                motion,
                inks,
                out,
                scratch
            );
            placeBlendedNode(
                SCENE.network,
                SCENE.stake,
                1,
                reduced,
                i,
                forbidden,
                motion,
                inks,
                out,
                scratch
            );
        }
        expect(out.every(Number.isFinite)).toBe(true);
    });

    it('keeps the intro invisible and skips unrelated motion inputs', () => {
        const model = createWelcomeNetworkModel(48);
        const run = worklet(network, 'nodes', {
            last: 0,
            progress: shared(0),
            wrap: shared(0),
            scenes: [SCENE.network],
            clock: shared(0),
            intro: shared(0),
            exit: shared(0),
            count: model.count,
            model,
            inks,
            reduced: false,
            NODE_STRIDE,
            SCENE,
            savantWave: unreadable,
            savantOutput: unreadable,
            alertStartedAt: unreadable,
            placeBlendedNode,
            placeNode,
            smooth,
            lerp,
        });
        const result = run();
        expect(
            result
                .filter((_: number, i: number) => i % NODE_STRIDE === 3)
                .every((a: number) => a === 0)
        ).toBe(true);
    });
});

describe('node picture recording', () => {
    it.each([false, true])(
        'keeps halo/dot order, geometry, colors and blending (dark=%s)',
        dark => {
            const d = [
                12, 34, 2.1, 0.8, 0.15, 0.65, 0.93, 1, 56, 78, 1.2, 0.005, 1, 0, 0, 0, 90, 12, 3.4,
                1.2, 0.91, 0.73, 0.56, 1,
            ];
            const rings = [
                { radius: 3.4, share: 0.45 },
                { radius: 2.2, share: 0.55 },
            ];
            const halo = dark ? 0.16 : 0.1;
            const commands: unknown[] = [];
            let blend = '';
            let color: number[] = [];
            const paint = {
                setBlendMode: (next: string) => {
                    blend = next;
                },
                setColor: (next: Float32Array) => {
                    color = Array.from(next);
                },
            };
            const run = worklet(network, 'nodePicture', {
                nodes: shared(d),
                count: 3,
                NODE_STRIDE,
                HALO_RINGS: rings,
                halo,
                dark,
                nodePaint: paint,
                BlendMode: { Screen: 'screen', SrcOver: 'srcOver' },
                Skia: {
                    PictureRecorder: () => ({
                        beginRecording: () => ({
                            drawCircle: (x: number, y: number, r: number) => {
                                commands.push({ x, y, r, blend, color });
                            },
                        }),
                        finishRecordingAsPicture: () => commands,
                    }),
                },
            });
            run();
            const expected: unknown[] = [];
            for (const ring of [...rings, { radius: 1, share: 1 }]) {
                const dot = ring.radius === 1;
                for (const i of [0, 2]) {
                    const o = i * NODE_STRIDE;
                    const alpha = Math.min(1, d[o + 3]) * (dot ? 1 : halo * ring.share);
                    expected.push({
                        x: d[o],
                        y: d[o + 1],
                        r: d[o + 2] * ring.radius,
                        blend: !dot && dark ? 'screen' : 'srcOver',
                        color: Array.from(Float32Array.of(d[o + 4], d[o + 5], d[o + 6], alpha)),
                    });
                }
            }
            expect(commands).toEqual(expected);
            // The same paint starts its next recording in the correct halo blend mode.
            commands.length = 0;
            run();
            expect(commands).toEqual(expected);
        }
    );
});

// Evaluate the hook registration as well as its body: rerenders must retain the callback.
it.each([screen, launch])('keeps the frame callback registered across rerenders: %s', file => {
    const tree = ts.createSourceFile(
        file,
        source(file),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
    );
    let initializer: ts.Expression | undefined;
    function visit(node: ts.Node) {
        if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'onFrame')
            initializer = node.initializer;
        ts.forEachChild(node, visit);
    }
    visit(tree);
    const harness = new ReactHookHarness();
    const { scope } = welcomeFrame();
    const bindings = { ...scope, useCallback: harness.useCallback.bind(harness) };
    const evaluate = new Function(
        ...Object.keys(bindings),
        ts.transpile(`return (${initializer!.getText(tree)})`, { target: ts.ScriptTarget.ES2022 })
    );
    const first = harness.render(() => evaluate(...Object.values(bindings)));
    scope.progress.value = 2;
    expect(harness.render()).toBe(first);
    expect(harness.render()).toBe(first);
});

it.each([false, true])(
    'selects live art values while sampling is off (Reduce Motion: %s)',
    reducedMotion => {
        const tree = ts.createSourceFile(
            screen,
            source(screen),
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TSX
        );
        const values: Record<string, any> = { motionOn: false, reducedMotion };
        for (const name of ['progress', 'intro', 'exit', 'wrap', 'drift', 'presence']) {
            values[name] = shared(0.4);
            values['drawn' + name[0].toUpperCase() + name.slice(1)] = shared(-1);
        }
        let checked = 0;
        function visit(node: ts.Node) {
            if (
                ts.isJsxAttribute(node) &&
                ['progress', 'intro', 'exit', 'wrap', 'presence'].includes(
                    node.name.getText(tree)
                ) &&
                node.initializer &&
                ts.isJsxExpression(node.initializer) &&
                node.initializer.expression &&
                ts.isConditionalExpression(node.initializer.expression)
            ) {
                const evaluate = new Function(
                    ...Object.keys(values),
                    'return (' + node.initializer.expression.getText(tree) + ')'
                );
                const live = evaluate(...Object.values(values));
                expect(live.value).toBe(0.4);
                live.value = 0.9; // unfocused autoplay/wrap or swipe-back before the next sampled frame
                expect(evaluate(...Object.values(values)).value).toBe(0.9);
                live.value = 0.4;
                checked++;
            }
            ts.forEachChild(node, visit);
        }
        visit(tree);
        expect(checked).toBe(6);
    }
);
