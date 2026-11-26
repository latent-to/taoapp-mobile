/**
 * The account's head on its page — a twin of the Pending item's (2026-10-26): its
 * identicon, its name and its kind (the badge, or "Key on this phone" for a key that wears
 * none); no SIGN and no figure on it, as the extension's (2026-10-27). Its one (!) says
 * what the chain no longer holds: a relation Not found, or a pure gone (2026-10-29). Then
 * its facts, the role on the left and the value on the right; its balance and stake open its
 * wallet.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AccountBadge, accountBadgeSpeech } from '@/src/components/ui/AccountBadge';
import { accountListMarkSize } from '@/src/components/ui/AccountListRow';
import { COPY_ADDRESS_HINT, COPY_VALUE_HINT } from '@/src/components/ui/CopyGlyph';
import { Divider } from '@/src/components/ui/Divider';
import { FactRow, ItemHead } from '@/src/components/ui/ItemHead';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { SubstrateIdenticon } from '@/src/components/ui/SubstrateIdenticon';
import { useCopyValue } from '@/src/hooks/useCopyValue';
import type { AccountDetailsModel } from '@/src/lib/account-details';
import { truncateAddress } from '@/src/lib/address-format';
import type { ProxyMark } from '@/src/lib/proxy-relationships';
import type { StoredWallet } from '@/src/types/wallet';
import { componentSizes, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function AccountHead({
    wallet,
    model,
    proxyMark = null,
    onConnectLedger,
    onOpenWallet,
    onOpenAccount,
    nameField,
}: {
    wallet: StoredWallet;
    model: AccountDetailsModel;
    /** Where it is the real of relations the chain holds. */
    proxyMark?: ProxyMark | null;
    onConnectLedger: () => void;
    /** Makes this account the active one and opens its wallet. */
    onOpenWallet: () => void;
    /** Opens the details of an account a fact names, kept on this phone. */
    onOpenAccount: (walletId: string) => void;
    /** Its name as a field, while it is renamed (`useInlineRename`). */
    nameField?: React.ComponentProps<typeof ItemHead>['titleField'];
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const copy = useCopyValue();
    // Said as it is drawn: its kind — the badge, or the caption of a key that wears none — and
    // its Proxy mark. Its kind only: a Ledger's state belongs to a screen where it signs.
    const kindWords = [model.head.caption, accountBadgeSpeech({ wallet, proxyMark })]
        .filter(Boolean)
        .join(', ');
    return (
        <ItemHead
            mark={<SubstrateIdenticon value={wallet.address} size={accountListMarkSize} />}
            title={wallet.label}
            {...(nameField ? { titleField: nameField } : {})}
            warnings={model.head.warnings}
            testID="account-details-head"
            status={
                // Its kind, one element to VoiceOver.
                <View style={s.statusLine} accessible accessibilityLabel={kindWords || undefined}>
                    {model.head.caption && <Text style={s.kind}>{model.head.caption}</Text>}
                    <AccountBadge wallet={wallet} proxyMark={proxyMark} />
                </View>
            }
        >
            {/* What it is, set off from what it holds and does. */}
            <Divider />
            <View>
                {model.facts.map(fact =>
                    fact.copy ? (
                        <FactRow
                            key={fact.role}
                            role={fact.role}
                            value={truncateAddress(fact.value)}
                            onPress={() => void copy(fact.copy!)}
                            accessibilityLabel={`${fact.role} ${truncateAddress(fact.value)}`}
                            accessibilityHint={
                                fact.role === 'Address' ? COPY_ADDRESS_HINT : COPY_VALUE_HINT
                            }
                            {...(fact.testID ? { testID: fact.testID } : {})}
                        />
                    ) : fact.opensWallet ? (
                        <FactRow
                            key={fact.role}
                            role={fact.role}
                            value={fact.value}
                            onPress={onOpenWallet}
                            opens
                            accessibilityLabel={`${fact.role}, ${fact.value}`}
                            accessibilityHint="Opens this account's wallet"
                        />
                    ) : fact.account ? (
                        // An account a fact names opens its details when it is on this phone,
                        // else copies, as every account row on the page.
                        <FactRow
                            key={fact.role}
                            role={fact.role}
                            account={{ address: fact.account, label: fact.value }}
                            onPress={
                                fact.heldId
                                    ? () => onOpenAccount(fact.heldId!)
                                    : () => void copy(fact.account!)
                            }
                            opens={fact.heldId !== undefined}
                            accessibilityLabel={`${fact.role}, ${fact.value}`}
                            accessibilityHint={
                                fact.heldId ? 'Opens its account details' : COPY_ADDRESS_HINT
                            }
                        />
                    ) : (
                        <FactRow
                            key={fact.role}
                            role={fact.role}
                            value={fact.value}
                            accessibilityLabel={`${fact.role}, ${fact.value}`}
                        />
                    )
                )}
            </View>
            {model.notice && (
                <InlineNotice
                    tone="warning"
                    text={model.notice.text}
                    trailing={
                        <TouchableOpacity
                            style={s.noticeAction}
                            onPress={onConnectLedger}
                            accessibilityRole="button"
                            accessibilityLabel="Connect Ledger"
                        >
                            <Text style={s.noticeActionText}>Connect Ledger</Text>
                        </TouchableOpacity>
                    }
                />
            )}
        </ItemHead>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        statusLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        kind: { ...textStyles(colors).caption, color: colors.text.secondary },
        noticeAction: { minHeight: componentSizes.touchTarget, justifyContent: 'center' },
        noticeActionText: { ...textStyles(colors).label, color: colors.accent.primary },
    })
);
