/**
 * The Metrics tab where there is no backend (Testnet, a custom RPC). The market figures —
 * price, charts, Fear & Greed, macro analytics, discussions — are TAO.app's and are not
 * read here. What the chain answers on its own stays: Root's validators and the halvings.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { PinnedHeaderBand } from '@/src/components/ui/PinnedHeaderBand';
import { MetricRow } from '@/src/components/MetricRow';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { servesBackend } from '@/src/backendless/availability';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { spacing, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/**
 * The Metrics tab on any network: the full market screen where the backend serves it,
 * this one elsewhere. The market screen is handed in, so this module never depends on it.
 */
export function MetricsTab({ Market }: { Market: React.ComponentType }) {
    return servesBackend(useNetwork().capabilities) ? <Market /> : <BackendlessMetricsScreen />;
}

export function BackendlessMetricsScreen() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const s = styles(useTheme().colors);
    return (
        <ScreenWrapper paddingTop={0}>
            <PinnedHeaderBand>
                <ScreenHeader title="Metrics" testID="MarketTitle" help="backendless-metrics" />
            </PinnedHeaderBand>
            <View style={s.group}>
                <View testID="MarketValidators">
                    <MetricRow
                        title="Validators"
                        subtitle="Root validators and their stake"
                        onPress={() => navigation.navigate('Validators')}
                        testID="ValidatorsLink"
                    />
                </View>
                <View testID="MarketHalvings">
                    <MetricRow
                        title="Halvings"
                        subtitle="TAO issuance and the next halving"
                        onPress={() => navigation.navigate('Halvings')}
                        isLast
                        testID="HalvingsLink"
                    />
                </View>
            </View>
        </ScreenWrapper>
    );
}

const styles = memoStyles((_colors: ColorPalette) =>
    StyleSheet.create({
        group: {
            marginBottom: spacing.md,
        },
    })
);
