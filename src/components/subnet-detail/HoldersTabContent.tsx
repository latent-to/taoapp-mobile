import { openLink } from '@/src/lib/open-link';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { formatFiatParts, type FiatMeta } from '@/src/lib/fiat-currencies';
import { groupThousands } from '@/src/lib/group-thousands';
import React from 'react';
import { Divider } from '@/src/components/ui/Divider';
import { SortHeaderLabel } from '@/src/components/ui/SortHeaderLabel';
import { truncateAddress } from '@/src/lib/address-format';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
    amountFigures,
    componentSizes,
    ColorPalette,
    figureFitProps,
    listRowHeight,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { useToast } from '@/src/contexts/ToastContext';
import { LoadingSpinner } from '@/src/components/LoadingSpinner';
import { awaitsFirstData } from '@/src/lib/cached-feed';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import {
    fetchSubnetTopHolders,
    SUBNET_HOLDERS_SHOWN,
    subnetHoldersFeed,
} from '@/src/lib/history-feeds';
import { ListErrorState } from '@/src/components/ui/PaginatedListShell';
import type { SubnetHolders } from '@/src/types/api';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';
import { useFontScale } from '@/src/hooks/useFontScale';

const RANK_COLUMN_WIDTH = 24;

interface HoldersTabContentProps {
    netuid: number;
}

function formatStake(value: number): string {
    if (Math.abs(value) >= 1_000_000) {
        return `${groupThousands((value / 1_000_000).toFixed(2))}M`;
    }
    if (Math.abs(value) >= 1_000) {
        return `${(value / 1_000).toFixed(2)}K`;
    }
    return value.toFixed(2);
}

/** The backend's dollars restated in the chosen currency at today's rate; — without one. */
function formatUsd(value: number, fiat: FiatMeta, fxNumber: number | null): string {
    if (fxNumber === null) return '—';
    const fiatValue = value * fxNumber;
    // Billions and trillions are real steps for a currency of thousands to the dollar (₩, ₫).
    if (Math.abs(fiatValue) >= 1e12) {
        return formatFiatParts(`${groupThousands((fiatValue / 1e12).toFixed(2))}T`, fiat);
    }
    if (Math.abs(fiatValue) >= 1e9) {
        return formatFiatParts(`${groupThousands((fiatValue / 1e9).toFixed(2))}B`, fiat);
    }
    if (Math.abs(fiatValue) >= 1_000_000) {
        return formatFiatParts(`${groupThousands((fiatValue / 1_000_000).toFixed(2))}M`, fiat);
    }
    if (Math.abs(fiatValue) >= 1_000) {
        return formatFiatParts(`${(fiatValue / 1_000).toFixed(1)}K`, fiat);
    }
    return formatFiatParts(fiatValue.toFixed(0), fiat);
}

export function HoldersTabContent({ netuid }: HoldersTabContentProps) {
    const { colors } = useTheme();
    const { fxNumber, meta: fiat } = useFiatCurrency();
    // Rank digits grow with the system font size; the fixed rank column follows.
    const fontScale = useFontScale();
    const rankWidth = { width: Math.round(RANK_COLUMN_WIDTH * fontScale) };
    const { showToast } = useToast();
    // Kept per subnet for this run (see history-feeds): a return to the tab, or to the
    // subnet, shows the holders at once and refreshes them quietly when stale.
    const holders = useCachedFeed(subnetHoldersFeed, netuid, fetchSubnetTopHolders);
    const data: readonly SubnetHolders[] = holders.data ?? [];
    const loading = awaitsFirstData(holders);
    const error = holders.failed ? 'Could not load holders.' : null;

    // A pull on the page refreshes the holders at their source (refreshSubnetLists).
    const { refresh } = holders;

    const retry = () => void refresh();

    const handleCopyAddress = async (address: string) => {
        await Clipboard.setStringAsync(address);
        showToast(`Address ${truncateAddress(address)} copied`, {
            type: 'success',
            position: 'bottom',
        });
    };

    const handleOpenWeb = async () => {
        try {
            await openLink(`https://tao.app/subnets/${netuid}?active_tab=holders`, colors);
        } catch (err) {
            console.error('[HoldersTab] Failed to open URL:', err);
        }
    };

    if (loading) {
        return (
            <View style={styles(colors).centerContainer}>
                <LoadingSpinner size={16} />
            </View>
        );
    }

    if (error && data.length === 0) return <ListErrorState error={error} onRetry={retry} />;

    if (data.length === 0) {
        return (
            <View style={styles(colors).centerContainer}>
                <Icon name="holders" role="mark" color={colors.text.tertiary} />
                <Text style={styles(colors).emptyText}>No holders data available</Text>
            </View>
        );
    }

    return (
        <View style={styles(colors).container}>
            {/* Header */}
            <View style={styles(colors).tableHeader}>
                <SortHeaderLabel
                    title="#"
                    indicator=""
                    selected={false}
                    align="left"
                    titleStyle={[styles(colors).headerRank, rankWidth]}
                />
                <SortHeaderLabel
                    title="Holder"
                    indicator=""
                    selected={false}
                    align="left"
                    titleStyle={styles(colors).headerAddress}
                />
                <SortHeaderLabel
                    title="Alpha"
                    indicator=""
                    selected={false}
                    align="right"
                    titleStyle={styles(colors).headerAlpha}
                />
                <SortHeaderLabel
                    title="%"
                    indicator=""
                    selected={false}
                    align="right"
                    titleStyle={styles(colors).headerPct}
                />
                <SortHeaderLabel
                    title="Value"
                    indicator=""
                    selected={false}
                    align="right"
                    titleStyle={styles(colors).headerValueCol}
                />
            </View>

            {/* Rows */}
            {data.slice(0, SUBNET_HOLDERS_SHOWN).map((item, index) => (
                <React.Fragment key={item.coldkey}>
                    <TouchableOpacity
                        style={styles(colors).tableRow}
                        onPress={() => handleCopyAddress(item.coldkey)}
                        activeOpacity={0.7}
                    >
                        <Text style={[styles(colors).rank, rankWidth]} {...figureFitProps}>
                            {index + 1}
                        </Text>
                        <View style={styles(colors).holderInfo}>
                            <Text style={styles(colors).holderAddress} numberOfLines={1}>
                                {truncateAddress(item.coldkey)}
                            </Text>
                            {item.identity && item.identity.trim() && (
                                <Text style={styles(colors).holderIdentity} numberOfLines={1}>
                                    {item.identity === 'Hodler' ? 'Holder' : item.identity}
                                </Text>
                            )}
                        </View>
                        <Text style={styles(colors).alphaValue} {...figureFitProps}>
                            {formatStake(item.total_alpha_stake)}
                        </Text>
                        <Text style={styles(colors).pctValue} {...figureFitProps}>
                            {item.pct.toFixed(2)}%
                        </Text>
                        <View style={styles(colors).valueStack}>
                            <AmountText style={styles(colors).taoValue} {...figureFitProps}>
                                {formatStake(item.total_tao_stake)}τ
                            </AmountText>
                            <Text style={styles(colors).usdValue} {...figureFitProps}>
                                {formatUsd(item.total_usd_stake, fiat, fxNumber)}
                            </Text>
                        </View>
                    </TouchableOpacity>
                    {index < Math.min(data.length, SUBNET_HOLDERS_SHOWN) - 1 && <Divider />}
                </React.Fragment>
            ))}

            {/* A failed refresh leaves the holders shown, and says so. */}
            {error && <ListErrorState error={error} onRetry={retry} retrying={holders.loading} />}

            {/* Footer */}
            <TouchableOpacity style={styles(colors).footerButton} onPress={handleOpenWeb}>
                <Text style={styles(colors).footerText}>
                    Showing top {SUBNET_HOLDERS_SHOWN} holders.{' '}
                    <Text style={styles(colors).footerLink}>View more on tao.app Web</Text>
                </Text>
                <Icon name="external" role="inline" color={colors.accent.primary} />
            </TouchableOpacity>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        container: {
            gap: 0,
        },
        centerContainer: {
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.xl,
            gap: spacing.sm,
        },
        // As tall as the titles over the page's other tables, so a switch of tab moves nothing.
        tableHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            minHeight: componentSizes.touchTarget,
        },
        headerRank: {
            // Every table head in the app wears this one style.
            ...textStyles(colors).overline,
        },
        headerAddress: {
            ...textStyles(colors).overline,
            flex: 1.2,
        },
        headerAlpha: {
            ...textStyles(colors).overline,
            flex: 1,
            textAlign: 'right',
        },
        headerPct: {
            ...textStyles(colors).overline,
            flex: 0.7,
            textAlign: 'right',
        },
        headerValueCol: {
            ...textStyles(colors).overline,
            flex: 1,
            textAlign: 'right',
        },
        tableRow: {
            minHeight: listRowHeight,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.sm,
        },
        // Inset comes from the call site: the rank column's scaled width plus its gap.
        // Width comes from the call site, scaled to the system font size — one number
        // for the header and the rows.
        rank: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        holderInfo: {
            flex: 1.2,
            minWidth: 0,
        },
        holderAddress: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.medium,
            color: colors.text.primary,
        },
        holderIdentity: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        alphaValue: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.medium,
            color: colors.text.primary,
            flex: 1,
            textAlign: 'right',
        },
        pctValue: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.medium,
            color: colors.text.secondary,
            flex: 0.7,
            textAlign: 'right',
        },
        valueStack: {
            flex: 1,
            alignItems: 'flex-end',
        },
        taoValue: {
            ...textStyles(colors).label,
            // The amount face carries a real τ; Onest fakes it.
            ...amountFigures,
            color: colors.text.primary,
            writingDirection: 'ltr',
        },
        usdValue: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        emptyText: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
        },
        footerButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.md,
            marginTop: spacing.md,
        },
        footerText: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        footerLink: {
            color: colors.accent.primary,
            fontFamily: typography.fontFamily.medium,
        },
    })
);
