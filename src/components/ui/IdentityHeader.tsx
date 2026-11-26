/**
 * The header of a page about one thing with a face — a subnet, a validator: the way back,
 * its mark, and to the right of the mark its name over one line that identifies it. One
 * layout for every such page, so a subnet and a validator read alike.
 *
 * Only the row: a page that pins it over its own ground (the subnet page) draws the ground
 * and the edge line around it. The name keeps to one line and a long one is cut short
 * (2026-10-28): it never wraps over the line under it.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Icon, type IconName } from '@/src/components/icons';
import { ScreenBackButton } from '@/src/components/ui/ScreenHeader';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

interface IdentityHeaderProps {
    /** Back; none where the page has nowhere to go back to (a pane beside its list). */
    onBack?: () => void;
    backTestID?: string;
    /** The thing's logo, as wide as a subnet's `md` logo (`SUBNET_LOGO_DIMENSIONS.md`). */
    mark: React.ReactNode;
    title: string;
    titleTestID?: string;
    /** The line under the name that identifies it (a netuid, an address). */
    subtitle: string;
    /** Makes the line a control of its own — copying an address it shows, say. */
    subtitleAction?: {
        readonly icon: IconName;
        readonly onPress: () => void;
        readonly accessibilityLabel: string;
        readonly testID?: string;
    };
    /** Controls at the end of the row. */
    actions?: React.ReactNode;
    /**
     * Standing in a page's title band beside another pane (TwoPane): the two lines sit flush,
     * so the row is as tall as the band's standard title and the hairlines meet across the seam.
     */
    inBand?: boolean;
}

export function IdentityHeader({
    onBack,
    backTestID,
    mark,
    title,
    titleTestID,
    subtitle,
    subtitleAction,
    actions,
    inBand = false,
}: IdentityHeaderProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={s.row}>
            {onBack && <ScreenBackButton testID={backTestID} onPress={onBack} />}
            {mark}
            <View style={s.info}>
                <Text
                    testID={titleTestID}
                    style={s.title}
                    numberOfLines={1}
                    accessibilityRole="header"
                >
                    {title}
                </Text>
                {subtitleAction ? (
                    <TouchableOpacity
                        style={[!inBand && s.under, s.subtitleControl]}
                        onPress={subtitleAction.onPress}
                        accessibilityRole="button"
                        accessibilityLabel={subtitleAction.accessibilityLabel}
                        // A caption-tall line: the slop makes it a finger's target.
                        hitSlop={{
                            top: spacing.md,
                            bottom: spacing.md,
                            left: spacing.sm,
                            right: spacing.sm,
                        }}
                        testID={subtitleAction.testID}
                    >
                        <Text style={s.subtitle}>{subtitle}</Text>
                        <Icon
                            name={subtitleAction.icon}
                            role="inline"
                            color={colors.text.tertiary}
                        />
                    </TouchableOpacity>
                ) : (
                    <Text style={[!inBand && s.under, s.subtitle]}>{subtitle}</Text>
                )}
            </View>
            {actions ? <View style={s.actions}>{actions}</View> : null}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        info: {
            flex: 1,
        },
        title: {
            ...textStyles(colors).h3,
            color: colors.text.primary,
        },
        under: { marginTop: spacing.xs },
        subtitle: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
        subtitleControl: {
            flexDirection: 'row',
            alignItems: 'center',
            alignSelf: 'flex-start',
            gap: spacing.xs,
        },
        actions: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
    })
);
