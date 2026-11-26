/**
 * A long list's first few items and "Show all N" when more than one is hidden: hiding a single
 * item behind a button costs more than showing it. Dotted between its items, unless the items
 * draw their own spacing (`divided={false}`, a list of account rows).
 */
import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Divider } from '@/src/components/ui/Divider';
import { spacing, textStyles, typography, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function ExpandableList<T>({
    items,
    preview,
    name,
    render,
    divided = true,
}: {
    items: readonly T[];
    preview: number;
    /** What the items are, as VoiceOver says the button: "Show all 12 signatories". */
    name: string;
    render: (item: T, index: number) => React.ReactNode;
    divided?: boolean;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const [expanded, setExpanded] = useState(false);
    const collapsible = items.length > preview + 1;
    const shown = collapsible && !expanded ? items.slice(0, preview) : items;
    return (
        <View>
            {shown.map((item, index) => (
                <React.Fragment key={index}>
                    {divided && index > 0 ? <Divider /> : null}
                    {render(item, index)}
                </React.Fragment>
            ))}
            {collapsible ? (
                <TouchableOpacity
                    onPress={() => setExpanded(value => !value)}
                    accessibilityRole="button"
                    accessibilityLabel={
                        expanded ? `Show fewer ${name}` : `Show all ${items.length} ${name}`
                    }
                    accessibilityState={{ expanded }}
                    hitSlop={{ top: spacing.md, bottom: spacing.md, left: 0, right: spacing.xl }}
                    style={s.moreButton}
                >
                    <Text style={s.moreText}>
                        {expanded ? 'Show fewer' : `Show all ${items.length}`}
                    </Text>
                </TouchableOpacity>
            ) : null}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        moreButton: {
            alignSelf: 'flex-start',
            paddingTop: spacing.xs,
        },
        moreText: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
    })
);
