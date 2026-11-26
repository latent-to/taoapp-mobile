/**
 * AccountHeaderRow — the active-account row shown at the top of the Lite
 * Wallet and Pro Portfolio screens. Tapping it opens the account sheet.
 */
import React from 'react';
import { truncateAddress } from '@/src/lib/address-format';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SubstrateIdenticon } from '@/src/components/ui/SubstrateIdenticon';
import { GroundFill } from '@/src/components/ui/ScreenGround';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';

import {
    accountRowIconSize,
    amountFigures,
    type ColorPalette,
    componentSizes,
    type ModeLayout,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { AccountBadge, accountBadgeSpeech } from '@/src/components/ui/AccountBadge';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

/**
 * `balance` appears only once the balance card has scrolled out of view. The row stays pinned to
 * the top of the screen, so without it the figure the user came for would be gone from sight;
 * with it, the pinned row carries the one number that matters.
 */
export function AccountHeaderRow({
    onPress,
    balance,
    disabled = false,
    signing = false,
}: {
    onPress: () => void;
    balance?: string | null;
    disabled?: boolean;
    /** A screen where this account signs: a Ledger's state is drawn in its badge. */
    signing?: boolean;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const wallet = useWallet();
    const proxyMarks = useProxyMarks();
    const s = styles(colors);
    if (!wallet.activeWallet) return null;
    const badge = {
        wallet: wallet.activeWallet,
        proxyMark: proxyMarks(wallet.activeWallet),
        ...(signing
            ? { connected: wallet.isConnected, ledgerConnection: wallet.ledgerConnection }
            : {}),
    };
    return (
        <TouchableOpacity
            style={s.row}
            testID="account-header-row"
            onPress={onPress}
            disabled={disabled}
            accessibilityState={{ disabled }}
            // Out to the screen's edge: a thumb aiming at the chevron lands past it.
            hitSlop={{ right: layout.screenPadding }}
            accessibilityRole="button"
            accessibilityLabel="Choose account"
            // The account it is now, said as drawn: its name, then its badge in words.
            accessibilityValue={{
                text: [wallet.activeWallet.label, accountBadgeSpeech({ ...badge, form: 'icon' })]
                    .filter(Boolean)
                    .join(', '),
            }}
        >
            <GroundFill />
            <SubstrateIdenticon value={wallet.activeWallet.address} size={accountRowIconSize} />
            <View style={s.text}>
                <Text style={s.title} numberOfLines={1}>
                    {wallet.activeWallet.label}
                </Text>
                <View style={s.captionRow}>
                    {/* Beside the address: icons, as in an account row. */}
                    <AccountBadge {...badge} form="icon" />
                    <Text style={s.secondary} numberOfLines={1}>
                        {truncateAddress(wallet.activeWallet.address)}
                    </Text>
                </View>
            </View>
            {/* The hero's recipe: at large system font sizes the figure shrinks in place to
            fit rather than squeezing the account's name out of the row — truncating a
            balance would misstate it. */}
            {balance ? (
                <AmountText
                    style={s.balance}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.5}
                >
                    {balance}
                </AmountText>
            ) : null}
            {/* Centred on the hero card's toggle below it, so the two controls stand in one
             * column. The whole row is the target, out to the screen's edge. */}
            <View style={s.chevron}>
                <Icon name="expand" role="control" color={colors.text.tertiary} />
            </View>
        </TouchableOpacity>
    );
}

/** The account name's leading side bearing at its size, in points — an optical nudge. */
const NAME_SIDE_BEARING = 1;

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // The row is pinned over scrolling content. Padding keeps the list from touching the
        // account's name, and an opaque background makes content disappear behind the row instead of
        // meeting it at a hairline seam.
        // The identicon stands on the title line — where every screen's title and lists
        // start — and the name follows it at the step every account row in the app uses
        // (`AccountListRow`). One row, the same on every screen that pins it.
        row: {
            minHeight: componentSizes.touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,

            paddingBottom: spacing.sm,
            backgroundColor: colors.background.primary,
        },
        captionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        // The trailing control ends on the page gutter.
        chevron: {
            alignItems: 'flex-end',
            justifyContent: 'center',
        },
        // A wide pinned balance takes at most half the row, so the name stays readable; the
        // balance yields by shrinking its font, not by truncating (see the call site).
        // The name's first letter stands about a point inside its own box (the face's side
        // bearing), so the text is drawn that point closer: the visible gap from the
        // identicon to the letter then equals the visible edge before the identicon.
        text: {
            flex: 1,
            gap: spacing.xs,
            minWidth: spacing.xxl * 2,
            marginLeft: -NAME_SIDE_BEARING,
        },
        balance: {
            ...amountFigures,
            fontSize: typography.fontSize.base,
            color: colors.text.primary,
            flexShrink: 1,
            maxWidth: '50%',
        },
        title: {
            fontFamily: typography.fontFamily.semiBold,
            fontSize: typography.fontSize.md,
            color: colors.text.primary,
        },
        secondary: { ...textStyles(colors).caption },
    })
);
