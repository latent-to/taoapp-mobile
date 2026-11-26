/**
 * The account's default route, as the preference store holds it: the route the account
 * signs with by default and how it signs, the removed one's reason once, or "None". A tap opens
 * the route chooser to set, change or remove it — the same chooser as at signing. Nothing is
 * said before the store answers: "None" while reading would be a guess.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Icon } from '@/src/components/icons';
import { RouteCollapsed, routeSpoken } from '@/src/components/proxy/RouteLine';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { useHelp } from '@/src/contexts/HelpContext';
import type { AccountDetailsModel } from '@/src/lib/account-details';
import type { DefaultStanding } from '@/src/lib/route-chooser';
import { preferenceModeWords, removedReasonLine, standingLine } from '@/src/lib/route-face';

import { componentSizes, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function AccountDefaultRoute({
    route,
    read,
    standing = 'unread',
    labelOf,
    onOpen,
}: {
    route: NonNullable<AccountDetailsModel['defaultRoute']>;
    read: boolean;
    /** How the kept default stands on the page's read; `unread` says how it was set. */
    standing?: DefaultStanding;
    labelOf: (account: string) => string;
    /** Opens the chooser; absent where nothing can be chosen. */
    onOpen?: () => void;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const { showHelp } = useHelp();
    if (!read) {
        return (
            <View style={s.block}>
                <GroupTitle title="Default signer" help="route-remember" />
            </View>
        );
    }
    const notSigning = route.kind === 'kept' ? standingLine(standing) : null;
    const mode =
        route.kind === 'kept' ? (notSigning?.words ?? preferenceModeWords(route.preference)) : '';
    const words =
        route.kind === 'kept'
            ? routeSpoken(route.hops, route.accounts, labelOf)
            : route.kind === 'removed'
              ? removedReasonLine(route.removed)
              : 'None';
    const content = (
        <View style={s.body}>
            {route.kind === 'kept' ? (
                // One line, as the chooser's list folds a route: the own key is the account alone.
                <RouteCollapsed accounts={route.accounts} labelOf={labelOf} />
            ) : (
                <Text style={s.words} testID={`account-details-default-${route.kind}`}>
                    {words}
                </Text>
            )}
            {notSigning ? (
                // The second line says it does not sign, in the row's quiet ink, with its why.
                <View style={s.standing}>
                    <Text style={s.mode} testID="account-details-default-standing">
                        {notSigning.words}
                    </Text>
                    <HelpHint topic={notSigning.help} />
                </View>
            ) : mode ? (
                <Text style={s.mode}>{mode}</Text>
            ) : null}
        </View>
    );
    return (
        <View style={s.block}>
            <GroupTitle title="Default signer" help="route-remember" />
            {onOpen ? (
                <TouchableOpacity
                    style={s.line}
                    onPress={onOpen}
                    accessibilityRole="button"
                    accessibilityLabel={[words, mode].filter(Boolean).join(', ')}
                    accessibilityHint="Opens the routes to choose the default"
                    // One element hides its (?): the explanation is an action on it.
                    accessibilityActions={
                        notSigning ? [{ name: 'explain', label: 'Explain' }] : undefined
                    }
                    onAccessibilityAction={
                        notSigning
                            ? event => {
                                  if (event.nativeEvent.actionName === 'explain') {
                                      showHelp(notSigning.help);
                                  }
                              }
                            : undefined
                    }
                    testID="account-details-default-route"
                >
                    {content}
                    <Icon name="open" role="control" />
                </TouchableOpacity>
            ) : (
                <View style={s.line} testID="account-details-default-route">
                    {content}
                </View>
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        block: { gap: spacing.xs },
        line: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            minHeight: componentSizes.touchTarget,
        },
        body: { flex: 1, gap: spacing.xxs },
        words: { ...textStyles(colors).body, color: colors.text.primary, flexShrink: 1 },
        mode: { ...textStyles(colors).label },
        standing: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    })
);
