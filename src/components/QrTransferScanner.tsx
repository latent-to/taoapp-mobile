/**
 * Reads a wallet backup — or a multisig's shared setup (`subject`) — off the browser extension's
 * screen, where it loops as a series of QR codes (docs/qr-transfer.md). The frames go into a `QrTransferCollector`; once every part is in
 * and the bytes hash to what the frames announced, the backup text is handed over exactly once and
 * the camera goes away. Opening the backup — password, accounts — is the restore screen's job.
 *
 * The screen redraws only when something it shows changes — a new part, another backup seen, a
 * failure — never for repeats, so drawing does not compete with scanning. The camera is off while
 * App Lock covers the app, and a permission the user turned off is fixed in Settings, then picked
 * up on return.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Linking, StyleSheet, Text, View } from 'react-native';
import type { BarcodeScanningResult } from 'expo-camera';
import { LoadingSpinner } from '@/src/components/LoadingSpinner';
import { AppButton } from '@/src/components/ui/AppButton';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { isAppLockCovered } from '@/src/lib/app-lock';
import { QrTransferCollector, type QrTransferFailure } from '@/src/lib/qr-transfer';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';

type Permission = 'asking' | 'granted' | 'denied' | 'blocked' | 'unavailable';

interface Progress {
    received: number;
    total: number;
    /** Codes from another backup were seen — the extension was asked to show a new one. */
    otherBackupSeen: boolean;
}

const NO_PROGRESS: Progress = { received: 0, total: 0, otherBackupSeen: false };

/** What the series carries, in the words a failure says it with. */
type Subject = 'backup' | 'multisig-setup';

const FAILURE_TEXT: Record<Subject, Record<QrTransferFailure, string>> = {
    backup: {
        conflict: "The QR codes didn't match each other. Scan again.",
        corrupt: 'The scanned backup is damaged. Scan again.',
    },
    'multisig-setup': {
        conflict: "The QR codes didn't match each other. Scan again.",
        corrupt: 'The scanned multisig setup is damaged. Scan again.',
    },
};
const OTHER_SERIES_TEXT: Record<Subject, string> = {
    backup: 'The extension is showing a different backup now. Scan again to read it.',
    'multisig-setup': 'The QR codes changed to a different multisig setup. Scan again to read it.',
};

interface Props {
    /** The message the series carries, verified whole. Called once. */
    onComplete: (message: string) => void;
    /** The scanner's own Cancel; none where the host's header carries the way out (✕). */
    onCancel?: () => void;
    /** What is read: a backup (the default) or a multisig's shared setup. */
    subject?: Subject;
}

export function QrTransferScanner({ onComplete, onCancel, subject = 'backup' }: Props) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    // The window, live: a fold changes the height the camera takes its share of.
    const cameraHeight = { height: useWindowLayout().height * componentSizes.camera.heightShare };
    const { state: appLockState } = useAppLock();
    const covered = isAppLockCovered(appLockState);
    const [collector] = useState(() => new QrTransferCollector());
    const done = useRef(false);
    const otherBackupSeen = useRef(false);
    const [permission, setPermission] = useState<Permission>('asking');
    const [CameraViewComp, setCameraViewComp] = useState<React.ComponentType<any> | null>(null);
    const [progress, setProgress] = useState<Progress>(NO_PROGRESS);
    const [failure, setFailure] = useState<QrTransferFailure | null>(null);

    const askForCamera = useCallback(async (request: boolean) => {
        try {
            const expoCam = require('expo-camera');
            const result = request
                ? await expoCam.Camera.requestCameraPermissionsAsync()
                : await expoCam.Camera.getCameraPermissionsAsync();
            if (result.status === 'granted') {
                setCameraViewComp(() => expoCam.CameraView);
                setPermission('granted');
            } else {
                setPermission(result.canAskAgain ? 'denied' : 'blocked');
            }
        } catch {
            setPermission('unavailable');
        }
    }, []);

    useEffect(() => {
        void askForCamera(true);
    }, [askForCamera]);

    // Camera access is changed in Settings, outside the app: look again on the way back.
    useEffect(() => {
        if (permission !== 'blocked' && permission !== 'denied') return;
        const subscription = AppState.addEventListener('change', next => {
            if (next === 'active') void askForCamera(false);
        });
        return () => subscription.remove();
    }, [permission, askForCamera]);

    const refreshProgress = useCallback(() => {
        setProgress({
            received: collector.received,
            total: collector.total,
            otherBackupSeen: otherBackupSeen.current,
        });
    }, [collector]);

    const scanning = permission === 'granted' && failure === null && !covered;

    const handleBarcode = useCallback(
        (result: BarcodeScanningResult) => {
            if (done.current) return;
            const pushed = collector.push(result.data);
            switch (pushed.kind) {
                case 'added':
                    // VoiceOver hears the start, not every part: the parts come many a second.
                    if (collector.received === 1) {
                        AccessibilityInfo.announceForAccessibility(
                            `Scanning ${collector.total} parts`
                        );
                    }
                    refreshProgress();
                    return;
                case 'foreign':
                    // Once is news (the screen offers to scan again); repeats are not.
                    if (!otherBackupSeen.current) {
                        otherBackupSeen.current = true;
                        AccessibilityInfo.announceForAccessibility(OTHER_SERIES_TEXT[subject]);
                        refreshProgress();
                    }
                    return;
                case 'failed':
                    done.current = true;
                    AccessibilityInfo.announceForAccessibility(
                        FAILURE_TEXT[subject][pushed.reason]
                    );
                    refreshProgress();
                    setFailure(pushed.reason);
                    return;
                case 'complete':
                    done.current = true;
                    onComplete(pushed.message);
                    return;
                default:
                    return;
            }
        },
        [collector, onComplete, refreshProgress, subject]
    );

    const startOver = () => {
        collector.reset();
        otherBackupSeen.current = false;
        done.current = false;
        setFailure(null);
        setProgress(NO_PROGRESS);
    };

    if (permission === 'denied' || permission === 'blocked' || permission === 'unavailable') {
        return (
            <View style={s.container}>
                <Text style={s.line}>
                    {permission === 'unavailable'
                        ? 'The camera is not available on this device.'
                        : 'TAOApp needs the camera to read the QR codes.'}
                </Text>
                {permission === 'denied' && (
                    <AppButton
                        label="Allow camera"
                        variant="accent"
                        onPress={() => void askForCamera(true)}
                    />
                )}
                {permission === 'blocked' && (
                    <AppButton
                        label="Open Settings"
                        variant="accent"
                        onPress={() => void Linking.openSettings().catch(() => undefined)}
                    />
                )}
                {onCancel && <AppButton label="Cancel" variant="neutral" onPress={onCancel} />}
            </View>
        );
    }

    return (
        <View style={s.container}>
            {failure === null &&
                (scanning && CameraViewComp ? (
                    <View style={[s.camera, cameraHeight]}>
                        <CameraViewComp
                            style={s.flex}
                            facing="back"
                            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                            onBarcodeScanned={handleBarcode}
                        />
                    </View>
                ) : (
                    <View style={[s.camera, cameraHeight, s.centered]}>
                        <LoadingSpinner size={24} />
                    </View>
                ))}

            {failure !== null ? (
                <Text style={s.error} accessibilityRole="alert">
                    {FAILURE_TEXT[subject][failure]}
                </Text>
            ) : (
                <Text style={s.headline}>
                    {progress.total > 0
                        ? `Scanned ${progress.received} of ${progress.total}`
                        : 'Waiting for the first QR code'}
                </Text>
            )}
            {failure === null && progress.otherBackupSeen && (
                <Text style={s.line}>{OTHER_SERIES_TEXT[subject]}</Text>
            )}

            {(failure !== null || progress.otherBackupSeen) && (
                <AppButton label="Scan again" variant="accent" onPress={startOver} />
            )}
            {onCancel && <AppButton label="Cancel" variant="neutral" onPress={onCancel} />}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: { gap: spacing.md },
        flex: { flex: 1 },
        camera: { borderRadius: layout.radius.card, overflow: 'hidden' },
        centered: { justifyContent: 'center', alignItems: 'center' },
        headline: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
        line: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
        error: {
            ...textStyles(colors).caption,
            color: colors.status.error,
        },
    })
);
