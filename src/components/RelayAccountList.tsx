/**
 * Choosing who sends an encrypted swap: the TAOApp relay, or an account of the user's own.
 *
 * One list, two hosts. Settings shows it in its own sheet; the swap's Advanced gear shows it
 * as an inner view of the open form, because the app shows one sheet at a time.
 * Either way the choice lands in the one MEV preference both read.
 *
 * Only in-app accounts are offered: a watch-only account holds no key, and a Ledger
 * account's key never leaves its device.
 */
import { formatFeeAmount } from '@/src/lib/fee-breakdown';
import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountListMark } from '@/src/components/ui/AccountListMark';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { sortAccountsByLabel } from '@/src/lib/account-list';
import { SheetTitle } from '@/src/components/ui/SheetTitle';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { AccountBadge, BadgePill } from '@/src/components/ui/AccountBadge';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { BalanceSkeleton } from '@/src/components/ui/SkeletonBox';
import { useMevPreference } from '@/src/contexts/MevPreferenceContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { useWallet } from '@/src/hooks/useWallet';
import { formatRaoDown } from '@/src/lib/swap/amount';
import { MIN_RELAY_BALANCE_RAO } from '@/src/lib/swap/mev-mode';
import { amountFigures, type ColorPalette, spacing, textStyles, useTheme } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { AmountText } from '@/src/components/ui/AmountText';
import { isInAppSource } from '@/src/types/wallet';
import { hasTaoAppRelay } from '@/src/backendless/features';
import { RELAY_NOT_HERE } from '@/src/backendless/wording';

/**
 * The one face this sheet wears in both hosts: the name, and the (?) that explains it —
 * the explanation lives in the topic, never as a paragraph under the title. The host
 * that pushed the list over an already-open sheet passes `onBack`; the standalone
 * sheet's way out is the ✕ every sheet carries.
 */
export function RelayAccountSheetTitle({
    onBack,
    backTestID,
}: {
    onBack?: () => void;
    backTestID?: string;
}) {
    return (
        <SheetTitle
            title="Relay account"
            help="mev-relay-account"
            {...(onBack ? { onBack } : {})}
            {...(backTestID ? { backTestID } : {})}
        />
    );
}

/** The TAOApp relay's mark, sized to sit where an account wears its identicon. */
export function TaoAppRelayAvatar() {
    return <AccountListMark image={require('../../assets/icon.png')} />;
}

export function RelayAccountList({ onChosen }: { onChosen: () => void }) {
    const { colors } = useTheme();
    const s = styles(colors);
    const { wallets } = useWallet();
    const proxyMarks = useProxyMarks();
    const { profile } = useNetwork();
    const hasRelayService = hasTaoAppRelay(profile);
    const subtensor = useContext(SubtensorContext);
    const { preference, setPreference } = useMevPreference();
    const [balances, setBalances] = useState<
        Record<string, { display: string; rao: bigint | null }>
    >({});

    const choices = useMemo(
        // By name, as every account list in the app is ordered.
        () => sortAccountsByLabel(wallets).filter(wallet => isInAppSource(wallet.source)),
        [wallets]
    );

    // The wrapper fee comes out of whichever account is chosen, so the choice is not
    // meaningful without seeing what each one holds. Read while the list is on screen —
    // both hosts mount it only then. Alongside the display string, the reading itself: an
    // account under the floor is not offered at all. An unreadable balance stays
    // choosable: unknown is not broke, and the swap's own gate holds the exact check.
    useEffect(() => {
        if (!subtensor) return;
        let cancelled = false;
        void Promise.all(
            choices.map(async wallet => {
                try {
                    // Strict: the lenient reader answers 0 on failure, which would mark an
                    // unread account broke and take it off the list.
                    const rao = await subtensor.getBalanceRaoStrict(wallet.address);
                    return [wallet.id, { display: `${formatRaoDown(rao, 4)} τ`, rao }] as const;
                } catch {
                    return [wallet.id, { display: '—', rao: null }] as const;
                }
            })
        ).then(entries => {
            if (!cancelled) setBalances(Object.fromEntries(entries));
        });
        return () => {
            cancelled = true;
        };
    }, [subtensor, choices]);

    const selected = choices.find(wallet => wallet.id === preference.personalRelayWalletId) ?? null;

    const choose = useCallback(
        (walletId: string | null) => {
            setPreference(current => ({
                ...current,
                personalRelayWalletId: walletId,
                // Choosing an account is choosing to use it; leaving none falls back to ours.
                mode: walletId === null ? 'external' : 'personal',
            }));
            onChosen();
        },
        [setPreference, onChosen]
    );

    return (
        <View style={s.sections}>
            {/* Two kinds of sender, two groups: the service we run, priced per swap, and
                the user's own accounts, which pay from what they hold. One flat list made
                the service read as just another account. */}
            <View style={s.section}>
                <GroupTitle title="TAOApp service" />
                <AccountListRow
                    label="TAOApp relay"
                    // The brand mark where the accounts wear identicons: this row is ours, not an
                    // address. The caption states the deal — encrypted delivery at the price the
                    // relay itself reports (cached daily).
                    avatar={<TaoAppRelayAvatar />}
                    caption={hasRelayService ? 'Encrypted delivery' : RELAY_NOT_HERE}
                    // Where every other row's number sits: the amount column on the right. "fee"
                    // spelt out, because the numbers above and below it are balances and a bare
                    // amount here would read as one. Without a relay the caption says why and the
                    // row stands greyed: nothing else is needed.
                    trailing={
                        hasRelayService ? (
                            <AmountText style={s.balance}>
                                {profile.relay!.feeRao > 0n
                                    ? `fee ${formatFeeAmount(profile.relay!.feeRao)}`
                                    : 'free'}
                            </AmountText>
                        ) : undefined
                    }
                    selected={selected === null}
                    disabled={!hasRelayService}
                    accessibilityState={{
                        selected: selected === null,
                        disabled: !hasRelayService,
                    }}
                    onPress={() => choose(null)}
                    testID="mev-relay-account-none"
                />
            </View>
            <View style={s.section}>
                <GroupTitle title="Your accounts" />
                {/* Watch-only holds no key and a Ledger's key never leaves its device, so
                with nothing else the list would just end — said out loud instead, the way
                the extension says it. */}
                {choices.length === 0 && (
                    <Text style={s.noChoices}>
                        No eligible accounts — only an account created or imported here can sign as
                        a relay.
                    </Text>
                )}
                {choices.length > 0 && (
                    <View>
                        {choices.map((wallet, index) => {
                            const balance = balances[wallet.id];
                            const insufficient =
                                balance?.rao !== null &&
                                balance?.rao !== undefined &&
                                balance.rao < MIN_RELAY_BALANCE_RAO;
                            return (
                                <React.Fragment key={wallet.id}>
                                    {index > 0 && <AccountListDivider />}
                                    <AccountListRow
                                        address={wallet.address}
                                        label={wallet.label}
                                        badge={
                                            <AccountBadge
                                                wallet={wallet}
                                                proxyMark={proxyMarks(wallet)}
                                            />
                                        }
                                        // Every signing account is offered, the trading one included — the
                                        // chain permits it, and the swap resolves that choice to direct, both
                                        // nonces coordinated on the one account. Under the floor it is not
                                        // offered: a relay that cannot pay for a wrapper is a swap that fails
                                        // at the second signature — the warning badge carries the reason, the
                                        // way the extension draws it.
                                        trailing={
                                            balance ? (
                                                // The extension's arrangement exactly: the warning pill on the
                                                // row's centre line, the figure to its right.
                                                <View style={s.balanceCell}>
                                                    {insufficient && (
                                                        <BadgePill
                                                            label="Insufficient balance"
                                                            tone="warning"
                                                        />
                                                    )}
                                                    <AmountText style={s.balance}>
                                                        {balance.display}
                                                    </AmountText>
                                                </View>
                                            ) : (
                                                // Not read yet is not "no balance": the amount column pulses
                                                // until the chain answers.
                                                <BalanceSkeleton />
                                            )
                                        }
                                        selected={wallet.id === preference.personalRelayWalletId}
                                        disabled={insufficient}
                                        accessibilityState={{
                                            selected:
                                                wallet.id === preference.personalRelayWalletId,
                                            disabled: insufficient,
                                        }}
                                        onPress={() => choose(wallet.id)}
                                        testID={`mev-relay-account-${wallet.id}`}
                                    />
                                </React.Fragment>
                            );
                        })}
                    </View>
                )}
            </View>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        sections: {
            gap: spacing.lg,
        },
        // The (?) rides right behind the words — the corner belongs to the sheet's ✕,
        // and the row keeps the same room for it the default string title keeps.
        section: {
            gap: spacing.sm,
        },
        noChoices: {
            ...textStyles(colors).caption,
            paddingVertical: spacing.md,
            textAlign: 'center',
        },
        /** The warning pill and the figure abreast, both on the row's centre line. */
        balanceCell: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        balance: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.secondary,
            writingDirection: 'ltr',
        },
    })
);
