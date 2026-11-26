/**
 * The title of a sortable column and its arrow — one look for every table in the app.
 *
 * The sorted column's title turns to full ink and gains a caret up or down — the caret and the
 * lift from the muted title are the mark, not the accent, which this chrome does not
 * get to wear (2026-09-24). A right-aligned column leads with the caret, so
 * the title's right edge stays put when sorting switches on; a left-aligned column
 * trails it. The host lays the pieces out in its own row and keeps its own title
 * typography.
 */
import React from 'react';
import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';
import { Icon } from '@/src/components/icons';
import type { SortMark } from '@/src/hooks/useTableSort';
import {
    chromeLabelProps,
    chromeMaxFontMultiplier,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function SortHeaderLabel({
    title,
    indicator,
    selected,
    align,
    titleStyle,
    wrap = false,
}: {
    title: string;
    /** The caret to show; '' while the column is not the one sorted by. */
    indicator: SortMark;
    selected: boolean;
    align: 'left' | 'right';
    titleStyle: StyleProp<TextStyle>;
    /** Titles that may take two lines keep only the size cap; the rest stay on one line. */
    wrap?: boolean;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const titleProps = wrap ? { maxFontSizeMultiplier: chromeMaxFontMultiplier } : chromeLabelProps;
    const arrow =
        indicator !== '' ? (
            <Icon name={indicator} role="inline" color={colors.text.primary} />
        ) : null;

    return (
        <>
            {align === 'right' && arrow}
            <Text style={[titleStyle, selected && s.titleSelected]} {...titleProps}>
                {title}
            </Text>
            {align === 'left' && arrow}
        </>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        titleSelected: { color: colors.text.primary },
    })
);
