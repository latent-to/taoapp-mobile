/**
 * A root validator's basket on its page: what the fund is worth, what the account's part of
 * it would pay on a claim, and the way in. Nothing shows where the chain sells no baskets.
 * A secondary block of a page already shown, so its figures fill in under a heading that is
 * already there, and a failed read offers Retry beside it.
 */
import { ownKeyRefusal } from '@/src/lib/signer-descriptor';
import { logChainFailure } from '@/src/lib/subtensor-ws-client';
import React, { useContext, useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AmountText } from '@/src/components/ui/AmountText';
import { CommandCapsule } from '@/src/components/ui/CommandCapsule';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { WalletContext } from '@/src/contexts/WalletContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { BasketCard as BasketCardData } from '@/src/lib/basket-buy';
import { formatRaoFixedDown } from '@/src/lib/swap/amount';
import { TAO_SYMBOL } from '@/src/lib/format-utils';
import { resolveWalletTradeCapability } from '@/src/lib/wallet-trade-capability';
import {
    amountFigures,
    figureFitProps,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

const RETRY_HIT_SLOP = {
    top: spacing.sm,
    bottom: spacing.sm,
    left: spacing.base,
    right: spacing.base,
};

export function BasketCard({
    hotkey,
    refreshToken,
    onBuy,
}: {
    hotkey: string;
    /** Bumped after a buy: the fund and the account's part are read again. */
    refreshToken: number;
    onBuy: () => void;
}) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    const subtensor = useContext(SubtensorContext);
    const wallet = useContext(WalletContext);
    const { generation } = useNetwork();
    const address = wallet?.address ?? null;
    // A read belongs to the network, validator and account it was made for: figures read for
    // another are never shown, nor bought on.
    const readKey = `${generation}|${hotkey}|${address ?? ''}`;
    const [read, setRead] = useState<{ key: string; card: BasketCardData } | null>(null);
    const [failedKey, setFailedKey] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!subtensor) return;
        let active = true;
        // A failure is cleared by a read that comes back, not by asking again.
        void (async () => {
            try {
                const next = await subtensor.getBasketCard(hotkey, address);
                if (active) {
                    setRead({ key: readKey, card: next });
                    setFailedKey(null);
                }
            } catch (error) {
                logChainFailure('[BasketCard] read failed:', error);
                if (active) setFailedKey(readKey);
            }
        })();
        return () => {
            active = false;
        };
    }, [subtensor, hotkey, address, readKey, refreshToken, attempt]);
    const card = read !== null && read.key === readKey ? read.card : null;
    // A failed read is said, and offers Retry, even over figures read before it: nothing is
    // bought on a read that did not come back.
    const failed = failedKey === readKey;

    // This chain sells no baskets: nothing to say about one.
    if (card?.kind === 'unavailable') return null;
    const ready = card?.kind === 'ready' ? card : null;
    const tradeCapability = resolveWalletTradeCapability({
        activeWallet: wallet?.activeWallet ?? null,
        address,
        isConnected: wallet?.isConnected ?? false,
    });

    return (
        <View style={s.card} testID="ValidatorBasket">
            <View style={s.content}>
                <View style={s.titleRow}>
                    <Text style={s.title}>Basket</Text>
                    <HelpHint topic="basket" />
                </View>
                {failed && ready === null ? (
                    <Text style={s.note}>Could not load the basket.</Text>
                ) : ready === null ? (
                    <SkeletonBox width={'60%'} height={typography.fontSize.base} />
                ) : ready.seeding ? (
                    <Text style={s.note}>This basket is still being set up.</Text>
                ) : (
                    <View style={s.figures}>
                        <Figure
                            label="Worth"
                            value={`${formatRaoFixedDown(ready.summary.navRao, 2)} ${TAO_SYMBOL}`}
                            s={s}
                        />
                        {ready.positionRao !== null && (
                            <Figure
                                label="Your part"
                                value={`${formatRaoFixedDown(ready.positionRao, 4)} ${TAO_SYMBOL}`}
                                s={s}
                            />
                        )}
                    </View>
                )}
            </View>
            {failed ? (
                <TouchableOpacity
                    onPress={() => setAttempt(count => count + 1)}
                    accessibilityRole="button"
                    accessibilityLabel="Retry loading the basket"
                    hitSlop={RETRY_HIT_SLOP}
                    testID="ValidatorBasketRetry"
                >
                    <Text style={s.retry}>Retry</Text>
                </TouchableOpacity>
            ) : ready !== null && !ready.seeding ? (
                <CommandCapsule
                    label={
                        tradeCapability === 'view-only'
                            ? ownKeyRefusal(wallet?.activeWallet, 'Watch-only')
                            : 'Buy'
                    }
                    enabled={tradeCapability === 'ready'}
                    // Refused, it says why aloud, as it shows it.
                    accessibilityLabel={
                        tradeCapability === 'view-only'
                            ? ownKeyRefusal(wallet?.activeWallet, 'Watch-only')
                            : 'Buy into this basket'
                    }
                    testID="ValidatorBasketBuy"
                    onPress={onBuy}
                />
            ) : null}
        </View>
    );
}

function Figure({
    label,
    value,
    s,
}: {
    label: string;
    value: string;
    s: ReturnType<typeof styles>;
}) {
    return (
        <View style={s.figure} accessible accessibilityLabel={`${label}: ${value}`}>
            <Text style={s.figureLabel}>{label}</Text>
            <AmountText style={s.figureValue} {...figureFitProps}>
                {value}
            </AmountText>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        card: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.base,
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.card,
            paddingHorizontal: spacing.base,
            paddingVertical: spacing.sm,
        },
        content: {
            flex: 1,
            minWidth: 0,
            gap: spacing.sm,
        },
        titleRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        title: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        retry: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
        note: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
        figures: {
            gap: spacing.xs,
        },
        figure: {
            flexDirection: 'row',
            alignItems: 'baseline',
            gap: spacing.sm,
        },
        figureLabel: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        figureValue: {
            ...amountFigures,
            flex: 1,
            minWidth: 0,
            fontSize: typography.fontSize.md,
            color: colors.text.primary,
        },
    })
);
