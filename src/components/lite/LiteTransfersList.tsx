import type { FiatMeta } from '@/src/lib/fiat-currencies';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useToast } from '@/src/contexts/ToastContext';
import { isSameAccount, truncateAddress } from '@/src/lib/address-format';
import {
    amountFigures,
    borderRadius,
    type ColorPalette,
    dataListRow,
    dataListMark,
    dataListLeadingMarkSlot,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import type { UserTransfer } from '@/src/types/api';
import { formatTimestamp } from '@/src/lib/transaction-utils';
import { formatTaoUsdPresentation } from '@/src/lib/currency-preference';
import { ListRank } from '@/src/components/ui/ListRank';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';
import { DirectionBadge } from '@/src/components/ui/DirectionBadge';
import { SubstrateIdenticon } from '@/src/components/ui/SubstrateIdenticon';

export function LiteTransferRow({
    item,
    address,
    taoUsdPrice,
    isUsdMode,
    fiat,
    fxNumber,
    rankIndex = 0,
    rankDigits = null,
}: {
    item: UserTransfer;
    address: string;
    taoUsdPrice: number;
    isUsdMode: boolean;
    fiat: FiatMeta;
    fxNumber: number | null;
    /** The row's place in its list, from 0. */
    rankIndex?: number;
    /** Digits in the list's widest rank; no number without it. */
    rankDigits?: number | null;
}) {
    const { colors } = useTheme();
    const { showToast } = useToast();
    const s = styles(colors);
    const incoming = isSameAccount(item.transfer_to, address);
    const other = incoming ? item.transfer_from : item.transfer_to;
    // The one presentation every Lite amount answers to: the currency toggle reaches
    // this row exactly like it reaches the asset rows, τ glyph and all.
    const amount = formatTaoUsdPresentation({
        taoAmount: item.amount,
        taoUsdPrice,
        isUsdMode,
        fiat,
        fxNumber,
    });
    // The counterparty is shown truncated, so the row itself has to be the way to the
    // whole address — the same tap, and the same confirmation, the trades list gives.
    const handleCopyAddress = async () => {
        try {
            await Clipboard.setStringAsync(other);
            showToast(`Address ${truncateAddress(other)} copied`, {
                type: 'success',
                position: 'bottom',
            });
        } catch {
            showToast('Failed to copy address', { type: 'error', position: 'bottom' });
        }
    };
    // Who it was with, as a trade shows its subnet: the counterparty's identicon wearing the
    // direction's badge. Signed money wears the badge's colour.
    return (
        <TouchableOpacity
            style={s.row}
            onPress={handleCopyAddress}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`${incoming ? 'Received from' : 'Sent to'} ${truncateAddress(other)}`}
            accessibilityHint="Copies the counterparty address"
        >
            <ListRank index={rankIndex} digits={rankDigits}>
                <View style={s.mark}>
                    <View style={s.disc}>
                        <SubstrateIdenticon value={other} size={dataListMark.disc} />
                    </View>
                    <DirectionBadge direction={incoming ? 'in' : 'out'} />
                </View>
            </ListRank>
            <View style={s.rowText}>
                <Text style={s.title}>{incoming ? 'Received' : 'Sent'}</Text>
                <Text style={s.secondary}>
                    {incoming ? 'from' : 'to'} {truncateAddress(other)}
                </Text>
            </View>
            <View style={s.amountColumn}>
                <AmountText style={[s.amount, incoming ? s.amountIn : s.amountOut]}>
                    {amount === '—' ? amount : `${incoming ? '+' : '-'}${amount}`}
                </AmountText>
                <Text style={s.time}>{formatTimestamp(item.timestamp)}</Text>
            </View>
        </TouchableOpacity>
    );
}
const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        row: dataListRow,
        mark: dataListLeadingMarkSlot,
        // A circle, not a corner: the identicon clipped round, on the disc's ground.
        disc: {
            width: dataListMark.disc,
            height: dataListMark.disc,
            borderRadius: borderRadius.full,
            overflow: 'hidden',
            backgroundColor: colors.background.tertiary,
        },
        rowText: { flex: 1, gap: spacing.xs },
        title: {
            fontFamily: typography.fontFamily.medium,
            fontSize: typography.fontSize.base,
            color: colors.text.primary,
        },
        secondary: { ...textStyles(colors).caption },
        amountColumn: { alignItems: 'flex-end', gap: spacing.xs },
        amount: {
            ...amountFigures,
            fontSize: typography.fontSize.sm,
            writingDirection: 'ltr',
        },
        amountIn: { color: colors.status.success },
        amountOut: { color: colors.status.error },
        time: { ...textStyles(colors).caption, textAlign: 'right' },
    })
);
