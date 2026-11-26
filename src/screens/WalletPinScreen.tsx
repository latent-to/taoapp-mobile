/**
 * Choosing or changing the wallet PIN from Settings. The ceremony itself —
 * steps, commit, Face ID offer — lives in PinCeremony, shared with the wallet
 * setup gate.
 */
import React, { useCallback, useState } from 'react';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { PinCeremony } from '@/src/components/PinCeremony';
import { useToast } from '@/src/contexts/ToastContext';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';

export function WalletPinScreen() {
    const navigation = useNavigation();
    const route = useRoute<RouteProp<RootStackParamList, 'WalletPin'>>();
    const mode = route.params?.mode ?? 'create';
    const { showToast } = useToast();
    const [busy, setBusy] = useState(false);

    const handleDone = useCallback(
        (result: 'created' | 'changed') => {
            if (result === 'changed') showToast('PIN changed');
            navigation.goBack();
        },
        [navigation, showToast]
    );

    return (
        <ScreenWrapper>
            <ScreenHeader
                title={mode === 'create' ? 'Set up App Lock' : 'Change PIN'}
                onBack={busy ? undefined : () => navigation.goBack()}
            />
            <PinCeremony mode={mode} onDone={handleDone} onBusyChange={setBusy} />
        </ScreenWrapper>
    );
}
