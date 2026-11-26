/**
 * My Validators: the hotkeys the selected account owns, and each one's standing on
 * every subnet it is registered on — read straight from the chain, shown from the
 * last good copy while a refresh runs behind it.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { StaleNotice } from '@/src/components/ui/StaleNotice';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { AddressCard } from '@/src/components/ui/AddressCard';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { Divider } from '@/src/components/ui/Divider';
import { AccountHeaderRow } from '@/src/components/AccountHeaderRow';
import { useActionModals } from '@/src/contexts/action-modals';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useValuationInputs } from '@/src/hooks/useValuationInputs';
import { useWallet } from '@/src/hooks/useWallet';
import { groupThousands } from '@/src/lib/group-thousands';
import {
    blocksSince,
    formatAlphaNearest,
    formatVTrust,
    type MyValidatorHotkey,
    type MyValidatorRegistration,
    type MyValidatorsSnapshot,
} from '@/src/lib/my-validators';
import { formatRaoFixedDown } from '@/src/lib/swap/amount';
import { myValidatorsFeed } from '@/src/lib/validator-feeds';
import { useValidatorIdentities } from '@/src/backendless/useValidatorIdentities';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function MyValidatorsScreen() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const insets = useSafeAreaInsets();
    const { activeWallet } = useWallet();
    // One account for the row and the page: the active one, as the row draws it. A switch sets
    // it before a key's adapter has connected, and the page must not show the previous
    // account's hotkeys under the new one's name meanwhile.
    const address = activeWallet?.address ?? null;
    const { openAccountSheet } = useActionModals();
    const { getMyValidators, getBlockInfo } = useSubtensor();
    // "Blocks ago" is measured against a block read NOW: a day-old cached snapshot
    // must not make a stale row look fresh while the silent refresh is still out.
    const [liveBlockNumber, setLiveBlockNumber] = useState<number | null>(null);
    useFocusEffect(
        useCallback(() => {
            let active = true;
            getBlockInfo()
                .then(({ blockNumber }) => {
                    if (active) setLiveBlockNumber(blockNumber);
                })
                .catch(() => undefined);
            return () => {
                active = false;
            };
        }, [getBlockInfo])
    );

    const fetch = useCallback(
        (owner: string): Promise<MyValidatorsSnapshot> => getMyValidators(owner),
        [getMyValidators]
    );
    const feed = useCachedFeed(myValidatorsFeed, address ?? null, fetch);
    const snapshot = feed.data;
    // The names validators set on chain — from the backend's directory, or read from the
    // chain where there is no backend.
    const names = useValidatorIdentities(
        snapshot ? snapshot.hotkeys.map(entry => entry.hotkey) : null
    ).byHotkey;
    const nameFor = useMemo(() => {
        const out = new Map<string, string>();
        for (const [hotkey, entry] of names) out.set(hotkey, entry.name);
        return out;
    }, [names]);

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="My validators"
                testID="MyValidatorsTitle"
                onBack={() => navigation.goBack()}
                help="my-validators"
            />
            {/* Whose hotkeys these are, and the door to another account — as on Coldkey
                identity. */}
            {activeWallet ? (
                <>
                    <Divider />
                    <View style={s.accountRow}>
                        <AccountHeaderRow onPress={() => openAccountSheet({ view: 'switcher' })} />
                    </View>
                    <Divider />
                </>
            ) : null}
            <View style={s.body}>
                {address === null ? (
                    <PageMessage text="Add or watch an account to see its hotkeys." />
                ) : snapshot === null ? (
                    <LoadingState
                        status={feed.failed ? 'failed' : 'loading'}
                        loadingLabel="Reading your hotkeys"
                        failedLabel="Could not read your hotkeys"
                        onRetry={() => void feed.refresh()}
                    />
                ) : (
                    <ScrollView
                        contentContainerStyle={[
                            s.content,
                            activeWallet && s.contentUnderRow,
                            // A stack screen owns its bottom edge: the last card clears the
                            // home indicator instead of sliding under it.
                            {
                                flexGrow: snapshot.hotkeys.length === 0 ? 1 : 0,
                                paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg,
                            },
                        ]}
                        showsVerticalScrollIndicator={false}
                    >
                        {feed.failed ? (
                            <StaleNotice what="list" onRetry={() => void feed.refresh()} />
                        ) : null}
                        {snapshot.hotkeys.length === 0 ? (
                            <PageMessage
                                testID="MyValidatorsEmpty"
                                text="This account owns no hotkeys on chain."
                                aside="Validators you stake to are in Wallet — this page lists hotkeys you operate."
                            />
                        ) : (
                            snapshot.hotkeys.map(entry => (
                                <HotkeyCard
                                    key={entry.hotkey}
                                    entry={entry}
                                    name={nameFor.get(entry.hotkey)}
                                    // Strictly the head read NOW: until it lands the rows say
                                    // "updated —" rather than ageing against a cached block.
                                    blockNumber={liveBlockNumber}
                                />
                            ))
                        )}
                    </ScrollView>
                )}
            </View>
        </ScreenWrapper>
    );
}

function HotkeyCard({
    entry,
    name,
    blockNumber,
}: {
    entry: MyValidatorHotkey;
    /** The validator's chain-set name from the cached directory, when it has one. */
    name: string | undefined;
    blockNumber: number | null;
}) {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { presentationSubnets } = useValuationInputs();
    const subnetNames = useMemo(
        () => new Map(presentationSubnets.map(subnet => [subnet.netuid, subnet.subnetName])),
        [presentationSubnets]
    );

    return (
        // The hotkey is the subject, so it is the app's address card — one line, copy
        // inside — and its registrations sit in their own card beneath it, not nested.
        <View style={s.hotkeyBlock} testID={`my-validator-${entry.hotkey}`}>
            <AddressCard
                address={entry.hotkey}
                label={name ?? 'HOTKEY'}
                // The detail screen reads the chain where there is no backend, so the door
                // is there on every network.
                onOpen={() => navigation.navigate('ValidatorDetail', { hotkey: entry.hotkey })}
                openLabel="Validator details"
            />
            <View style={s.card}>
                {entry.registrations.length === 0 ? (
                    <Text style={s.cardEmpty}>Not registered on any subnet.</Text>
                ) : (
                    entry.registrations.map((row, index) => (
                        <React.Fragment key={row.netuid}>
                            {index > 0 && <Divider />}
                            <RegistrationRow
                                row={row}
                                name={subnetNames.get(row.netuid)}
                                blockNumber={blockNumber}
                            />
                        </React.Fragment>
                    ))
                )}
            </View>
        </View>
    );
}

function RegistrationRow({
    row,
    name,
    blockNumber,
}: {
    row: MyValidatorRegistration;
    name: string | undefined;
    blockNumber: number | null;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const stale = blocksSince(blockNumber, row.lastUpdateBlock);
    // The web page's thresholds: quiet past 500 blocks, loud past 1000.
    const staleColor =
        stale === null
            ? colors.text.tertiary
            : stale > 1000
              ? colors.status.error
              : stale > 500
                ? colors.status.warning
                : colors.text.tertiary;

    return (
        <View style={s.row}>
            <View style={s.rowLine}>
                <Text style={s.rowTitle} numberOfLines={1}>
                    {row.netuid} · {name ?? `Subnet ${row.netuid}`}
                </Text>
                <Text style={s.rowValue}>
                    {groupThousands(formatRaoFixedDown(BigInt(row.stakeAlphaRao), 2))} α
                </Text>
            </View>
            <View style={s.rowLine}>
                <Text style={s.rowCaption}>
                    UID {row.uid} · vTrust {formatVTrust(row.vTrustU16)}
                </Text>
                <Text style={s.rowCaption}>
                    {groupThousands(formatAlphaNearest(row.emissionRaoPerEpoch, 4))} α/epoch
                </Text>
            </View>
            <View style={s.rowLine}>
                <Text
                    style={[s.rowCaption, row.validatorPermit && { color: colors.status.success }]}
                >
                    {row.validatorPermit ? 'Validator permit' : 'No permit'}
                </Text>
                <Text style={[s.rowCaption, { color: staleColor }]}>
                    {stale === null
                        ? 'updated —'
                        : `updated ${groupThousands(String(stale))} blocks ago`}
                </Text>
            </View>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        body: { flex: 1 },
        // The bottom inset rides on the container inline, measured from the device.
        content: {
            gap: layout.sectionGap,
        },
        accountRow: {
            paddingTop: spacing.sm,
        },
        // Under the account's row the list steps off its line, as Coldkey identity's does.
        contentUnderRow: { paddingTop: spacing.sm },
        // A hotkey's address card and its registrations read as one group.
        hotkeyBlock: {
            gap: spacing.sm,
        },
        card: {
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.card,
            padding: spacing.base,
        },
        cardEmpty: textStyles(colors).caption,
        row: {
            paddingVertical: spacing.sm,
            gap: spacing.xs,
        },
        rowLine: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.md,
        },
        rowTitle: {
            ...textStyles(colors).rowTitle,
            flexShrink: 1,
        },
        rowValue: {
            ...textStyles(colors).rowTitle,
            fontFamily: typography.fontFamily.amount,
        },
        rowCaption: textStyles(colors).caption,
    })
);
