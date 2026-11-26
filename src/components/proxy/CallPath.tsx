/**
 * A chain of accounts, top to bottom: the account the call runs as, then each account it passes
 * through, down to the one that acts — the key that signs, or the one that announced the call.
 * Each account the app's own row (identicon, name, short address); between two, a rail with an
 * arrow up to the account signed for and the link's words. A call's path on its face and a
 * review's route alike.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { COPY_ADDRESS_HINT, CopyGlyph } from '@/src/components/ui/CopyGlyph';
import { useCopyValue } from '@/src/hooks/useCopyValue';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { Icon } from '@/src/components/icons';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { truncateAddress } from '@/src/lib/address-format';
import { pathSteps } from '@/src/lib/call-path';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { accountSs58, type PublicKeyHex } from '@/src/lib/proxy-relations';
import type { RouteHop } from '@/src/lib/route-preferences';
import {
    accountRowIconSize,
    iconSizes,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

interface CallPathProps {
    /** `hops[0]` touches the account the call runs as, as the resolver lists them. */
    readonly hops: readonly RouteHop[];
    /** The account the call runs as first, the account that acts last. */
    readonly accounts: readonly PublicKeyHex[];
    readonly labelOf: (account: PublicKeyHex) => string;
    /** What the account that acts does: "announced it", "signs"; none when the title names it. */
    readonly actorRole?: string;
    /** Null draws no heading: a route's block in the route choice is its own heading. */
    readonly title?: string | null;
    readonly help?: HelpTopicId;
    /**
     * Each row copies its account when tapped — where the path is only shown. Off where
     * the path sits inside a control of its own (the route choice, whose block is the choice).
     */
    readonly copyable?: boolean;
    readonly testID?: string;
}

export function CallPath({
    hops,
    accounts,
    labelOf,
    actorRole,
    // One name for one thing: the path a signature takes reads "Sign with" (2026-10-30).
    title = 'Sign with',
    help = 'route',
    copyable = false,
    testID = 'call-path',
}: CallPathProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const copy = useCopyValue();
    const steps = pathSteps(hops, accounts);
    if (steps.length === 0) return null;
    return (
        <View style={s.wrap} testID={testID}>
            {title !== null && <GroupTitle title={title} help={help} />}
            {/* Read row by row, so each copying row is reached on its own. */}
            <View>
                {steps.map((step, at) => {
                    const address = accountSs58(step.account);
                    const label = labelOf(step.account);
                    // The account that acts, at the bottom, says what it does; above it are where
                    // the call goes, the top one where it runs (2026-10-22: no "runs as").
                    const role = at === steps.length - 1 ? (actorRole ?? null) : null;
                    return (
                        <View key={`${step.account}-${at}`}>
                            <AccountListRow
                                flush="both"
                                address={address}
                                label={label}
                                // An unnamed account is its short address already: said once.
                                {...(label === truncateAddress(address) ? { caption: null } : {})}
                                accessibilityLabel={[label, role].filter(Boolean).join(', ')}
                                {...(copyable
                                    ? {
                                          onPress: () => void copy(address),
                                          accessibilityHint: COPY_ADDRESS_HINT,
                                      }
                                    : {})}
                                {...(role || copyable
                                    ? {
                                          trailing: (
                                              <View style={s.trailing}>
                                                  {role && <Text style={s.role}>{role}</Text>}
                                                  {copyable && <CopyGlyph />}
                                              </View>
                                          ),
                                      }
                                    : {})}
                                testID={`${testID}-${at}`}
                            />
                            {step.link !== null && (
                                <View style={s.link}>
                                    {/* The rail: up from the account below to the one it signs for. */}
                                    <View style={s.rail}>
                                        <View style={s.railLine} />
                                        <View style={s.railArrow}>
                                            <Icon name="signs-for" role="inline" />
                                        </View>
                                        <View style={s.railLine} />
                                    </View>
                                    <Text
                                        style={s.linkWords}
                                        accessibilityLabel={`through ${step.spoken}`}
                                    >
                                        {step.link}
                                    </Text>
                                </View>
                            )}
                        </View>
                    );
                })}
            </View>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        wrap: { gap: spacing.sm },
        role: { ...textStyles(colors).caption, color: colors.text.tertiary },
        trailing: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        // The rail runs down the middle of the identicons above and below it; its words sit
        // on the rows' text column.
        link: {
            flexDirection: 'row',
            alignItems: 'stretch',
            marginLeft: (accountRowIconSize - iconSizes.inline) / 2,
        },
        rail: {
            width: iconSizes.inline,
            alignItems: 'center',
        },
        railLine: {
            flex: 1,
            minHeight: spacing.xs,
            width: 2,
            backgroundColor: colors.separator.line,
        },
        // The left arrow turned a quarter: the same step mark the one-line path draws.
        railArrow: {
            transform: [{ rotate: '90deg' }],
        },
        linkWords: {
            ...textStyles(colors).caption,
            color: colors.accent.subtle,
            alignSelf: 'center',
            // Beside the rail, long words wrap within what is left of the row.
            flexShrink: 1,
            paddingLeft: (accountRowIconSize - iconSizes.inline) / 2 + spacing.sm,
            paddingVertical: spacing.xs,
        },
    })
);
