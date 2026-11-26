/**
 * Subnet Admin: read the active account's subnet ownership live. A single subnet
 * opens directly; several offer a choice. The chain remains the judge of writes.
 */
import React, { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { StaleNotice } from '@/src/components/ui/StaleNotice';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { Divider } from '@/src/components/ui/Divider';
import { AccountHeaderRow } from '@/src/components/AccountHeaderRow';
import { useActionModals } from '@/src/contexts/action-modals';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { SettingsRow, SettingsSection } from '@/src/components/SettingsRow';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useValuationInputs } from '@/src/hooks/useValuationInputs';
import { useWallet } from '@/src/hooks/useWallet';
import type { StackNavigationProp } from '@react-navigation/stack';
import { useNetwork } from '@/src/contexts/NetworkContext';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

interface AdminOverview {
    readonly ownedSubnets: readonly number[];
}

export function SubnetAdminScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
    const { colors } = useTheme();
    const s = styles(colors);
    const insets = useSafeAreaInsets();
    const { activeWallet } = useWallet();
    // One account for the row and the page: the active one, as the row draws it. A switch sets
    // it before a key's adapter has connected, and the page must not show the previous
    // account's subnets under the new one's name meanwhile.
    const address = activeWallet?.address ?? null;
    const { openAccountSheet } = useActionModals();
    const { getOwnedSubnets } = useSubtensor();
    const { generation } = useNetwork();
    const { presentationSubnets } = useValuationInputs();
    // Kept with the address it was read for: another account's subnets are never
    // shown while this one's read is still out.
    const [read, setRead] = useState<{
        address: string;
        generation: number;
        data: AdminOverview;
    } | null>(null);
    const [failed, setFailed] = useState(false);
    const [reloadToken, setReloadToken] = useState(0);
    const overview =
        read !== null && read.address === address && read.generation === generation
            ? read.data
            : null;

    useFocusEffect(
        useCallback(() => {
            if (address === null) return;
            let active = true;
            setFailed(false);
            getOwnedSubnets(address)
                .then(ownedSubnets => {
                    if (!active) return;
                    setRead({ address, generation, data: { ownedSubnets } });
                    if (ownedSubnets.length === 1) {
                        // Replace keeps Back from reopening this automatic redirect.
                        navigation.replace('IdentityEdit', {
                            target: 'subnet',
                            netuid: ownedSubnets[0],
                        });
                    }
                })
                .catch(() => {
                    if (active) setFailed(true);
                });
            return () => {
                active = false;
            };
        }, [address, generation, getOwnedSubnets, navigation, reloadToken])
    );

    const subnetName = (netuid: number) =>
        presentationSubnets.find(subnet => subnet.netuid === netuid)?.subnetName ??
        `Subnet ${netuid}`;

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Subnet identity"
                testID="SubnetAdminTitle"
                onBack={() => navigation.goBack()}
                help="subnet-admin"
            />
            {/* Whose subnets these are, and the door to another account — as on Coldkey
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
            {address === null ? (
                <Text style={s.noAccount}>Add or watch an account to manage its subnets.</Text>
            ) : overview === null ? (
                <LoadingState
                    status={failed ? 'failed' : 'loading'}
                    loadingLabel="Reading ownership"
                    failedLabel="Could not read ownership"
                    onRetry={() => setReloadToken(token => token + 1)}
                />
            ) : (
                <ScrollView
                    contentContainerStyle={[
                        activeWallet && s.contentUnderRow,
                        // A stack screen owns its bottom edge: the last row clears the
                        // home indicator instead of sliding under it.
                        { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
                    ]}
                    showsVerticalScrollIndicator={false}
                >
                    {failed ? (
                        <StaleNotice
                            what="view"
                            onRetry={() => setReloadToken(token => token + 1)}
                            style={s.stale}
                        />
                    ) : null}
                    <SettingsSection title="Your subnets">
                        {overview.ownedSubnets.length === 0 ? (
                            <Text style={s.empty}>This account owns no subnets.</Text>
                        ) : (
                            overview.ownedSubnets.map(netuid => (
                                <SettingsRow
                                    key={netuid}
                                    icon="subnet-identity"
                                    title={`${netuid} · ${subnetName(netuid)}`}
                                    trailing="chevron"
                                    testID={`subnet-identity-door-${netuid}`}
                                    onPress={() =>
                                        navigation.navigate('IdentityEdit', {
                                            target: 'subnet',
                                            netuid,
                                        })
                                    }
                                    accessibilityLabel={`Edit identity of subnet ${netuid}`}
                                />
                            ))
                        )}
                    </SettingsSection>
                </ScrollView>
            )}
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // The stale line's breath before the next block: this page stacks without a gap.
        stale: { marginBottom: spacing.md },
        accountRow: {
            paddingTop: spacing.sm,
        },
        // Under the account's row the list steps off its line, as Coldkey identity's does.
        contentUnderRow: { paddingTop: spacing.sm },
        noAccount: textStyles(colors).caption,
        // Inside its section, clear of the section's caption.
        empty: {
            ...textStyles(colors).caption,
            paddingTop: spacing.sm,
        },
    })
);
