/**
 * Find accounts to act for: every proxy list on this network searched, on a tap, for the
 * accounts this phone's keys and multisigs can act for (`ProxySearch`). It brings accounts that
 * are not on the phone yet; routes between the phone's own accounts are offered at signing on
 * their own. A picked one opens Import Proxy on it and its delegate, proven again before it is
 * added.
 */
import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { ProxySearch } from '@/src/components/proxy/ProxySearch';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { isSameAccount } from '@/src/lib/address-format';
import { signsInWallet } from '@/src/lib/multisig-signatories';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { spacing, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function FindAccountsToActForScreen() {
    const navigation =
        useNavigation<StackNavigationProp<RootStackParamList, 'FindAccountsToActFor'>>();
    const route = useRoute<RouteProp<RootStackParamList, 'FindAccountsToActFor'>>();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const insets = useSafeAreaInsets();
    const { capabilities } = useNetwork();
    const { wallets } = useWallet();
    const signerHere = (address: string) =>
        wallets.some(row => isSameAccount(row.address, address) && signsInWallet(row));
    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Find accounts to act for"
                testID="FindAccountsToActForTitle"
                onBack={() => navigation.goBack()}
                help="find-accounts-to-act-for"
            />
            {!offers(capabilities, 'routedSigning') ? (
                <NetworkUnavailable feature="routedSigning" />
            ) : (
                <ScrollView
                    contentContainerStyle={[
                        s.content,
                        { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
                    ]}
                    showsVerticalScrollIndicator={false}
                >
                    <ProxySearch
                        onPick={(address, delegate) =>
                            navigation.navigate('ActAsAccount', {
                                address,
                                // Only one of this phone's signers is a delegate there; one
                                // further down the route is left for the person to pick.
                                ...(signerHere(delegate) ? { delegate } : {}),
                                ...(route.params?.from ? { from: route.params.from } : {}),
                            })
                        }
                    />
                </ScrollView>
            )}
        </ScreenWrapper>
    );
}

const styles = memoStyles((_colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        content: { gap: layout.sectionGap },
    })
);
