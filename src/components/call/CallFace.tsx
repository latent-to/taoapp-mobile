/**
 * A call's face: what it does, as a person checks it before it runs — one call by its
 * verb, its amount large and the accounts it touches; several by how they run together, a row
 * each, a fallback told apart; what only starts later said so; what is not read named by its
 * pallet only. Whatever in it costs everything is said above it, in red; the chain it runs
 * down is drawn under it. One face for Pending and for a site's request.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { COPY_ADDRESS_HINT, CopyGlyph } from '@/src/components/ui/CopyGlyph';
import { useCopyValue } from '@/src/hooks/useCopyValue';
import { SubnetLogo } from '@/src/components/SubnetLogo';
import { CallPath } from '@/src/components/proxy/CallPath';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AmountText } from '@/src/components/ui/AmountText';
import { FigureText } from '@/src/components/ui/FigureText';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { truncateAddress } from '@/src/lib/address-format';
import { groupThousands } from '@/src/lib/group-thousands';
import {
    amountWords,
    containerWords,
    COUNTERPART_WORDS,
    leafVerb,
    type CallLeaf,
    type CallSummary,
} from '@/src/lib/call-summary';
import { accountSs58, type PublicKeyHex } from '@/src/lib/proxy-relations';
import type { CallDanger } from '@/src/lib/walletconnect/dangerous-calls';
import {
    amountFigures,
    figureFitProps,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

interface CallFaceProps {
    readonly summary: CallSummary;
    /** An account's name on this phone, or its short address. */
    readonly labelOf: (account: PublicKeyHex) => string;
    readonly dangers?: readonly CallDanger[];
    /**
     * Under a head that already names the call, its kind, where it stands and who (Pending's
     * `PendingItemView`): only what the call does — its amount, where it goes, its calls.
     */
    readonly bodyOnly?: boolean;
    /** The host names the account it runs as just above (a site's request): not said twice. */
    readonly runsAsAbove?: boolean;
    readonly testID?: string;
}

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

const DEFERRED: Record<NonNullable<CallLeaf['deferred']>, string> = {
    approve: 'Approves an operation by its hash',
    cancel: 'Cancels an operation by its hash',
    announce: 'Announces a call by its hash',
    'awaits-approvals': 'Starts approval: runs once its signatories approve',
    'may-run': 'Approves an open operation: runs now if this is the last approval',
};

export function CallFace({
    summary,
    labelOf,
    dangers = [],
    bodyOnly = false,
    runsAsAbove = false,
    testID = 'call-face',
}: CallFaceProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const copy = useCopyValue();
    const single =
        summary.container === 'single' && summary.leaves.length === 1 ? summary.leaves[0] : null;
    // One fork under another: how they run together is read out whole below.
    const count = summary.leaves.length;
    const over = summary.layered
        ? `${groupThousands(String(count))} ${count === 1 ? 'call' : 'calls'}`
        : containerWords(summary.container, count);

    /**
     * An account as every account row draws it: its identicon (from the whole key), its name on
     * this phone, its short address under it. Tapped, it copies the whole address.
     */
    const account = (role: string, key: PublicKeyHex) => {
        const address = accountSs58(key);
        const label = labelOf(key);
        return (
            <View style={s.accountRow} key={`${role}-${key}`}>
                <Text style={s.rowLabel}>{role}</Text>
                <AccountListRow
                    flush="both"
                    address={address}
                    label={label}
                    // An unnamed account is its short address already: not said twice.
                    {...(label === truncateAddress(address) ? { caption: null } : {})}
                    accessibilityLabel={`${role} ${label}`}
                    onPress={() => void copy(address)}
                    accessibilityHint={COPY_ADDRESS_HINT}
                    trailing={<CopyGlyph />}
                    testID={`${testID}-${role.toLowerCase().replace(/ /g, '-')}`}
                />
            </View>
        );
    };

    const where = (leaf: CallLeaf) =>
        leaf.netuid !== null ? (
            <View style={s.subnetRow}>
                <SubnetLogo netuid={leaf.netuid} size="sm" />
                <Text style={s.rowValue}>{`Subnet ${leaf.netuid}`}</Text>
            </View>
        ) : null;

    const row = (leaf: CallLeaf, at: number) => (
        <View key={at} style={s.leafRow} testID={`${testID}-leaf-${at}`}>
            <View style={s.leafText}>
                <Text style={s.leafVerb}>
                    {leaf.described ? leafVerb(leaf) : `${leafVerb(leaf)} · ${leaf.pallet}`}
                </Text>
                <Text style={s.leafCaption}>
                    {[
                        leaf.fallback ? 'Only if the call before it fails' : null,
                        leaf.deferred ? DEFERRED[leaf.deferred] : null,
                        // Where it sends, though it waits on a multisig: the destination stays.
                        leaf.counterpart
                            ? `${capitalized(COUNTERPART_WORDS[leaf.counterpart.role].subject)} ${labelOf(leaf.counterpart.account)}`
                            : null,
                        // Each call says the account it runs as when that is not the whole call's.
                        leaf.runsAs !== summary.root || (!leaf.deferred && !leaf.counterpart)
                            ? `As ${labelOf(leaf.runsAs)}`
                            : null,
                    ]
                        .filter(Boolean)
                        .join(' · ')}
                </Text>
            </View>
            {leaf.amount && (
                <AmountText style={s.leafAmount} {...figureFitProps}>
                    {amountWords(leaf.amount.rao, leaf.amount.unit)}
                </AmountText>
            )}
        </View>
    );

    // Under a head that already says it all, a call with nothing more to show draws nothing:
    // no empty block holding a gap open.
    if (
        bodyOnly &&
        dangers.length === 0 &&
        (summary.leaves.length === 0 ||
            (single !== null &&
                !single.amount &&
                !single.deferred &&
                single.netuid === null &&
                !single.counterpart))
    ) {
        return null;
    }

    return (
        <View style={s.wrap} testID={testID}>
            {dangers.map(danger => (
                <InlineNotice
                    key={danger.help}
                    tone="error"
                    text={danger.text}
                    helpTopic={danger.help}
                    testID={`${testID}-danger-${danger.help}`}
                />
            ))}
            {summary.leaves.length > 0 && (
                <View style={s.card}>
                    {single ? (
                        <>
                            {!bodyOnly && (
                                <Text style={s.overline}>
                                    {single.described
                                        ? leafVerb(single)
                                        : `${leafVerb(single)} · ${single.pallet}`}
                                </Text>
                            )}
                            {single.amount && (
                                <FigureText
                                    value={amountWords(single.amount.rao, single.amount.unit)}
                                    fontSize={typography.fontSize.xxl}
                                    fit
                                    testID={`${testID}-amount`}
                                />
                            )}
                            {single.deferred && (
                                <Text style={s.rowValue}>{DEFERRED[single.deferred]}</Text>
                            )}
                            {where(single)}
                            {single.counterpart &&
                                account(
                                    COUNTERPART_WORDS[single.counterpart.role].title,
                                    single.counterpart.account
                                )}
                            {/* The path, when drawn, starts at the account it runs as: not twice. */}
                            {!bodyOnly &&
                                !runsAsAbove &&
                                !summary.path &&
                                account('Runs as', single.runsAs)}
                        </>
                    ) : (
                        <>
                            {over && <Text style={s.overline}>{over}</Text>}
                            {/* In the order they run; a fallback says it runs only on a failure. */}
                            {summary.leaves.map(row)}
                        </>
                    )}
                </View>
            )}
            {summary.path && !bodyOnly && (
                <CallPath
                    hops={summary.path.hops}
                    accounts={summary.path.accounts}
                    labelOf={labelOf}
                    copyable
                    testID={`${testID}-path`}
                />
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        wrap: { gap: spacing.sm },
        // Flat, as every block is (2026-10-22): the call on the ground it sits on.
        card: {
            gap: spacing.sm,
        },
        // The call's caption, as every group's (`GroupTitle`): the quiet ink.
        overline: { ...textStyles(colors).overline, color: colors.text.tertiary },
        accountRow: { gap: spacing.xs },
        rowLabel: { ...textStyles(colors).caption, color: colors.text.tertiary },
        rowValue: { ...textStyles(colors).caption, color: colors.text.primary },
        subnetRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        leafRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.md,
        },
        leafText: { flexShrink: 1, gap: spacing.xs },
        leafVerb: { ...textStyles(colors).rowTitle },
        leafCaption: { ...textStyles(colors).caption, color: colors.text.tertiary },
        leafAmount: {
            ...textStyles(colors).body,
            ...amountFigures,
            color: colors.text.primary,
        },
    })
);
