/**
 * The caption over a form field — "Real account", "Delegate", "Proxy type", "Delay" — with its
 * `(?)` on the right of the words and, where the field has one, a command at the far right
 * ("Paste"). One look for every field a form asks, so none reads as a settings row or a heading;
 * a group of rows is captioned by `GroupTitle`, not this.
 */
import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { CaptionRow } from '@/src/components/ui/CaptionRow';
import { HelpHint } from '@/src/components/ui/HelpHint';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function FieldLabel({
    title,
    help,
    trailing,
}: {
    title: string;
    help?: HelpTopicId;
    /** A command for the field, on the right of its caption. */
    trailing?: React.ReactNode;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <CaptionRow
            caption={
                <>
                    <Text style={s.title}>{title}</Text>
                    {help ? <HelpHint topic={help} /> : null}
                </>
            }
            trailing={trailing}
        />
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        title: { ...textStyles(colors).label, color: colors.text.tertiary, flexShrink: 1 },
    })
);
