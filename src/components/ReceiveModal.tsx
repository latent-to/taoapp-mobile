import React, { useCallback, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Share } from 'react-native';
import { cacheDirectory, writeAsStringAsync } from 'expo-file-system/legacy';
import Animated, {
    useSharedValue,
    useAnimatedStyle,
    withRepeat,
    withTiming,
    Easing,
} from 'react-native-reanimated';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';
import { BottomModal } from './BottomModal';
import { useToast } from '@/src/contexts/ToastContext';
import {
    useTheme,
    spacing,
    typography,
    alpha,
    componentSizes,
    ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface ReceiveModalProps {
    visible: boolean;
    onClose: () => void;
    address: string;
}

function FormattedAddress({ address, colors }: { address: string; colors: ColorPalette }) {
    const layout = useModeLayout();
    const s = receiveStyles(colors, layout);
    if (address.length <= 12) {
        return <Text style={s.addressBold}>{address}</Text>;
    }
    return (
        // One line always: the middle gives way first, the bold ends stay readable and
        // the copy disc keeps its ground.
        <Text style={s.addressText} numberOfLines={1} ellipsizeMode="middle">
            <Text style={s.addressBold}>{address.slice(0, 6)}</Text>
            {address.slice(6, -6)}
            <Text style={s.addressBold}>{address.slice(-6)}</Text>
        </Text>
    );
}

const QR_SIZE = 200;
const PULSE_SIZE = QR_SIZE + 48; // ring around the qr wrapper
/** The QR's card around the code: its padding sets how far the ring has to reach past it. */
const QR_CARD_PADDING = spacing.lg;
/** How far the ring grows at its peak. */
const PULSE_PEAK = 1.12;
/**
 * How far past the QR's card the ring reaches at its peak: the block keeps that much above and
 * below, so the ring never runs under the sheet's title or into the words below.
 */
const PULSE_REACH = Math.ceil((PULSE_SIZE * PULSE_PEAK - (QR_SIZE + 2 * QR_CARD_PADDING)) / 2);

export function ReceiveModal({ visible, onClose, address }: ReceiveModalProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const { showToast } = useToast();

    const svgRef = useRef<any>(null);

    const pulseScale = useSharedValue(1);
    const pulseOpacity = useSharedValue(0.6);

    useEffect(() => {
        if (visible) {
            pulseScale.value = withRepeat(
                withTiming(PULSE_PEAK, { duration: 1400, easing: Easing.inOut(Easing.ease) }),
                -1,
                true
            );
            pulseOpacity.value = withRepeat(
                withTiming(0, { duration: 1400, easing: Easing.inOut(Easing.ease) }),
                -1,
                true
            );
        } else {
            pulseScale.value = 1;
            pulseOpacity.value = 0.6;
        }
    }, [visible, pulseScale, pulseOpacity]);

    const pulseStyle = useAnimatedStyle(() => ({
        transform: [{ scale: pulseScale.value }],
        opacity: pulseOpacity.value,
    }));

    const handleCopy = useCallback(async () => {
        await Clipboard.setStringAsync(address);
        showToast('Address copied', { type: 'success' });
    }, [address, showToast]);

    const handleShare = useCallback(async () => {
        try {
            if (svgRef.current) {
                svgRef.current.toDataURL(async (base64: string) => {
                    try {
                        const path = `${cacheDirectory}qr-${Date.now()}.png`;
                        await writeAsStringAsync(path, base64, {
                            encoding: 'base64',
                        });
                        await Share.share({ url: path, message: address });
                    } catch {
                        // fallback to text share
                        await Share.share({ message: address });
                    }
                });
            } else {
                await Share.share({ message: address });
            }
        } catch {
            // user cancelled
        }
    }, [address]);

    return (
        <BottomModal visible={visible} onClose={onClose} title="Receive TAO">
            <View style={receiveStyles(colors, layout).content}>
                {/* QR Code with pulse ring */}
                <View style={receiveStyles(colors, layout).qrContainer}>
                    <Animated.View style={[receiveStyles(colors, layout).pulseRing, pulseStyle]} />
                    <View style={receiveStyles(colors, layout).qrWrapper}>
                        <QRCode
                            getRef={ref => {
                                svgRef.current = ref;
                            }}
                            value={address || ' '}
                            size={QR_SIZE}
                            backgroundColor={colors.background.primary}
                            enableLinearGradient={true}
                            linearGradient={[colors.text.primary, colors.accent.subtle]}
                            logo={require('../../assets/icon.png')}
                            logoSize={36}
                            logoBackgroundColor="transparent"
                            logoBorderRadius={8}
                            logoMargin={4}
                        />
                    </View>
                </View>

                <Text style={receiveStyles(colors, layout).caption}>
                    Scan this code to receive TAO
                </Text>

                {/* Address row */}
                <TouchableOpacity
                    style={receiveStyles(colors, layout).addressRow}
                    onPress={handleCopy}
                    accessibilityRole="button"
                    accessibilityLabel="Copy address"
                    accessibilityValue={{ text: address }}
                    activeOpacity={0.7}
                >
                    <View style={receiveStyles(colors, layout).addressContent}>
                        <FormattedAddress address={address} colors={colors} />
                    </View>
                    <View style={receiveStyles(colors, layout).copyIcon}>
                        <Icon name="copy" role="control" color={colors.accent.primary} />
                    </View>
                </TouchableOpacity>

                {/* Share button */}
                <TouchableOpacity
                    style={receiveStyles(colors, layout).shareButton}
                    onPress={handleShare}
                    activeOpacity={0.7}
                >
                    <Icon name="share" role="control" color={colors.accent.primary} />
                    <Text style={receiveStyles(colors, layout).shareButtonText}>Share Address</Text>
                </TouchableOpacity>
            </View>
        </BottomModal>
    );
}

const receiveStyles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        content: {
            alignItems: 'center',
        },
        // The ring's reach and air beyond it, above and below.
        qrContainer: {
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: PULSE_REACH + spacing.base,
            marginBottom: spacing.base,
        },
        pulseRing: {
            position: 'absolute',
            width: PULSE_SIZE,
            height: PULSE_SIZE,
            borderRadius: layout.radius.sheet,
            borderWidth: 2,
            borderColor: colors.accent.primary,
        },
        qrWrapper: {
            padding: QR_CARD_PADDING,
            backgroundColor: colors.background.primary,
            borderRadius: layout.radius.card,
        },
        caption: {
            fontFamily: typography.fontFamily.display,
            fontSize: typography.fontSize.sm,
            color: colors.text.tertiary,
            marginBottom: spacing.lg,
        },
        addressRow: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.background.primary,
            borderRadius: layout.radius.control,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.base,
            width: '100%',
            gap: spacing.md,
        },
        addressContent: {
            flex: 1,
        },
        addressText: {
            fontFamily: typography.fontFamily.display,
            fontSize: typography.fontSize.xs,
            color: colors.text.secondary,
            lineHeight: 18,
        },
        addressBold: {
            fontFamily: typography.fontFamily.display,
            fontSize: typography.fontSize.xs,
            color: colors.text.primary,
        },
        copyIcon: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        shareButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.lg,
            marginTop: spacing.base,
            backgroundColor: colors.accent.primary + alpha.tint,
            borderRadius: layout.radius.control,
        },
        shareButtonText: {
            fontFamily: typography.fontFamily.display,
            fontSize: typography.fontSize.sm,
            color: colors.accent.primary,
        },
    })
);
