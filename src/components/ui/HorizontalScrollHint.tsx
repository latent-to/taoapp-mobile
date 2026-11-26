import React, { useEffect, useRef, useState } from 'react';
import { Animated, AppState, Pressable, StyleSheet, Text, type ViewInstance } from 'react-native';
import { useLiveAccessibility } from '@/src/hooks/useLiveAccessibility';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { tableSwipeHintTop } from '@/src/lib/table-swipe-hint';
import { inlineHints } from '@/src/lib/help-topics';
import { useTheme, spacing, textStyles, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useFontScale } from '@/src/hooks/useFontScale';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';

interface HorizontalScrollHintProps {
    bodyRef: React.RefObject<ViewInstance | null>;
    headerRef: React.RefObject<ViewInstance | null>;
    viewportRef: React.RefObject<ViewInstance | null>;
    layoutRevision: number;
    onDismiss: () => void;
}

const START_DELAY_MS = 600;
const FADE_MS = 180;

/** A centred hint in words, dismissed by tapping or swiping it; the next column peeks beside it. */
export function HorizontalScrollHint({
    bodyRef,
    headerRef,
    viewportRef,
    layoutRevision,
    onDismiss,
}: HorizontalScrollHintProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { width, height } = useWindowLayout();
    const fontScale = useFontScale();
    const [hintHeight, setHintHeight] = useState(0);
    const [top, setTop] = useState<number | null>(null);
    const [active, setActive] = useState(AppState.currentState === 'active');
    const { reduceMotion, screenReader } = useLiveAccessibility();
    const opacity = useRef(new Animated.Value(0)).current;

    const touchStart = useRef<{ x: number; y: number } | null>(null);

    useEffect(() => {
        const app = AppState.addEventListener('change', state => setActive(state === 'active'));
        return () => app.remove();
    }, []);

    useEffect(() => {
        setTop(null);
    }, [active, width, height, fontScale, hintHeight]);

    useEffect(() => {
        if (
            top !== null ||
            !active ||
            reduceMotion === null ||
            screenReader === null ||
            hintHeight === 0
        )
            return;
        let cancelled = false;
        const startTimer = setTimeout(() => {
            const body = bodyRef.current;
            const header = headerRef.current;
            const viewport = viewportRef.current;
            if (!body || !header || !viewport?.measureInWindow) return;
            // Measure when showing, including a tab restored at a nonzero scroll offset.
            viewport.measureInWindow((_vx, vy, _vw, vh) => {
                header.measureInWindow((_hx, hy, _hw, hh) => {
                    body.measureInWindow((_bx, by, _bw, bh) => {
                        if (cancelled) return;
                        const nextTop = tableSwipeHintTop({
                            bodyY: by,
                            bodyHeight: bh,
                            viewportY: vy,
                            viewportHeight: vh,
                            headerBottom: hy + hh,
                            hintHeight,
                            gap: spacing.lg,
                        });
                        if (nextTop === null) return;
                        setTop(nextTop);
                    });
                });
            });
        }, START_DELAY_MS);
        return () => {
            cancelled = true;
            clearTimeout(startTimer);
        };
    }, [
        active,
        reduceMotion,
        screenReader,
        hintHeight,
        width,
        height,
        fontScale,
        bodyRef,
        headerRef,
        viewportRef,
        layoutRevision,
        top,
    ]);

    useEffect(() => {
        opacity.setValue(0);
        if (top === null || !active || reduceMotion === null || screenReader === null) return;
        if (reduceMotion || screenReader) {
            opacity.setValue(1);
            return () => opacity.setValue(0);
        }
        const animation = Animated.timing(opacity, {
            toValue: 1,
            duration: FADE_MS,
            useNativeDriver: true,
        });
        animation.start();
        return () => {
            animation.stop();
            opacity.setValue(0);
        };
    }, [top, active, reduceMotion, screenReader, opacity]);

    const visible = top !== null && active && reduceMotion !== null && screenReader !== null;

    return (
        <Animated.View
            testID="subnet-table-swipe-hint"
            pointerEvents={visible ? 'box-none' : 'none'}
            accessibilityElementsHidden={!visible}
            importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
            style={[s.anchor, { opacity }]}
        >
            <Pressable
                style={s.hint}
                onLayout={event => setHintHeight(event.nativeEvent.layout.height)}
                onPress={onDismiss}
                onTouchStart={event => {
                    touchStart.current = {
                        x: event.nativeEvent.pageX,
                        y: event.nativeEvent.pageY,
                    };
                }}
                onTouchMove={event => {
                    const start = touchStart.current;
                    if (!start) return;
                    const dx = Math.abs(event.nativeEvent.pageX - start.x);
                    const dy = Math.abs(event.nativeEvent.pageY - start.y);
                    if (dx >= spacing.lg && dx > dy) {
                        touchStart.current = null;
                        onDismiss();
                    }
                }}
                onTouchEnd={() => {
                    touchStart.current = null;
                }}
                onTouchCancel={() => {
                    touchStart.current = null;
                }}
                accessibilityRole="button"
                accessibilityLabel={inlineHints['table-swipe']}
                accessibilityHint={inlineHints['table-swipe-dismiss']}
                testID="dismiss-table-swipe-hint"
            >
                <Text style={s.label}>{inlineHints['table-swipe']}</Text>
                <Text style={s.dismiss}>{inlineHints['table-swipe-dismiss']}</Text>
            </Pressable>
        </Animated.View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        anchor: {
            ...StyleSheet.absoluteFill,

            alignItems: 'center',
            justifyContent: 'center',
        },
        hint: {
            maxWidth: '100%',
            alignItems: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.base,
            backgroundColor: colors.accent.primary,
            borderRadius: layout.radius.control,
        },
        label: { ...textStyles(colors).caption, color: colors.accent.on, textAlign: 'center' },
        dismiss: { ...textStyles(colors).label, color: colors.accent.on, textAlign: 'center' },
    })
);
