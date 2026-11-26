/**
 * Copying a value a view only shows — an address, a hash, call data: the whole value to
 * the clipboard, a success haptic, the toast, and on iOS the same words spoken to VoiceOver (the
 * toast's live region speaks only on Android). The row that copies draws `CopyGlyph`.
 */
import { useCallback } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useToast } from '@/src/contexts/ToastContext';

export function useCopyValue(): (value: string, said?: string) => Promise<void> {
    const { showToast } = useToast();
    return useCallback(
        async (value: string, said = 'Address copied') => {
            await Clipboard.setStringAsync(value);
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
                () => undefined
            );
            showToast(said, { type: 'success' });
            if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(said);
        },
        [showToast]
    );
}
