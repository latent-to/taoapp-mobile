/**
 * An account's address, shown as the subject of a card rather than as a caption.
 *
 * Used wherever the address is the thing on screen: the account being created, the one being
 * imported. It is always one line — a wrapped 48-character address is harder to read and harder
 * to compare — and the copy button is inside the card, because an address the user cannot copy
 * is an address they have to retype.
 */
import React from 'react';
import {
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { OrbitSpinner } from '@/src/components/ui/OrbitSpinner';
import { SubstrateIdenticon } from '@/src/components/ui/SubstrateIdenticon';
import { useToast } from '@/src/contexts/ToastContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { truncateAddress } from '@/src/lib/address-format';
import {
    componentSizes,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

const DEFAULT_LABEL = 'WALLET ADDRESS';

interface AddressCardProps {
    address: string | null;
    style?: StyleProp<ViewStyle>;
    /** Names what the address is; defaults to the plain description of an account address. */
    label?: string;
    loading?: boolean;
    /**
     * A door to more about this address — a screen of its own. Drawn as a chevron after
     * the copy button, so the card stays one line and the address keeps its width.
     */
    onOpen?: () => void;
    /** What the door opens, read to VoiceOver; required with `onOpen`. */
    openLabel?: string;
}

export function AddressCard({
    address,
    label = DEFAULT_LABEL,
    loading,
    onOpen,
    openLabel,
    style,
}: AddressCardProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { showToast } = useToast();

    const copy = async () => {
        if (!address) return;
        await Clipboard.setStringAsync(address);
        showToast('Address copied', { type: 'success' });
    };

    return (
        <View
            style={[s.card, style]}
            // The default label is shouted for the eye; VoiceOver reads it as words.
            accessibilityLabel={
                address
                    ? `${label === DEFAULT_LABEL ? 'Wallet address' : label} ${address}`
                    : undefined
            }
        >
            {address ? (
                <SubstrateIdenticon value={address} size={componentSizes.touchTarget} />
            ) : (
                <View style={s.placeholder}>
                    {loading ? <OrbitSpinner size={spacing.xxl} /> : null}
                </View>
            )}

            <View style={s.text}>
                <Text style={s.label}>{label}</Text>
                {address ? (
                    <Text style={s.address} numberOfLines={1} ellipsizeMode="middle">
                        {truncateAddress(address, 'long')}
                    </Text>
                ) : (
                    <Text style={s.pending}>Generating address…</Text>
                )}
            </View>

            {address && (
                <TouchableOpacity
                    style={s.copy}
                    onPress={() => void copy()}
                    accessibilityRole="button"
                    accessibilityLabel="Copy address"
                    testID="address-card-copy"
                >
                    <Icon name="copy" role="control" color={colors.accent.primary} />
                </TouchableOpacity>
            )}

            {address && onOpen && (
                <TouchableOpacity
                    style={s.copy}
                    onPress={onOpen}
                    accessibilityRole="button"
                    accessibilityLabel={openLabel ?? 'Details'}
                    testID="address-card-open"
                >
                    <Icon name="open" role="control" color={colors.text.tertiary} />
                </TouchableOpacity>
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        card: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            padding: spacing.md,
            borderRadius: layout.radius.card,
            backgroundColor: colors.background.tertiary,
        },
        placeholder: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        text: { flex: 1, gap: spacing.xs },
        label: { ...textStyles(colors).label, color: colors.text.tertiary },
        address: { ...textStyles(colors).address },
        pending: { ...textStyles(colors).caption, color: colors.text.secondary },
        copy: {
            minHeight: componentSizes.touchTarget,
            width: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
    })
);
