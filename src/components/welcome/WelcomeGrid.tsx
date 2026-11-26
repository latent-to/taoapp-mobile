/**
 * The welcome screen's ground: graph paper drawn in dots, barely there. Every fifth dot each
 * way is a little larger, the way the heavier lines of millimetre paper are. The paper slides
 * a little with every page, and once a block (12 s) a faint light
 * runs down it.
 *
 * The dots are one path built once; moving the paper is a translate, and the block's light is
 * the same path painted again through a gradient band — nothing is rebuilt per frame.
 */
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Group, LinearGradient, Path, Skia, vec } from '@shopify/react-native-skia';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { inkFromHex } from '@/src/lib/welcome/network-scenes';

/** The distance between two dots, and how many make one heavier cell. */
const PITCH = 22;
const MAJOR_EVERY = 5;
const MAJOR = PITCH * MAJOR_EVERY;
const DOT_RADIUS = { minor: 0.75, major: 1.2 } as const;
/** How far the paper slides per page. */
const SLIDE_PER_PAGE = PITCH * 1.5;
/** Seconds between blocks, how long the light takes to run down, and how wide it is. */
const BLOCK_SECONDS = 12;
const SWEEP_SECONDS = 2.4;
const BAND = 140;

interface WelcomeGridProps {
    width: number;
    height: number;
    /** Seconds of ambient motion. */
    clock: SharedValue<number>;
    /** The pager's position, always growing: the paper slides on with every page. */
    progress: SharedValue<number>;
    /** 1 while the screen stands, 0 once it has left. */
    presence: SharedValue<number>;
    /** Under Reduce Motion the paper stands still and no light runs. */
    still: boolean;
    ink: string;
    accent: string;
    /** How strong the dots are: the minor ones; the heavier ones are twice that. */
    strength: number;
}

function dots(width: number, height: number, major: boolean) {
    const builder = Skia.PathBuilder.Make();
    const radius = major ? DOT_RADIUS.major : DOT_RADIUS.minor;
    // One heavier cell of margin each way, so the paper can slide by a whole cell.
    for (let y = -MAJOR; y <= height + MAJOR; y += PITCH) {
        for (let x = -MAJOR; x <= width + MAJOR; x += PITCH) {
            const onMajor =
                Math.round(x / PITCH) % MAJOR_EVERY === 0 &&
                Math.round(y / PITCH) % MAJOR_EVERY === 0;
            if (onMajor === major) builder.addCircle(x, y, radius);
        }
    }
    return builder.build();
}

function wrapped(value: number, period: number): number {
    'worklet';
    return ((value % period) + period) % period;
}

export function WelcomeGrid({
    width,
    height,
    clock,
    progress,
    presence,
    still,
    ink,
    accent,
    strength,
}: WelcomeGridProps) {
    const minor = useMemo(() => dots(width, height, false), [width, height]);
    const major = useMemo(() => dots(width, height, true), [width, height]);
    const all = useMemo(() => {
        const builder = Skia.PathBuilder.Make();
        builder.addPath(minor);
        builder.addPath(major);
        return builder.build();
    }, [minor, major]);

    // The light fades to the accent itself, see-through, so its edges never darken.
    const band = useMemo(() => {
        const [r, g, b] = inkFromHex(accent).map(c => Math.round(c * 255));
        return [`rgba(${r}, ${g}, ${b}, 0)`, accent, `rgba(${r}, ${g}, ${b}, 0)`];
    }, [accent]);

    // How far the paper has slid: slid by whole heavier cells it looks the same, so the
    // offset wraps at one.
    // `still` and the height are props: listed, so a change re-runs these at once.
    const offset = useDerivedValue(() => {
        if (still) return 0;
        return wrapped(progress.value * SLIDE_PER_PAGE, MAJOR);
    }, [still, progress]);
    const transform = useDerivedValue(() => [{ translateX: -offset.value }]);
    const opacity = useDerivedValue(() => presence.value);
    // The light's centre on the paper, from above the screen to below it.
    const sweep = useDerivedValue(() => {
        if (still || presence.value === 0) return -BAND * 2;
        const since = clock.value % BLOCK_SECONDS;
        if (since >= SWEEP_SECONDS) return -BAND * 2;
        return -BAND + (since / SWEEP_SECONDS) * (height + BAND * 2);
    }, [still, height, presence, clock]);
    // The paper only slides horizontally, so the light stays on the screen's coordinates.
    const hiddenStart = useMemo(() => vec(0, -BAND * 2 - BAND / 2), []);
    const hiddenEnd = useMemo(() => vec(0, -BAND * 2 + BAND / 2), []);
    const lightStart = useDerivedValue(() => {
        if (sweep.value === -BAND * 2) return hiddenStart;
        return vec(0, sweep.value - BAND / 2);
    });
    const lightEnd = useDerivedValue(() => {
        if (sweep.value === -BAND * 2) return hiddenEnd;
        return vec(0, sweep.value + BAND / 2);
    });

    if (width <= 0 || height <= 0) return null;
    return (
        <View pointerEvents="none" style={StyleSheet.absoluteFill} accessible={false}>
            <Canvas style={StyleSheet.absoluteFill}>
                <Group opacity={opacity}>
                    <Group transform={transform}>
                        <Path path={minor} color={ink} opacity={strength} />
                        <Path path={major} color={ink} opacity={strength * 2} />
                        <Path path={all} opacity={0.5}>
                            <LinearGradient start={lightStart} end={lightEnd} colors={band} />
                        </Path>
                    </Group>
                </Group>
            </Canvas>
        </View>
    );
}
