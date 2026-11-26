/**
 * The band a pinned screen title sits in: an opaque fill that runs edge to edge, a
 * hairline under it, and the screen's top inset repaid inside the fill so the band
 * reaches the very top. The tab bar's twin at the other end of the screen.
 *
 * The inset follows the one rule `ScreenWrapper` uses, so the two can never disagree.
 * Screens that draw this band pass `paddingTop={0}` to the wrapper and hand the inset to
 * the band instead.
 */
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GroundFill } from '@/src/components/ui/ScreenGround';
import { SEPARATOR_WIDTH, SeparatorLine } from '@/src/components/ui/SeparatorLine';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { componentSizes, spacing, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';
import { bandSides } from '@/src/theme/window-layout';

export function PinnedHeaderBand({
    children,
    style,
}: {
    children: React.ReactNode;
    style?: StyleProp<ViewStyle>;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const insets = useSafeAreaInsets();
    const s = styles(colors, layout);
    const paddingTop = insets.top + spacing.sm;
    // The band runs to the window's edges past the column; its content stays in the column.
    const { columnInset } = useWindowLayout();
    const sides = bandSides(layout.screenPadding, columnInset);

    return (
        <View style={[s.band, sides, { paddingTop }, style]}>
            {/* The screen's wash runs on through the band, over its own fill. */}
            <GroundFill />
            {children}
            <SeparatorLine tone="chrome" />
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        band: {
            // A title band is a tap target's worth of height, however short its content.
            minHeight: componentSizes.touchTarget,
            justifyContent: 'center',
            backgroundColor: colors.background.chrome,
            // Breathing room between the title row and the content under it, and the
            // band's edge line (SeparatorLine) in its own strip below that.
            paddingBottom: spacing.xs + SEPARATOR_WIDTH,
        },
        // Lite's header is a plain block, so the band carries the row's height itself.
    })
);
