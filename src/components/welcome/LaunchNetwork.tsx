/**
 * The launch reveal's waiting network on its ground: points drifting and bouncing off the
 * edges, thin lines between the near ones, pulses running along a few lines, a few points
 * glowing in turn.
 *
 * Drawn by the reveal while it waits and by every App Lock screen. Both place every point
 * from `launch-network.ts` and the wall clock, so lifting the lock screen shows the frame it
 * was showing, and the reveal gathers the points from there.
 */
import { useCallback, useEffect, useMemo } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { BlurMask, Canvas, Circle, Group, Path, Skia } from '@shopify/react-native-skia';
import {
    useDerivedValue,
    useFrameCallback,
    useSharedValue,
    type SharedValue,
    type FrameInfo,
} from 'react-native-reanimated';
import { welcomeFrameStep } from '@/src/lib/welcome/motion';
import {
    createLaunchNetwork,
    envelope,
    lineBand,
    lineBandOpacity,
    NETWORK_DOT_OPACITY,
    NETWORK_LINE_BANDS,
    NETWORK_LINE_WIDTH,
    NETWORK_PULSES,
    NETWORK_TINTS,
    networkPoint,
    networkRadius,
    pulseProgress,
    tintProgress,
    type LaunchNetwork as Network,
} from '@/src/lib/welcome/launch-network';
import { DEFAULT_NODE_COUNT } from '@/src/lib/welcome/network-scenes';
import darkColors, { cinematicColors } from '@/src/theme';

/** The network for this window: the same on the lock screen and in the reveal. */
export function useLaunchNetwork(): Network {
    const { width, height } = useWindowDimensions();
    return useMemo(() => createLaunchNetwork(width, height, DEFAULT_NODE_COUNT), [width, height]);
}

/** The wall-clock moment to draw: now, or a fixed one when the network stands still. */
function moment(still: boolean, tick: number): number {
    'worklet';
    return still || tick < 0 ? 0 : tick;
}

/** The lines of one strength band, between linked points as they stand at `nowMs`. */
export function addNetworkLines(
    builder: { moveTo(x: number, y: number): unknown; lineTo(x: number, y: number): unknown },
    net: Network,
    band: number,
    nowMs: number
): void {
    'worklet';
    for (let k = 0; k < net.links.length; k += 2) {
        const a = networkPoint(net, net.links[k], nowMs);
        const b = networkPoint(net, net.links[k + 1], nowMs);
        if (lineBand(Math.hypot(a[0] - b[0], a[1] - b[1])) !== band) continue;
        builder.moveTo(a[0], a[1]);
        builder.lineTo(b[0], b[1]);
    }
}

function LineBand({
    net,
    band,
    clock,
    still,
}: {
    net: Network;
    band: number;
    clock: SharedValue<number>;
    still: boolean;
}) {
    // The props it draws from are listed, so a new window or `still` rebuilds the path.
    const path = useDerivedValue(() => {
        'worklet';
        const builder = Skia.PathBuilder.Make();
        addNetworkLines(builder, net, band, still ? 0 : moment(false, clock.value));
        return builder.build();
    }, [net, band, still, clock]);
    return (
        <Path
            path={path}
            style="stroke"
            strokeWidth={NETWORK_LINE_WIDTH}
            color={cinematicColors.accent}
            opacity={lineBandOpacity(band)}
        />
    );
}

function Pulse({ net, k, clock }: { net: Network; k: number; clock: SharedValue<number> }) {
    const cx = useDerivedValue(() => {
        const now = moment(false, clock.value);
        const p = pulseProgress(net, k, now);
        if (p > 1) return 0;
        const a = networkPoint(net, net.links[k * 2], now);
        const b = networkPoint(net, net.links[k * 2 + 1], now);
        return a[0] + (b[0] - a[0]) * p;
    });
    const cy = useDerivedValue(() => {
        const now = moment(false, clock.value);
        const p = pulseProgress(net, k, now);
        if (p > 1) return 0;
        const a = networkPoint(net, net.links[k * 2], now);
        const b = networkPoint(net, net.links[k * 2 + 1], now);
        return a[1] + (b[1] - a[1]) * p;
    });
    const opacity = useDerivedValue(() => {
        const p = pulseProgress(net, k, moment(false, clock.value));
        return p <= 1 ? envelope(p) * 0.8 : 0;
    });
    return (
        <Group opacity={opacity}>
            <Circle cx={cx} cy={cy} r={2} color={cinematicColors.accent} />
        </Group>
    );
}

function Tint({ net, k, clock }: { net: Network; k: number; clock: SharedValue<number> }) {
    const cx = useDerivedValue(() => networkPoint(net, k, moment(false, clock.value))[0]);
    const cy = useDerivedValue(() => networkPoint(net, k, moment(false, clock.value))[1]);
    const opacity = useDerivedValue(() => {
        const p = tintProgress(net, k, moment(false, clock.value));
        return p <= 1 ? envelope(p) * 0.5 : 0;
    });
    const r = useDerivedValue(() => {
        const p = tintProgress(net, k, moment(false, clock.value));
        return 1.5 + envelope(p) * 1.2;
    });
    return (
        <Group opacity={opacity}>
            <Circle cx={cx} cy={cy} r={r} color={darkColors.accent.secondary}>
                <BlurMask blur={6} style="solid" />
            </Circle>
        </Group>
    );
}

/** `still`: Reduce Motion or the effects off — the network stands, without pulses. */
export function LaunchNetwork({ still = false }: { still?: boolean }) {
    const net = useLaunchNetwork();
    // A tick to redraw by; the points themselves follow the wall clock.
    const clock = useSharedValue(Date.now());
    const frameBudgetMs = useSharedValue(0);
    const frameElapsedMs = useSharedValue(0);
    const onFrame = useCallback(
        (info: FrameInfo) => {
            'worklet';
            const next = welcomeFrameStep(
                frameBudgetMs.value,
                frameElapsedMs.value,
                info.timeSincePreviousFrame
            );
            frameBudgetMs.value = next.budget;
            frameElapsedMs.value = next.elapsed;
            if (next.dt === 0) return;
            clock.value = Date.now();
        },
        [clock, frameBudgetMs, frameElapsedMs]
    );
    const frame = useFrameCallback(onFrame, false);
    useEffect(() => {
        frame.setActive(!still);
        return () => frame.setActive(false);
    }, [frame, still]);
    // As the bands: a new window or `still` redraws the points, not only a clock tick.
    const dots = useDerivedValue(() => {
        'worklet';
        const builder = Skia.PathBuilder.Make();
        const now = still ? 0 : moment(false, clock.value);
        for (let i = 0; i < net.visible; i++) {
            const p = networkPoint(net, i, now);
            builder.addCircle(p[0], p[1], networkRadius(net, i, now));
        }
        return builder.build();
    }, [net, still, clock]);
    const bands = Array.from({ length: NETWORK_LINE_BANDS }, (_, band) => band);
    const pulses = Math.min(NETWORK_PULSES, net.links.length / 2);
    return (
        <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
            {bands.map(band => (
                <LineBand key={band} net={net} band={band} clock={clock} still={still} />
            ))}
            {still
                ? null
                : Array.from({ length: pulses }, (_, k) => (
                      <Pulse key={`p${k}`} net={net} k={k} clock={clock} />
                  ))}
            <Path path={dots} color={cinematicColors.accent} opacity={NETWORK_DOT_OPACITY} />
            {still
                ? null
                : Array.from({ length: NETWORK_TINTS }, (_, k) => (
                      <Tint key={`t${k}`} net={net} k={k} clock={clock} />
                  ))}
        </Canvas>
    );
}
