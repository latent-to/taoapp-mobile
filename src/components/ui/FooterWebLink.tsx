/**
 * The way out to the full history on the web, under a list that shows a recent slice
 * of it. Every list that pages through a longer record ends with this same line, so
 * "there is more, and here is where it lives" is said once and reads the same
 * everywhere.
 */
import { openLink } from '@/src/lib/open-link';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

export function FooterWebLink({ label, url }: { label: string; url: string }) {
    const { colors } = useTheme();
    const s = styles(colors);

    const handleOpenWeb = async () => {
        try {
            await openLink(url, colors);
        } catch {
            // The link is an offer, not a promise: a device with nothing to open it
            // has nothing useful to be told.
        }
    };

    return (
        <TouchableOpacity
            style={s.footer}
            onPress={handleOpenWeb}
            activeOpacity={0.7}
            accessibilityRole="link"
            accessibilityLabel={`${label} View more on tao.app Web`}
        >
            <Text style={s.footerText}>{label} </Text>
            <View style={s.footerLinkRow}>
                <Text style={s.footerLink}>View more on tao.app Web</Text>
                <Icon name="external" role="inline" color={colors.accent.primary} />
            </View>
        </TouchableOpacity>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        footer: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.md,
            marginTop: spacing.xs,
        },
        footerText: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        footerLinkRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        footerLink: {
            ...textStyles(colors).label,
            color: colors.accent.primary,
        },
    })
);
