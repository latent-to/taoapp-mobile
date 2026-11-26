/**
 * What waits on chain for every account on this phone (§7.4): its multisigs' open operations,
 * the announcements each made as a delegate, and the ones its proxies made against it — each
 * item once, under the account it runs as, a section per account that has something,
 * ordered by what waits and never by the account in view, each row saying the other
 * side, where it stands and whose move it is. A row opens the item, where it is acted on. Read
 * again on focus and while the page stays open; the last good read shows at once.
 */
import React, { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { SettingsSection } from '@/src/components/SettingsRow';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { useWallet } from '@/src/hooks/useWallet';
import { PENDING_LIST_READS, usePendingAccounts } from '@/src/hooks/usePendingAccounts';
import { usePendingRows, type PendingRow } from '@/src/hooks/usePendingRows';
import { sortAccountsByLabel } from '@/src/lib/account-list';
import { orderPendingSections, placePendingItems } from '@/src/lib/pending-center';
import { AccountInline } from '@/src/components/ui/AccountInline';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import { PendingItemView } from '@/src/components/pending/PendingItemView';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import type { StoredWallet } from '@/src/types/wallet';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function PendingScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
    const { colors } = useTheme();
    const s = styles(colors);
    const insets = useSafeAreaInsets();
    const { wallets } = useWallet();
    const { available, centers, failed, refresh, pull, pulling } = usePendingAccounts(
        wallets,
        PENDING_LIST_READS
    );
    // The kinds shown, both at first; kept while the page is open.
    const [shown, setShown] = useState({ announcement: true, operation: true });

    // Each item once, under the account it runs as (`placePendingItems`).
    const placed = placePendingItems([...centers.values()].map(center => center.view));
    // By name, as every list of accounts is.
    const { groups } = usePendingRows({
        wallets,
        groups: sortAccountsByLabel(wallets).flatMap(wallet => {
            const center = centers.get(wallet.id);
            return center ? [{ wallet, center }] : [];
        }),
        select: (_wallet, center) => placed.get(center.view.account) ?? [],
        refresh,
    });
    // Then by what waits (`orderPendingSections`) — never by the account in view, which would
    // reorder the list under the person after an "Act as". First: what it may veto
    // before it runs; then an announcement not made here.
    const sections = orderPendingSections(
        groups.map(group => ({
            ...group,
            veto: group.rows.some(row => row.veto),
            alarm: group.rows.some(row => row.alarm),
            moves: group.rows.map(row => row.move),
        }))
    );

    // The sections as the kinds turned on leave them: a section with nothing shown goes.
    const visible = sections.flatMap(section => {
        const rows = section.rows.filter(entry =>
            entry.item.kind === 'multisig-op' ? shown.operation : shown.announcement
        );
        return rows.length > 0 ? [{ ...section, rows }] : [];
    });

    const row = (wallet: StoredWallet, entry: PendingRow) => (
        <PendingItemView
            key={entry.key}
            mode="row"
            kind={entry.kind}
            title={entry.title}
            // No (!) on the list (2026-10-22): what an item can cost is said on its
            // page, where it is acted on.
            badge={entry.badge}
            mark={entry.mark}
            line={entry.line}
            subject={entry.subject}
            onPress={() =>
                navigation.navigate('PendingItem', { account: wallet.address, key: entry.key })
            }
            testID={`pending-${wallet.id}-${entry.key}`}
        />
    );

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Pending"
                testID="PendingTitle"
                onBack={() => navigation.goBack()}
                help="pending"
                // Which kinds are shown: both by default, each turned off and on by its own mark
                // — the one its rows wear (2026-10-22).
                actions={
                    <>
                        <HeaderIconButton
                            icon="pending"
                            active={shown.announcement}
                            onPress={() =>
                                setShown(current => ({
                                    ...current,
                                    announcement: !current.announcement,
                                }))
                            }
                            label="Announcements"
                            hint={
                                shown.announcement ? 'Hides announcements' : 'Shows announcements'
                            }
                            testID="pending-filter-announcements"
                        />
                        <HeaderIconButton
                            icon="multisig"
                            active={shown.operation}
                            onPress={() =>
                                setShown(current => ({ ...current, operation: !current.operation }))
                            }
                            label="Operations"
                            hint={shown.operation ? 'Hides operations' : 'Shows operations'}
                            testID="pending-filter-operations"
                        />
                    </>
                }
            />
            {!available ? (
                <NetworkUnavailable feature="routedSigning" />
            ) : wallets.length > 0 && centers.size === 0 ? (
                <LoadingState
                    status={failed ? 'failed' : 'loading'}
                    loadingLabel="Reading what waits"
                    failedLabel="Could not read what waits"
                    onRetry={refresh}
                />
            ) : (
                <ScrollView
                    // Sections part by their own gap (`SettingsSection`): none added here.
                    contentContainerStyle={[
                        s.content,
                        { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
                    ]}
                    showsVerticalScrollIndicator={false}
                    // Pulled, the announcements and operations are read now — or the read under
                    // way is waited on, never cut short; the spinner stays until it answers.
                    refreshControl={
                        <RefreshControl
                            refreshing={pulling}
                            onRefresh={pull}
                            tintColor={colors.accent.primary}
                            colors={[colors.accent.primary]}
                        />
                    }
                >
                    {sections.length === 0 ? (
                        <PageMessage text="Nothing waits for your accounts." />
                    ) : (
                        visible.length === 0 && (
                            <PageMessage text="Turn a kind back on to see what waits." />
                        )
                    )}
                    {visible.map(section => (
                        <SettingsSection
                            key={section.wallet.id}
                            // The account as every account is drawn in a line: its identicon and
                            // its name as it is written, not set in capitals.
                            header={
                                <View style={s.sectionHeader}>
                                    <AccountInline
                                        address={section.wallet.address}
                                        label={section.wallet.label}
                                        heading
                                    />
                                    {section.access && (
                                        <Text style={s.viewOnly}>
                                            {section.access === 'view-only'
                                                ? 'View only'
                                                : section.access === 'checking'
                                                  ? 'Checking access…'
                                                  : 'Access not checked'}
                                        </Text>
                                    )}
                                </View>
                            }
                            testID={`pending-section-${section.wallet.id}`}
                        >
                            {section.rows.map(entry => row(section.wallet, entry))}
                        </SettingsSection>
                    ))}
                </ScrollView>
            )}
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // Air between the header and the first account (2026-10-22).
        content: { flexGrow: 1, paddingTop: spacing.md },
        sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        viewOnly: { ...textStyles(colors).caption, color: colors.text.tertiary },
    })
);
