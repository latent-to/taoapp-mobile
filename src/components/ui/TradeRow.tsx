/**
 * One trade — a stake added or removed on a subnet — as the wallet's trades and a
 * subnet's swaps both draw it: the subnet's logo with its `DirectionBadge`, who moved how
 * much, when, and at what price. A tap copies the account's address.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { SubnetLogo } from '@/src/components/SubnetLogo';
import { ListRank } from '@/src/components/ui/ListRank';
import { shellStyles } from '@/src/components/ui/PaginatedListShell';
import { useToast } from '@/src/contexts/ToastContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { truncateAddress } from '@/src/lib/address-format';
import { groupThousands } from '@/src/lib/group-thousands';
import { formatAmount, formatTimestamp } from '@/src/lib/transaction-utils';
import { dataListLeadingMarkSlot, useTheme } from '@/src/theme';
import type { SubnetTransaction } from '@/src/types/api';
import { DirectionBadge } from '@/src/components/ui/DirectionBadge';

export const TradeRow = React.memo(function TradeRow({
    item,
    tokenSymbolFor,
    rankIndex = 0,
    rankDigits = null,
    alignLeadingMark = false,
}: {
    item: SubnetTransaction;
    /**
     * The subnet's token glyph, from whatever data the host already holds — the same
     * per-subnet letters the asset lists wear. Falls back to the generic α; Root is
     * always τ, because on Root alpha and TAO are the same coin.
     */
    tokenSymbolFor?: (netuid: number) => string | undefined;
    /** The row's place in its list, from 0. */
    rankIndex?: number;
    /** Digits in the list's widest rank; no number without it. */
    rankDigits?: number | null;
    /** Wallet's unnumbered rows start their visible mark on the page inset. */
    alignLeadingMark?: boolean;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const { showToast } = useToast();
    const s = shellStyles(colors, layout);

    const isBuy = item.event_id === 'StakeAdded';
    const actionLine = `${truncateAddress(item.coldkey)} ${isBuy ? 'staked' : 'unstaked'}`;

    const copyAddress = async () => {
        try {
            await Clipboard.setStringAsync(item.coldkey);
            showToast(`Address ${truncateAddress(item.coldkey)} copied`, {
                type: 'success',
                position: 'bottom',
            });
        } catch {
            showToast('Failed to copy address', { type: 'error', position: 'bottom' });
        }
    };

    return (
        <TouchableOpacity style={s.row} onPress={copyAddress} activeOpacity={0.7}>
            <ListRank index={rankIndex} digits={rankDigits}>
                <View
                    style={[
                        s.iconContainer,
                        (alignLeadingMark || rankDigits !== null) && dataListLeadingMarkSlot,
                    ]}
                >
                    <SubnetLogo netuid={item.netuid} size="lg" />
                    <DirectionBadge direction={isBuy ? 'in' : 'out'} />
                </View>
            </ListRank>
            <View style={s.rowContent}>
                <View style={s.rowTopLine}>
                    <Text style={s.actionText} numberOfLines={1}>
                        {actionLine}
                    </Text>
                    <Text style={[s.amountPrimary, isBuy ? s.amountPositive : s.amountNegative]}>
                        {/* The chain event carries the alpha count in both directions; the
                            glyph says which coin. */}
                        {`${isBuy ? '+' : '-'}${formatAmount(item.amount_out)} ${
                            item.netuid === 0 ? 'τ' : (tokenSymbolFor?.(item.netuid) ?? 'α')
                        }`}
                    </Text>
                </View>
                <View style={s.rowBottomLine}>
                    <Text style={s.timestampText}>{formatTimestamp(item.timestamp)}</Text>
                    <Text style={s.secondaryText}>@ {groupThousands(item.price.toFixed(5))} τ</Text>
                </View>
            </View>
        </TouchableOpacity>
    );
});
