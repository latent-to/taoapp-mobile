/**
 * The "Change PIN" row: a door to WalletPinScreen's change flow, drawn only
 * while App Lock is on. A `custom` item because only live switch/choice states
 * can hide a row — and this one must leave the page, divider and all, the
 * moment the lock turns off.
 */
import React from 'react';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { Divider } from '@/src/components/ui/Divider';
import { SettingsRow } from '@/src/components/SettingsRow';
import { useAppLock } from '@/src/contexts/AppLockContext';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';

export function SettingsChangePin({ divided }: { divided?: boolean }) {
    const { state } = useAppLock();
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    if (state.status !== 'enabled') return null;
    return (
        <>
            {divided && <Divider />}
            <SettingsRow
                testID="change-pin-row"
                title="Change PIN"
                trailing="chevron"
                onPress={() => navigation.navigate('WalletPin', { mode: 'change' })}
                accessibilityLabel="Change PIN"
                accessibilityHint="Opens the PIN change screen"
            />
        </>
    );
}
