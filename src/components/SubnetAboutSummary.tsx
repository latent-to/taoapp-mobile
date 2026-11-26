import { openLink } from '@/src/lib/open-link';
import { Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { SubnetAboutData, SubnetScreenerItem } from '@/src/types/api';
import {
    ColorPalette,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface SubnetAboutSummaryProps {
    subnet: SubnetScreenerItem;
    aboutData: SubnetAboutData | null;
    isLoading: boolean;
    error: string | null;
    onOpen: () => void;
    variant?: 'pro' | 'lite';
}

function formatUrl(url: string): string {
    return /^https?:\/\//.test(url) ? url : `https://${url}`;
}

async function openExternalUrl(url: string, colors: ColorPalette): Promise<void> {
    const formatted = formatUrl(url);
    try {
        if (await Linking.canOpenURL(formatted)) await openLink(formatted, colors);
    } catch (error) {
        console.error('[SubnetAboutSummary] Failed to open URL:', error);
    }
}

export function SubnetAboutSummary({
    subnet,
    aboutData,
    isLoading,
    error,
    onOpen,
    variant = 'pro',
}: SubnetAboutSummaryProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const subnetName = subnet.subnet_name || `SN${subnet.netuid}`;
    const description = isLoading
        ? 'Loading About information…'
        : error
          ? 'About information is temporarily unavailable.'
          : aboutData?.subtitle || 'Detailed information about this subnet.';
    const showHeader = variant === 'lite' || Boolean(aboutData?.subtitle);
    const links = [
        {
            label: 'Website',
            icon: 'website' as const,
            value: subnet.subnet_url || subnet.subnet_website,
        },
        { label: 'GitHub', icon: 'github' as const, value: subnet.github_repo },
        { label: 'Discord', icon: 'discord' as const, value: subnet.discord },
    ].filter(
        (
            link
        ): link is {
            label: string;
            icon: 'website' | 'github' | 'discord';
            value: string;
        } => Boolean(link.value)
    );

    return (
        <View style={[s.container, variant === 'lite' && s.containerLite]}>
            {showHeader && (
                <TouchableOpacity
                    style={[s.header, variant === 'lite' && s.headerLite]}
                    onPress={onOpen}
                    accessibilityRole="button"
                    accessibilityLabel={`About ${subnetName}`}
                    accessibilityHint="Opens detailed subnet information"
                >
                    <View style={s.headerContent}>
                        <Text style={[s.title, variant === 'lite' && s.titleLite]}>
                            What is {subnetName}?
                        </Text>
                        <Text style={s.description} numberOfLines={2}>
                            {description}
                        </Text>
                    </View>
                    <Icon name="open" role="control" color={colors.text.tertiary} />
                </TouchableOpacity>
            )}

            {links.length > 0 && (
                <View style={s.links}>
                    {links.map(link => (
                        <TouchableOpacity
                            key={link.label}
                            style={[s.link, variant === 'lite' && s.linkLite]}
                            onPress={() => void openExternalUrl(link.value, colors)}
                            accessibilityRole="link"
                            accessibilityLabel={link.label}
                        >
                            <Icon name={link.icon} role="inline" color={colors.accent.primary} />
                            <Text style={[s.linkText, variant === 'lite' && s.linkTextLite]}>
                                {link.label}
                            </Text>
                            <Icon name="external" role="inline" color={colors.text.tertiary} />
                        </TouchableOpacity>
                    ))}
                </View>
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // The page's section rhythm owns the air around this block on both faces.
        container: {},
        containerLite: {
            padding: spacing.base,
            borderRadius: layout.radius.card,
            backgroundColor: colors.background.secondary,
        },
        header: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.md,
            marginBottom: spacing.md,
        },
        headerLite: { minHeight: 44 },
        headerContent: { flex: 1 },
        title: {
            ...textStyles(colors).body,
            color: colors.text.primary,
            marginBottom: spacing.xs,
        },
        titleLite: { fontFamily: typography.fontFamily.medium },
        description: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        links: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: spacing.sm,
            justifyContent: 'center',
            // The 44pt touch target reaches below the link text; pull the card edge back
            // up so the tap zone stays and the dead air does not.
            marginBottom: -spacing.sm,
        },
        link: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.xs,
        },
        linkLite: { minHeight: 44, paddingHorizontal: spacing.xs },
        linkText: {
            ...textStyles(colors).label,
            color: colors.text.secondary,
        },
        linkTextLite: { fontFamily: typography.fontFamily.medium },
    })
);
