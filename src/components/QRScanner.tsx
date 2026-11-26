import React, { useState, useCallback, useRef, useEffect } from 'react';
import { View, TouchableOpacity } from 'react-native';
import type { BarcodeScanningResult } from 'expo-camera';
import { LoadingSpinner } from './LoadingSpinner';
import { ScreenWrapper } from './ScreenWrapper';
import { useToast } from '@/src/contexts/ToastContext';
import { spacing, alpha, borderRadius, componentSizes, ColorPalette } from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { isValidSubstrateAddress } from '@/src/lib/subtensor-ws-client';
import { Icon } from '@/src/components/icons';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';

interface QRScannerProps {
    onScanned: (data: string) => void;
    onCancel: () => void;
    colors: ColorPalette;
    /**
     * What the code must be, as the value to hand on, or null when it is not one. Defaults
     * to an SS58 address.
     */
    accept?: (data: string) => string | null;
    /** What is said when the code is something else. */
    rejectMessage?: string;
}

const acceptAddress = (data: string) => (isValidSubstrateAddress(data) ? data : null);

export function QRScanner({
    onScanned,
    onCancel,
    colors,
    accept = acceptAddress,
    rejectMessage = 'QR code is not a valid wallet address',
}: QRScannerProps) {
    const layout = useModeLayout();
    const cameraHeight = useWindowLayout().height * componentSizes.camera.heightShare;
    const [ready, setReady] = useState(false);
    const [CameraViewComp, setCameraViewComp] = useState<React.ComponentType<any> | null>(null);
    const hasScanned = useRef(false);
    const { showToast } = useToast();

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const expoCam = require('expo-camera');
                const { status } = await expoCam.Camera.requestCameraPermissionsAsync();
                if (cancelled) return;
                if (status !== 'granted') {
                    showToast('Camera permission is required to scan QR codes', { type: 'error' });
                    onCancel();
                    return;
                }
                setCameraViewComp(() => expoCam.CameraView);
                setReady(true);
            } catch {
                if (!cancelled) {
                    showToast('Camera is not available on this device', { type: 'error' });
                    onCancel();
                }
            }
        })();
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleBarcode = useCallback(
        (result: BarcodeScanningResult) => {
            if (hasScanned.current) return;
            hasScanned.current = true;
            const accepted = accept(result.data.trim());
            if (accepted) {
                onScanned(accepted);
            } else {
                showToast(rejectMessage, { type: 'error' });
                onCancel();
            }
        },
        [onScanned, onCancel, showToast, accept, rejectMessage]
    );

    if (!ready || !CameraViewComp) {
        return (
            <View style={{ height: cameraHeight, justifyContent: 'center', alignItems: 'center' }}>
                <LoadingSpinner size={24} />
            </View>
        );
    }

    return (
        <View
            style={{ height: cameraHeight, borderRadius: layout.radius.card, overflow: 'hidden' }}
        >
            <CameraViewComp
                style={{ flex: 1 }}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={handleBarcode}
            />
            <TouchableOpacity
                onPress={onCancel}
                accessibilityRole="button"
                accessibilityLabel="Cancel scanning"
                style={{
                    position: 'absolute',
                    top: spacing.md,
                    right: spacing.md,
                    backgroundColor: `${colors.background.primary}${alpha.overlay}`,
                    borderRadius: borderRadius.full,
                    width: componentSizes.touchTarget,
                    height: componentSizes.touchTarget,
                    justifyContent: 'center',
                    alignItems: 'center',
                }}
            >
                <Icon name="close" role="control" color={colors.text.primary} />
            </TouchableOpacity>
        </View>
    );
}

/** The full page a screen becomes while it scans: the host keeps only its scanning flag. */
export function QRScanPage({
    colors,
    onScanned,
    onClose,
}: {
    colors: ColorPalette;
    onScanned: (data: string) => void;
    onClose: () => void;
}) {
    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <QRScanner
                colors={colors}
                onScanned={data => {
                    onScanned(data);
                    onClose();
                }}
                onCancel={onClose}
            />
        </ScreenWrapper>
    );
}
