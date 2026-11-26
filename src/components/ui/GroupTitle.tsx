/**
 * The caption over a group of rows — "Costs", "Wallet", "Positions", "Nearby devices": an
 * overline in the quiet ink, read as a heading, with its `(?)` beside the words and, where the
 * group has one, a command on the right. One look for every group, so a page's groups read as
 * one family; a field's own caption is `FieldLabel`, not this.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CaptionRow } from '@/src/components/ui/CaptionRow';
import { HelpHint } from '@/src/components/ui/HelpHint';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function GroupTitle({
    title,
    mark,
    help,
    trailing,
    tone = 'default',
    testID,
}: {
    title: string;
    /** What the group is about, before the words: a subnet's logo, say. */
    mark?: React.ReactNode;
    help?: HelpTopicId;
    /** A command for the whole group, on the right of the caption. */
    trailing?: React.ReactNode;
    /** A group of destructive commands wears the error ink in its caption too. */
    tone?: 'default' | 'destructive';
    testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const words = (
        <Text
            style={[s.title, tone === 'destructive' && s.destructive]}
            accessibilityRole="header"
            testID={testID}
        >
            {title}
        </Text>
    );
    return (
        <CaptionRow
            caption={
                <>
                    {mark ? (
                        <View style={s.marked}>
                            {mark}
                            {words}
                        </View>
                    ) : (
                        words
                    )}
                    {help ? <HelpHint topic={help} /> : null}
                </>
            }
            trailing={trailing}
        />
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        marked: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1 },
        title: { ...textStyles(colors).overline, color: colors.text.tertiary },
        destructive: { color: colors.status.error },
    })
);
