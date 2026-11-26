import React, { useRef } from 'react';
import { View, StyleSheet, type ViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { GroundFill, ScreenGroundProvider } from '@/src/components/ui/ScreenGround';
import { useAccountGroundTint } from '@/src/hooks/useAccountGroundTint';
import { useScreenBackground, type ScreenBackgroundKind } from '@/src/lib/screen-background';
import { useTheme, spacing } from '@/src/theme';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';
import { pageSides } from '@/src/theme/window-layout';

/**
 * The frame every screen sits in: the safe area, and the one gutter between content and the
 * screen edge — the column's edge on a window with room (`useWindowLayout().columnInset`).
 *
 * `paddingHorizontal` is deliberately not a prop: a screen that overrides it and re-adds a gutter
 * of its own makes the real distance from the edge a sum that differs from screen to screen.
 * Content that genuinely has to reach the edge cancels the gutter locally with a negative margin
 * of `layout.screenPadding`, which keeps the exception visible.
 */
interface ScreenWrapperProps {
    children: React.ReactNode;
    backgroundColor?: string;
    paddingTop?: number;
    paddingBottom?: number;
    /**
     * Which of Settings → Background's switches washes the screen's ground from the top
     * (ScreenGround): an account's own screens (Wallet, Swap, Send) say `account` and take
     * its icon's colour, every other screen the accent. False for a screen that must keep a
     * plain ground — an exception, named with its reason in `screen-ground-everywhere.test.ts`.
     */
    ground?: ScreenBackgroundKind | false;
}

type FrameStyle = React.ComponentProps<typeof View>['style'];

interface ScreenGroundFrameProps {
    children: React.ReactNode;
    style?: FrameStyle;
    backgroundColor?: string;
    ground?: ScreenBackgroundKind | false;
}

/** The one themed fill and wash shared by full screens and nested navigators. */
export function ScreenGroundFrame({
    children,
    style,
    backgroundColor,
    ground = 'page',
}: ScreenGroundFrameProps) {
    const { colors } = useTheme();
    const frameStyle: FrameStyle = [
        styles.container,
        { backgroundColor: backgroundColor ?? colors.background.primary },
        style,
    ];

    if (!ground) return <View style={frameStyle}>{children}</View>;
    if (ground === 'account') return <AccountGround style={frameStyle}>{children}</AccountGround>;
    return (
        <WashedGround style={frameStyle} kind="page">
            {children}
        </WashedGround>
    );
}

/** An account's own screen: its icon's colour, while that switch is on. */
function AccountGround({ style, children }: { style: FrameStyle; children: React.ReactNode }) {
    const tint = useAccountGroundTint();
    return (
        <WashedGround style={style} kind="account" accountTint={tint}>
            {children}
        </WashedGround>
    );
}

function WashedGround({
    style,
    kind,
    accountTint,
    children,
}: {
    style: FrameStyle;
    kind: ScreenBackgroundKind;
    /** The account's icon colour, on an account's own screen. */
    accountTint?: string;
    children: React.ReactNode;
}) {
    const { colors } = useTheme();
    const frameRef = useRef<ViewInstance>(null);
    const wash = useScreenBackground(kind);
    return (
        <View ref={frameRef} style={style}>
            <ScreenGroundProvider
                tint={(wash === 'account' && accountTint) || colors.accent.primary}
                drawn={wash !== null}
                frameRef={frameRef}
            >
                <GroundFill />
                {children}
            </ScreenGroundProvider>
        </View>
    );
}

/**
 * The top of a screen: the safe area plus a small step. One rule, for every screen that is
 * not drawn inside `ScreenWrapper` too.
 */
export function useScreenTopInset(): number {
    return useSafeAreaInsets().top + spacing.sm;
}

export function ScreenWrapper({
    children,
    backgroundColor,
    paddingTop,
    paddingBottom = 0,
    ground = 'page',
}: ScreenWrapperProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const defaultPaddingTop = useScreenTopInset();
    // On a window with room the page stands in the centred column; on a phone the inset is
    // the side safe area alone (zero upright, a Duo's rail on its outer display).
    const { columnInset } = useWindowLayout();

    const containerStyle = [
        {
            paddingTop: paddingTop !== undefined ? paddingTop : defaultPaddingTop,
            ...pageSides(layout.screenPadding, columnInset),
            paddingBottom,
        },
    ];

    return (
        <ScreenGroundFrame
            style={containerStyle}
            backgroundColor={backgroundColor ?? colors.background.primary}
            ground={ground}
        >
            {children}
        </ScreenGroundFrame>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
});
