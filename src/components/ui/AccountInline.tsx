/**
 * An account inside a summary line — a Pending row's who, the item page's head: a small
 * identicon in front, as every account wears it (2026-10-22), then its name on this phone
 * or else its short address. The line keeps its height: the identicon is one line of body text
 * tall, drawn without jdenticon's margin so it stays a shape at that size. In a details sheet an
 * account is an `AccountListRow`.
 */
import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { SubstrateIdenticon } from '@/src/components/ui/SubstrateIdenticon';
import { spacing, textStyles, typography, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** The identicon as tall as one line of words of this size beside it. */
export const inlineMarkSize = (fontSize: number) =>
    Math.round(fontSize * typography.lineHeight.normal);
/** One line of body text. */
const MARK = inlineMarkSize(typography.fontSize.base);
/** One line of a heading's text. */
const HEADING_MARK = inlineMarkSize(typography.fontSize.md);

export function AccountInline({
    address,
    label,
    style,
    size,
    heading = false,
}: {
    /** The whole ss58 address the identicon is drawn from. */
    readonly address: string;
    /** Its name on this phone, or its short address (`accountLabelOf`). */
    readonly label: string;
    /** The words' own style, as the line around them sets it. */
    readonly style?: StyleProp<TextStyle>;
    /** The identicon's side, when its line is not body text — a caption's, say. */
    readonly size?: number;
    /**
     * The account heading what follows it — a Pending section, the item page under its title:
     * one face for both, so the account reads the same on the list and on the page.
     */
    readonly heading?: boolean;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={s.row}>
            <SubstrateIdenticon
                value={address}
                size={size ?? (heading ? HEADING_MARK : MARK)}
                padding={0}
            />
            <Text style={[heading ? s.heading : style, s.label]} numberOfLines={1}>
                {label}
            </Text>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1 },
        label: { flexShrink: 1 },
        heading: {
            ...textStyles(colors).bodyLarge,
            fontFamily: typography.fontFamily.medium,
            color: colors.text.primary,
        },
    })
);
