/**
 * Whether the phone tells its owner how a transaction ended.
 *
 * Separate from alerts, which are a backend feature about prices on networks whose backend
 * we run. This is about something the device itself did, so it stays available everywhere,
 * including Testnet.
 *
 * The switch and the system permission are two different answers. Turning it on without
 * the permission asks for it; once the system will no longer ask, the row says where the
 * answer now lives and opens it.
 */
import { Divider } from '@/src/components/ui/Divider';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { SettingsRow, settingsSectionStyles } from '@/src/components/SettingsRow';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useNotificationPermission } from '@/src/hooks/useNotificationPermission';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useToast } from '@/src/contexts/ToastContext';
import { usePushNotification } from '@/src/contexts/PushNotificationContext';
import {
    askNotificationPermission,
    openNotificationSettings,
} from '@/src/lib/notification-permission';
import {
    readTransactionNotifications,
    sendTestNotification,
    TEST_NOTIFICATION_DELAY_SECONDS,
    writeTransactionNotifications,
    type TestNotificationResult,
} from '@/src/lib/transaction-notifications';
import { spacing, textStyles, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function SettingsNotificationsSection() {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const { profile } = useNetwork();
    const { showToast } = useToast();
    const s = styles(colors, layout);

    const [enabled, setEnabled] = useState(false);
    // Kept current by the one reader of the system permission, including after a trip to
    // system settings: on return the switch shows what was just allowed.
    const permission = useNotificationPermission();
    const granted = permission?.status === 'granted';
    // The system no longer asks: the switch cannot either, so the row says where the answer
    // now lives; without this it reads as a switch that does nothing.
    const blocked = permission !== null && !granted && !permission.canAskAgain;
    const [busy, setBusy] = useState(false);
    // The permission question itself takes the app away and back; the stored preference
    // read on arrival must not talk over the change the question belongs to.
    const changingRef = useRef(false);
    const [test, setTest] = useState<TestNotificationResult | null>(null);

    useEffect(() => {
        let cancelled = false;
        void readTransactionNotifications().then(preference => {
            if (cancelled || changingRef.current) return;
            setEnabled(preference.enabled);
        });
        return () => {
            cancelled = true;
        };
    }, []);

    // What the row shows: the preference only counts once the system allows it.
    const on = enabled && granted;

    const handleChange = useCallback(async () => {
        if (busy) return;
        changingRef.current = true;
        setBusy(true);
        try {
            // Branch on what is shown, not on the stored flag. The preference defaults to
            // on, so after a refused prompt the switch reads "off" while `enabled` is still
            // true — branching on the flag would write "off" instead of asking for the permission.
            if (on) {
                setEnabled(false);
                try {
                    await writeTransactionNotifications({ enabled: false });
                } catch {
                    // Not saved: the switch goes back to what the next start would show.
                    setEnabled(true);
                    showToast('Setting not saved', { type: 'error' });
                }
                return;
            }
            const allowed = granted || (await askNotificationPermission()).status === 'granted';
            // Storing "on" against a refused permission would show a switch that does
            // nothing, so the switch follows what the system actually allows.
            setEnabled(allowed);
            try {
                await writeTransactionNotifications({ enabled: allowed });
            } catch {
                setEnabled(false);
                showToast('Setting not saved', { type: 'error' });
            }
        } finally {
            changingRef.current = false;
            setBusy(false);
        }
    }, [busy, on, granted, showToast]);

    const handleTest = useCallback(async () => {
        setTest(null);
        const result = await sendTestNotification();
        setTest(result);
        // Loud on purpose. This row exists to find out why nothing arrived, and a grey line
        // under a button is exactly the thing someone misses while locking their phone.
        Alert.alert(
            result.status === 'scheduled' ? 'Lock your phone now' : 'Nothing was scheduled',
            describeTestResult(result)
        );
    }, []);

    return (
        <>
            <SettingsRow
                testID="transaction-notifications-toggle"
                title="Transaction results"
                help="transaction-results"
                trailing="switch"
                value={on}
                busy={busy}
                onPress={() => void handleChange()}
                accessibilityLabel="Transaction results"
            />

            {blocked && (
                <TouchableOpacity
                    style={s.note}
                    onPress={openNotificationSettings}
                    accessibilityRole="button"
                    testID="transaction-notifications-open-settings"
                >
                    <Text style={s.noteText}>
                        Notifications are turned off for TAOApp in system settings. Tap to open
                        them.
                    </Text>
                </TouchableOpacity>
            )}

            {/* A developer setting for the dev networks only — never Finney. Whether the
                phone really shows this, and whether the watch gets it, is the one thing no
                unit test can answer. */}
            {profile.id !== 'finney' && (
                <>
                    <Divider />
                    <SettingsRow
                        testID="transaction-notifications-test"
                        title="Send a test notification"
                        description={`Arrives in ${TEST_NOTIFICATION_DELAY_SECONDS} seconds`}
                        onPress={() => void handleTest()}
                        accessibilityLabel="Send a test notification"
                    />

                    {test !== null && (
                        <View style={s.note}>
                            <Text
                                testID="transaction-notifications-test-result"
                                style={test.status === 'scheduled' ? s.noteHint : s.noteText}
                            >
                                {describeTestResult(test)}
                            </Text>
                        </View>
                    )}
                </>
            )}
        </>
    );
}

/** A development-only control declared in the Settings tree. */
export function SettingsPushTestToken() {
    const { expoPushToken, permissionStatus } = usePushNotification();
    const { showToast } = useToast();
    const copy = async () => {
        if (!expoPushToken) return;
        try {
            await Clipboard.setStringAsync(expoPushToken);
            showToast('Push token copied');
        } catch {
            showToast('Could not copy push token', { type: 'error' });
        }
    };
    return (
        <SettingsRow
            testID="push-test-token"
            title="Copy push test token"
            description={
                expoPushToken
                    ? 'Ready for local push testing'
                    : permissionStatus === 'granted'
                      ? 'Waiting for a push token'
                      : 'Allow notifications first'
            }
            trailing="copy"
            disabled={!expoPushToken}
            onPress={() => void copy()}
            accessibilityLabel="Copy push test token"
        />
    );
}

function describeTestResult(result: TestNotificationResult): string {
    switch (result.status) {
        case 'scheduled':
            // The instruction is the point: unlocked, it stays on the phone and the wrist
            // never sees it, which reads as a broken feature rather than a locked screen.
            // The queue depth is the other half — if nothing appears with one queued, the
            // app did its job and something in system settings swallowed it.
            return `iOS accepted it (${result.pending} queued) and it arrives in ${result.seconds} seconds. Lock the phone now — a paired watch only gets it while the phone is locked. If nothing appears, check Notification Center and any Focus mode.`;
        case 'no_permission':
            return `iOS is not allowing notifications for TAOApp — permission is "${result.iosStatus}". Turn the switch above on, or grant them in system settings.`;
        case 'disabled':
            return 'Turn transaction results on above first.';
        case 'failed':
            return `Could not schedule it: ${result.message}`;
    }
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        ...settingsSectionStyles(colors, layout),
        note: { paddingBottom: spacing.sm },
        noteText: { ...textStyles(colors).label, color: colors.status.warning },
        noteHint: { ...textStyles(colors).label, color: colors.text.tertiary },
    })
);
