import React from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '@/src/theme';

/**
 * A caption and, where there is one, a command at its far right — the one row `FieldLabel`
 * and `GroupTitle` draw their words in. At large text the words wrap rather than pushing
 * the command off the screen.
 */
export function CaptionRow({
    caption,
    trailing,
}: {
    caption: React.ReactNode;
    trailing?: React.ReactNode;
}) {
    const words = <View style={s.caption}>{caption}</View>;
    if (!trailing) return words;
    return (
        <View style={s.row}>
            {words}
            {trailing}
        </View>
    );
}

const s = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: spacing.md,
    },
    caption: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
});
