/**
 * The ground a screen stands on: its background, washed from the top with one colour that
 * fades out down the screen — the way a watch page carries its own. The wash belongs to the
 * screen, not to the content: it stays put while the content scrolls.
 *
 * Every opaque surface laid on the ground (a pinned title band, a header row, a pinned list
 * header, a loading cover) paints exactly its own slice of the same wash over its own fill,
 * so the wash runs through them without a seam. A slice is placed by the surface's offset
 * from the screen's top edge: measured for a surface that stays put (and again when it is
 * laid out anew), driven by the scroll for one that pins (`useStickyGroundY`): by the very
 * value React Native pins the row with, handed down by `StickyGroundHeader`, so the slice
 * and its row move as one, frame for frame.
 */
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import {
    Animated,
    StyleSheet,
    View,
    useWindowDimensions,
    type LayoutChangeEvent,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    type ScrollViewInstance,
    type ViewInstance,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { groundWashGradient, stickyGroundRange } from '@/src/lib/screen-ground';
import {
    GroundContext,
    type GroundLayer,
    type GroundValue,
} from '@/src/components/ui/screen-ground-context';
import { alpha, useTheme } from '@/src/theme';

/**
 * React Native's own pinned-row wrapper — what a ScrollView wraps a sticky child in unless
 * told otherwise. Shipped untyped; it takes the ScrollView's sticky props (and its ref).
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ScrollViewStickyHeader: React.ComponentType<StickyHeaderProps> =
    require('react-native/Libraries/Components/ScrollView/ScrollViewStickyHeader').default;

/** What a ScrollView hands its sticky-header component; only the scroll is read here. */
interface StickyHeaderProps {
    readonly scrollAnimatedValue: Animated.Value;
    readonly [prop: string]: unknown;
}

/** How long the wash takes to turn into another account's colour. */
const GROUND_CROSSFADE_MS = 300;

/** A list's rest place for its pinned row (`useStickyGroundY`). */
export interface StickyGroundSource {
    readonly restY: number;
    readonly listRef: React.RefObject<ScrollHost | null>;
    /** Bumped on every layout of the list: the slice measures where its top now is. */
    readonly listLayout: number;
}

/** A list the ground can place: an (Animated) FlatList or ScrollView. */
interface ScrollHost {
    getNativeScrollRef?: () => ScrollViewInstance | null;
}

const StickyGroundContext = createContext<StickyGroundSource | null>(null);

/** Holds the screen's wash and turns it into a new colour by crossfading the layers. */
export function ScreenGroundProvider({
    tint,
    drawn,
    frameRef,
    children,
}: {
    tint: string;
    /** False draws nothing at all: every slice is null, as on a screen without a ground. */
    drawn: boolean;
    frameRef: React.RefObject<ViewInstance | null>;
    children: React.ReactNode;
}) {
    // The window's height, not the frame's: a keyboard shrinking the frame does not
    // stretch the wash; turning the phone does, as it should.
    const { height } = useWindowDimensions();
    const { themeMode } = useTheme();
    const reducedMotion = useReducedMotion();
    const nextKey = useRef(0);
    const [layers, setLayers] = useState<GroundLayer[]>(() => [
        { key: nextKey.current++, color: tint, opacity: new Animated.Value(1) },
    ]);

    useEffect(() => {
        setLayers(current => {
            if (current[current.length - 1]?.color === tint) return current;
            const layer = { key: nextKey.current++, color: tint, opacity: new Animated.Value(0) };
            return [...current, layer];
        });
    }, [tint]);

    // A real crossfade: each wash is translucent, so the old one fades out while the new one
    // fades in — left at full strength under it, it would show through and then vanish in
    // one frame when it is dropped.
    useEffect(() => {
        if (layers.length < 2) return;
        const top = layers[layers.length - 1];
        const settle = () => setLayers(current => current.slice(current.indexOf(top)));
        if (reducedMotion) {
            top.opacity.setValue(1);
            settle();
            return;
        }
        const animation = Animated.parallel(
            layers.map(layer =>
                Animated.timing(layer.opacity, {
                    toValue: layer === top ? 1 : 0,
                    duration: GROUND_CROSSFADE_MS,
                    useNativeDriver: true,
                })
            )
        );
        animation.start(({ finished }) => {
            if (finished) settle();
        });
        return () => animation.stop();
    }, [layers, reducedMotion]);

    // Softer on the light page, where the same wash would crowd dark text.
    const strength = parseInt(themeMode === 'dark' ? alpha.overlay : alpha.soft, 16) / 255;
    const value = useMemo<GroundValue | null>(
        () => (drawn ? { frameRef, height, layers, strength } : null),
        [drawn, frameRef, height, layers, strength]
    );
    return <GroundContext.Provider value={value}>{children}</GroundContext.Provider>;
}

/** The scroll a pinned row is pinned by, inside its sticky wrapper (`StickyGroundHeader`). */
const PinnedScrollContext = createContext<Animated.Value | null>(null);

/**
 * A list's sticky-header component (`StickyHeaderComponent={StickyGroundHeader}`): React
 * Native's own pinned-row wrapper, handing the scroll it pins the row by to the slice inside.
 * One value drives both the row and its slice — no second tie to the scroll, which React
 * Native's event bookkeeping can drop (a ScrollView letting go of its own tie removes the
 * only one left on the view, whoever's it is: RCTNativeAnimatedNodesManager), leaving the
 * slice still until the scroll ends.
 */
export function StickyGroundHeader(props: StickyHeaderProps) {
    return (
        <PinnedScrollContext.Provider value={props.scrollAnimatedValue}>
            <ScrollViewStickyHeader {...props} />
        </PinnedScrollContext.Provider>
    );
}

/** Hands a list's rest place to the one pinned surface inside it. */
export function StickyGround({
    source,
    children,
}: {
    source: StickyGroundSource;
    children: React.ReactNode;
}) {
    return <StickyGroundContext.Provider value={source}>{children}</StickyGroundContext.Provider>;
}

/**
 * A surface's slice of the wash, under its content and over its own fill — its first child.
 * Nothing outside a screen with a ground: the surface looks exactly as before.
 *
 * `sticky` places it by the scroll (the pinned header of a list), re-measured whenever the
 * list is laid out again; otherwise it is measured against the screen's frame when it
 * appears and when it is laid out again — the fixed chrome of a screen (its title band,
 * header row, loading cover), which nothing above it can move. `offset` is where the surface starts inside the pinned
 * cell, when it does not start at its top.
 */
export function GroundFill({ sticky = false, offset = 0 }: { sticky?: boolean; offset?: number }) {
    const groundValue = useContext(GroundContext);
    const source = useContext(StickyGroundContext);
    const pinnedScroll = useContext(PinnedScrollContext);
    const ref = useRef<ViewInstance>(null);
    // Measured against the screen's frame: the surface itself, or — pinned — its list's top.
    const [measuredY, setMeasuredY] = useState<number | null>(null);
    const placedByScroll = sticky && source !== null && pinnedScroll !== null;

    const measure = useCallback(() => {
        const frame = groundValue?.frameRef.current;
        const target = placedByScroll
            ? source?.listRef.current?.getNativeScrollRef?.()
            : ref.current;
        if (!frame || !target) return;
        target.measureLayout(frame, (_x, y) => setMeasuredY(y));
    }, [groundValue, placedByScroll, source]);
    // Before the first paint (layout is read synchronously): a surface that appears mid-way —
    // a loading cover over an account being switched to — never shows a frame without its
    // slice. Its later moves are caught by onLayout.
    useLayoutEffect(measure, [measure]);

    const translateY = useMemo(() => {
        if (measuredY === null) return null;
        if (!placedByScroll || !source || !pinnedScroll) return -measuredY;
        const pinnedAt = pinnedScroll.interpolate({
            ...stickyGroundRange(source.restY),
            extrapolateLeft: 'extend',
            extrapolateRight: 'clamp',
        });
        return Animated.multiply(Animated.add(pinnedAt, measuredY + offset), -1);
    }, [measuredY, placedByScroll, source, pinnedScroll, offset]);

    if (!groundValue) return null;
    return (
        <View ref={ref} style={styles.clip} pointerEvents="none" onLayout={measure}>
            {translateY !== null && (
                <Animated.View
                    style={[
                        styles.wash,
                        { height: groundValue.height, transform: [{ translateY }] },
                    ]}
                >
                    {groundValue.layers.map(layer => (
                        <Animated.View
                            key={layer.key}
                            style={[StyleSheet.absoluteFill, { opacity: layer.opacity }]}
                        >
                            <GroundGradient color={layer.color} strength={groundValue.strength} />
                        </Animated.View>
                    ))}
                </Animated.View>
            )}
        </View>
    );
}

/**
 * The wash, painted by the platform as a native gradient: no raster to hold, whatever the
 * surface's size. (It was a one-point SVG stretched across the surface; Android drew that
 * stretch with black tiles at its right edge.)
 */
function GroundGradient({ color, strength }: { color: string; strength: number }) {
    const paint = useMemo(() => {
        const gradient = groundWashGradient(color, strength);
        return gradient === null ? null : { experimental_backgroundImage: gradient };
    }, [color, strength]);
    if (paint === null) return null;
    return <View style={[StyleSheet.absoluteFill, paint]} />;
}

/**
 * Where a list's pinned row rests, for the ground under it: at rest under what scrolls
 * above it, pinned at the top of the list once that has scrolled away — and, pulled down for
 * a refresh, moving with the content (`stickyGroundRange`).
 *
 * Give the list `ref={listRef}`, `onScroll`, `onLayout={onListLayout}` and
 * `StickyHeaderComponent={StickyGroundHeader}` (the slice rides the scroll that pins its
 * row); give what sits above the pinned row `onLayout={onAboveLayout}` (a FlatList, whose
 * pinned cell measures from inside itself) or the pinned row of a ScrollView its own
 * `onLayout={onStickyLayout}`; and wrap the list in
 * `<StickyGround source>`. Measured, never reckoned from styles: whatever sits above must hold
 * any space before the pinned row inside itself (padding, not a margin), so its height is
 * where the row rests.
 */
export function useStickyGroundY({
    listener,
}: {
    listener?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
} = {}) {
    const listHost = useRef<ScrollHost | null>(null);
    // A callback ref: it takes the Animated FlatList or ScrollView as it comes.
    const listRef = useCallback((instance: unknown) => {
        listHost.current =
            typeof instance === 'object' && instance !== null && 'getNativeScrollRef' in instance
                ? (instance as ScrollHost)
                : null;
    }, []);
    const [restY, setRestY] = useState(0);
    const [listLayout, setListLayout] = useState(0);
    const onListLayout = useCallback(() => setListLayout(count => count + 1), []);

    // The screen's own scroll logic, when it has one, as a plain handler read through a ref.
    const listenerRef = useRef(listener);
    listenerRef.current = listener;
    const handleScroll = useCallback(
        (event: NativeSyntheticEvent<NativeScrollEvent>) => listenerRef.current?.(event),
        []
    );
    const onScroll = listener ? handleScroll : undefined;
    const onAboveLayout = useCallback((event: LayoutChangeEvent) => {
        const { y, height } = event.nativeEvent.layout;
        setRestY(y + height);
    }, []);
    // A ScrollView hands its pinned child the layout of the wrapper it pins, so the row's
    // own y is where it rests — the measure to use when several blocks sit above it.
    const onStickyLayout = useCallback((event: LayoutChangeEvent) => {
        setRestY(event.nativeEvent.layout.y);
    }, []);
    const source = useMemo<StickyGroundSource>(
        () => ({ restY, listRef: listHost, listLayout }),
        [restY, listLayout]
    );

    return { source, onScroll, listRef, onListLayout, onAboveLayout, onStickyLayout };
}

const styles = StyleSheet.create({
    clip: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
    wash: { position: 'absolute', left: 0, right: 0, top: 0 },
});
