/**
 * The pure proxies an account is creating, on its page right after "Pure proxies"
 * (2026-10-29) — where the Proxies page listed them: each its name and where its creation stands;
 * a tap opens what can be done about it, or reads them again while one is still being signed.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { SettingsRow } from '@/src/components/SettingsRow';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import type { PureIntentRow } from '@/src/lib/account-details';
import { spacing, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function AccountPureIntents({
    intents,
    onOpen,
    onRefresh,
}: {
    intents: readonly PureIntentRow[];
    onOpen: (intent: PureIntentRow) => void;
    onRefresh: () => void;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={s.block} testID="account-details-pure-intents">
            <GroupTitle title="Being created" help="pure-creation-point" />
            {intents.map(intent => (
                <SettingsRow
                    key={intent.id}
                    icon="pure-proxy-waiting"
                    title={intent.label}
                    description={intent.note}
                    trailing={intent.opens ? 'chevron' : 'none'}
                    onPress={intent.opens ? () => onOpen(intent) : onRefresh}
                    accessibilityLabel={`${intent.label}, ${intent.note}`}
                    testID={`pure-intent-${intent.id}`}
                />
            ))}
        </View>
    );
}

const styles = memoStyles((_colors: ColorPalette) =>
    StyleSheet.create({ block: { gap: spacing.xs } })
);
