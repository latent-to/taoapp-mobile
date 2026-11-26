/**
 * The number before each row of a data list — the wallet's assets, trades and transfers.
 * One column for the whole list, sized once for its widest number, so the marks after it
 * cannot drift between rows. At large text sizes the column goes: its room is worth more
 * to the names.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
    amountFigures,
    stackFontScale,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';
import { useFontScale } from '@/src/hooks/useFontScale';

/** Digits in the widest rank, or null when the column gives way to the names. */
export function useListRankDigits(rows: number): number | null {
    const fontScale = useFontScale();
    return fontScale < stackFontScale ? String(Math.max(1, rows)).length : null;
}

export const ListRank = React.memo(function ListRank({
    index,
    digits,
    children,
}: {
    /** The row's place in the list, from 0. */
    index: number;
    digits: number | null;
    /** The icon, with its visible left edge at the start of its slot. */
    children: React.ReactNode;
}) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    if (digits === null) return <>{children}</>;
    return (
        <View style={s.leadingColumns}>
            <View>
                {/* Native text layout sizes every row from the same tabular sample.
                    No guessed width, padding, or rounding; font scaling applies to both. */}
                <Text
                    style={[s.rank, s.measure]}
                    numberOfLines={1}
                    accessible={false}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                >
                    {'8'.repeat(digits)}
                </Text>
                <Text style={[s.rank, s.visible]} numberOfLines={1}>
                    {index + 1}
                </Text>
            </View>
            {children}
        </View>
    );
});

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        leadingColumns: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: layout.screenPadding,
        },
        rank: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.tertiary,
            textAlign: 'left',
        },
        measure: { opacity: 0 },
        visible: { position: 'absolute', top: 0, left: 0 },
    })
);
