/**
 * The line along the edge of a filled surface laid on the screen's ground — a title band, a
 * pinned header. Drawn as a view of its own over the surface's slice of the wash, not as the
 * surface's border: a border is painted beneath the surface's children, so a see-through
 * separator would mix with the surface's solid fill instead of the wash, and stay grey.
 *
 * The surface keeps the same geometry it had with a border: it reserves the line's width
 * as padding on that edge (`SEPARATOR_WIDTH`), and the line sits in it.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** A line's width — the one a border of 1pt had, so nothing moves. */
export const SEPARATOR_WIDTH = 1;

export function SeparatorLine({
    tone = 'line',
    edge = 'bottom',
}: {
    tone?: 'line' | 'chrome';
    edge?: 'top' | 'bottom';
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View
            pointerEvents="none"
            accessible={false}
            importantForAccessibility="no"
            style={[s.strip, edge === 'bottom' ? s.bottom : s.top, s[tone]]}
        />
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        strip: { position: 'absolute', left: 0, right: 0, height: SEPARATOR_WIDTH },
        bottom: { bottom: 0 },
        top: { top: 0 },
        line: { backgroundColor: colors.separator.line },
        chrome: { backgroundColor: colors.separator.chrome },
    })
);
