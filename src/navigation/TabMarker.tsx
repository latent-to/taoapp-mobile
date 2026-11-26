/**
 * The rule under the active tab. On a switch it travels from the tab left to the tab chosen,
 * on the UI thread, with the scenes' own timing (`tab-motion.ts`); under Reduce Motion it fades
 * out and comes back under the new tab instead of travelling. The icon and label keep their
 * accent of their own: the rule only says where the eye should land.
 *
 * It is drawn as the bar's background, so it lives inside the bar and is hidden with it (the
 * sideways subnet table). The bar knows which tab is active; the background is drawn without
 * props, so the bar passes it the place through a context.
 */
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { I18nManager, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
    Easing,
    ReduceMotion,
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withSequence,
    withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
    BottomTabBar,
    BottomTabBarHeightCallbackContext,
    type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { useLiveAccessibility } from '@/src/hooks/useLiveAccessibility';
import { borderRadius, componentSizes, spacing, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { TAB_MOTION, TAB_MOTION_CURVE } from './tab-motion';
import { SavantDock } from './SavantDock';
import type { SavantTab } from '@/src/components/savant/savant-dock-state';
import { useAppWindowLayout } from '@/src/hooks/useWindowLayout';

interface TabPlace {
    index: number;
    count: number;
}

const TabPlaceContext = createContext<TabPlace>({ index: 0, count: 1 });

const MARKER = componentSizes.tabMarker;
const [x1, y1, x2, y2] = TAB_MOTION_CURVE;
const travel = {
    duration: TAB_MOTION.duration,
    easing: Easing.bezier(x1, y1, x2, y2),
    // Reduce Motion is decided here, live, not by Reanimated's launch-time reading.
    reduceMotion: ReduceMotion.Never,
};
const half = TAB_MOTION.reducedDuration / 2;
const fade = { duration: half, easing: Easing.linear, reduceMotion: ReduceMotion.Never };
const jump = { duration: 0, reduceMotion: ReduceMotion.Never };

/**
 * The navigator's bar and what rides on it: the marker under the active tab (drawn as the bar's
 * background, told which tab is active through a context) and the Ask Savant dock over it.
 * The dock is drawn before the bar, as a layer over the pages, so a reader meets the page, then
 * Savant, then the tabs — and it stays out of the pages' movement when they switch.
 */
export function ModeTabBar(props: BottomTabBarProps) {
    const { index, routes } = props.state;
    const place = useMemo(() => ({ index, count: routes.length }), [index, routes.length]);
    const focused = routes[index];
    const hidden =
        StyleSheet.flatten(props.descriptors[focused.key]?.options.tabBarStyle)?.display === 'none';
    // The bar's height, as it measures itself for the navigator, kept for the dock too.
    const reportHeight = useContext(BottomTabBarHeightCallbackContext);
    const [barHeight, setBarHeight] = useState(0);
    const onBarHeight = useCallback(
        (height: number) => {
            reportHeight?.(height);
            setBarHeight(height);
        },
        [reportHeight]
    );
    return (
        <TabPlaceContext.Provider value={place}>
            <SavantDock tab={focused.name as SavantTab} barHeight={barHeight} hidden={hidden} />
            <BottomTabBarHeightCallbackContext.Provider value={onBarHeight}>
                <BottomTabBar {...props} />
            </BottomTabBarHeightCallbackContext.Provider>
        </TabPlaceContext.Provider>
    );
}

export function TabMarker() {
    const { colors } = useTheme();
    const s = styles(colors);
    const { index, count } = useContext(TabPlaceContext);
    const insets = useSafeAreaInsets();
    const reduceMotion = useLiveAccessibility().reduceMotion !== false;
    const [width, setWidth] = useState(0);
    const position = useSharedValue(index);
    const opacity = useSharedValue(1);
    const shownIndex = useRef(index);

    useEffect(() => {
        if (shownIndex.current === index) return;
        shownIndex.current = index;
        if (reduceMotion) {
            opacity.value = withSequence(withTiming(0, fade), withTiming(1, fade));
            position.value = withDelay(half, withTiming(index, jump));
        } else {
            position.value = withTiming(index, travel);
        }
    }, [index, reduceMotion, opacity, position]);

    // The bar's items share its width between its side paddings, one slot each, from the row's
    // start: the left edge, or the right one in a right-to-left layout, where the marker is
    // anchored and travels the other way. The paddings are the bar's own (`useModeTabBarStyle`):
    // the column's inset, which on a phone is its side safe area alone.
    const { columnInset } = useAppWindowLayout();
    const { left, right } = columnInset;
    const start = I18nManager.isRTL ? right : left;
    const slot = (width - left - right) / count;
    const along = I18nManager.isRTL ? -1 : 1;
    const animated = useAnimatedStyle(() => ({
        opacity: opacity.value,
        transform: [
            { translateX: along * (start + slot * (position.value + 0.5) - MARKER.width / 2) },
        ],
    }));

    const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
    // The label reaches the foot of the items' row, so the rule sits just below it, in the
    // bar's bottom inset (where the home indicator lives); a bar with no inset keeps it at its
    // very foot.
    const bottom = Math.max(insets.bottom - spacing.xs - MARKER.height, 0);

    return (
        <View style={StyleSheet.absoluteFill} onLayout={onLayout}>
            {width > 0 ? <Animated.View style={[s.marker, { bottom }, animated]} /> : null}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        marker: {
            position: 'absolute',
            start: 0,
            width: MARKER.width,
            height: MARKER.height,
            // A capsule, not a corner.
            borderRadius: borderRadius.full,
            backgroundColor: colors.accent.primary,
        },
    })
);
