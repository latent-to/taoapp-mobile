import React, { useEffect, useState } from 'react';
import { GroundFill } from '@/src/components/ui/ScreenGround';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Animated, {
    cancelAnimation,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    LOADING_INDICATOR_DELAY_MS,
    shouldShowIndicator,
    type LoadingIndicatorState,
} from '@/src/lib/loading-indicator';
import { OrbitSpinner } from '@/src/components/ui/OrbitSpinner';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

const OVERLAY_FADE_OUT_MS = 120;
const DEFAULT_LOADING_LABEL = 'Loading data...';
const DEFAULT_FAILED_LABEL = 'Could not load this page.';
const DEFAULT_RETRY_LABEL = 'Retry';

/**
 * `fill`: a page's own ground; `overlay`: over a page that shows through as it fades; `inline`:
 * inside a surface of its own (a sheet), on that surface's ground — no ground of its own.
 */
export type LoadingStateMode = 'fill' | 'overlay' | 'inline';

type LoadingStateBaseProps = {
    status: LoadingIndicatorState;
    mode?: LoadingStateMode;
    loadingLabel?: string;
    failedLabel?: string;
    retryLabel?: string;
};

type LoadingStateProps =
    | (LoadingStateBaseProps & {
          status: Exclude<LoadingIndicatorState, 'failed'>;
          onRetry?: () => void;
      })
    | (LoadingStateBaseProps & {
          status: 'failed';
          onRetry: () => void;
      });

export function LoadingState({
    status,
    mode = 'fill',
    loadingLabel = DEFAULT_LOADING_LABEL,
    failedLabel = DEFAULT_FAILED_LABEL,
    retryLabel = DEFAULT_RETRY_LABEL,
    onRetry,
}: LoadingStateProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const reducedMotion = useReducedMotion();
    const isOverlay = mode === 'overlay';
    const visible = status !== 'ready';
    const failed = status === 'failed';
    const loadingA11yElement = visible && !failed;
    const [mounted, setMounted] = useState(visible);
    const [elapsedMs, setElapsedMs] = useState(0);
    const opacity = useSharedValue(visible ? 1 : 0);
    const shouldRender = !isOverlay ? visible : visible || (!reducedMotion && mounted);
    const s = styles(colors, layout);

    useEffect(() => {
        if (status !== 'loading') {
            setElapsedMs(0);
            return;
        }
        const startedAt = Date.now();
        setElapsedMs(0);
        const timer = setTimeout(() => {
            setElapsedMs(Date.now() - startedAt);
        }, LOADING_INDICATOR_DELAY_MS);
        return () => clearTimeout(timer);
    }, [status]);

    useEffect(() => {
        if (!isOverlay) {
            if (mounted !== visible) setMounted(visible);
            cancelAnimation(opacity);
            opacity.value = visible ? 1 : 0;
            return;
        }

        if (visible) {
            if (!mounted) setMounted(true);
            cancelAnimation(opacity);
            opacity.value = 1;
            return;
        }

        if (reducedMotion) {
            cancelAnimation(opacity);
            opacity.value = 0;
            if (mounted) setMounted(false);
            return;
        }

        if (!mounted) return;

        cancelAnimation(opacity);
        opacity.value = withTiming(0, { duration: OVERLAY_FADE_OUT_MS }, finished => {
            if (finished) scheduleOnRN(setMounted, false);
        });
    }, [isOverlay, mounted, opacity, reducedMotion, visible]);

    const animatedStyle = useAnimatedStyle(() => ({
        opacity: opacity.value,
    }));

    if (!shouldRender) return null;

    const showIndicator = shouldShowIndicator({ state: status, elapsedMs });
    const label = failed ? failedLabel : loadingLabel;

    return (
        <Animated.View
            style={[
                isOverlay ? s.overlay : mode === 'inline' ? s.inline : s.fill,
                isOverlay && !visible ? animatedStyle : null,
            ]}
            pointerEvents={isOverlay && !visible ? 'none' : 'auto'}
            accessible={loadingA11yElement}
            accessibilityViewIsModal={isOverlay && visible}
            accessibilityRole={loadingA11yElement ? 'progressbar' : undefined}
            accessibilityLabel={loadingA11yElement ? label : undefined}
            importantForAccessibility={visible ? 'yes' : 'no-hide-descendants'}
        >
            <GroundFill />
            {showIndicator ? (
                <View style={s.content}>
                    {!failed ? (
                        <View
                            accessible={false}
                            accessibilityElementsHidden
                            importantForAccessibility="no-hide-descendants"
                        >
                            <OrbitSpinner />
                        </View>
                    ) : null}
                    {failed ? (
                        <View
                            accessible
                            accessibilityRole="alert"
                            accessibilityLabel={label}
                            accessibilityLiveRegion="assertive"
                            importantForAccessibility="yes"
                        >
                            <Text style={s.label} accessible={false}>
                                {label}
                            </Text>
                        </View>
                    ) : (
                        <Text style={s.label}>{label}</Text>
                    )}
                    {status === 'failed' ? (
                        <TouchableOpacity
                            style={s.retryButton}
                            onPress={onRetry}
                            accessibilityRole="button"
                            accessibilityLabel={retryLabel}
                        >
                            <Text style={s.retryText}>{retryLabel}</Text>
                        </TouchableOpacity>
                    ) : null}
                </View>
            ) : null}
        </Animated.View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        fill: {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.xl,
            backgroundColor: colors.background.primary,
        },
        inline: {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.xl,
        },
        overlay: {
            ...StyleSheet.absoluteFill,
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.xl,
            backgroundColor: colors.background.primary,
        },
        content: {
            width: '100%',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.md,
        },
        label: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            textAlign: 'center',
        },
        retryButton: {
            minHeight: componentSizes.touchTarget,
            minWidth: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: layout.radius.control,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.xl,
            backgroundColor: colors.accent.primary,
        },
        retryText: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.on,
        },
    })
);
