/**
 * The PIN gate at the head of wallet setup: the first screen of the create,
 * import and backup-restore flows while App Lock is off. No in-app key may
 * exist on this device without the PIN — the industry's rule, and the
 * browser extension's. Completing the ceremony replaces this screen with the
 * flow the person actually came for; backing out leaves setup entirely, with
 * nothing created and nothing to re-offer.
 */
import { StyleSheet, View } from 'react-native';
import type { ModeLayout } from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { PinCeremony } from '@/src/components/PinCeremony';
import { useAppLock } from '@/src/contexts/AppLockContext';
import type { WalletSetupParamList } from '@/src/navigation/WalletSetupNavigator';

export function WalletSetupPinScreen() {
    const s = styles(useModeLayout());
    const navigation = useNavigation<StackNavigationProp<WalletSetupParamList, 'PinSetup'>>();
    const route = useRoute<RouteProp<WalletSetupParamList, 'PinSetup'>>();
    const { next } = route.params;
    const { state } = useAppLock();
    const [busy, setBusy] = useState(false);
    const dissolved = useRef(false);

    const handleDone = useCallback(() => {
        // Once: the ceremony's own commit and the already-enabled effect both
        // land here, and the gate must dissolve exactly one time. Back from
        // the real flow then leaves setup, never a satisfied PIN screen.
        if (dissolved.current) return;
        dissolved.current = true;
        navigation.replace(next);
    }, [navigation, next]);

    // A gate decided against a still-hydrating lock may turn out satisfied —
    // the PIN already stands. Dissolve rather than ask for a second one (the
    // ceremony's own commit also lands here, harmlessly, via the same path).
    useEffect(() => {
        if (state.status === 'enabled' && !busy) handleDone();
    }, [busy, handleDone, state.status]);

    return (
        <View style={s.container}>
            <ScreenHeader
                title="Set up App Lock"
                onBack={busy ? undefined : () => navigation.getParent()?.goBack()}
            />
            <PinCeremony mode="create" onDone={handleDone} onBusyChange={setBusy} />
        </View>
    );
}

const styles = memoStyles((layout: ModeLayout) =>
    StyleSheet.create({ container: { flex: 1, padding: layout.screenPadding } })
);
