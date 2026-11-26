/**
 * A pure proxy's creation point, given away as the extension's "Export metadata" JSON writes it:
 * copied, or handed to the system share sheet beside it — kept before the account is removed.
 * Its menu's "Export metadata" shares it the same way (`useShareMetadata`).
 */
import React, { useCallback } from 'react';
import { Share, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Icon } from '@/src/components/icons';
import { AppButton, variantColors } from '@/src/components/ui/AppButton';
import { useToast } from '@/src/contexts/ToastContext';
import { useCopyValue } from '@/src/hooks/useCopyValue';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { componentSizes, spacing, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** Hands the metadata to the system share sheet; a share that fails says so. */
export function useShareMetadata(): (metadata: string) => void {
    const { showToast } = useToast();
    return useCallback(
        (metadata: string) => {
            void Share.share({ message: metadata }).catch(() =>
                showToast('Could not share the metadata', { type: 'error' })
            );
        },
        [showToast]
    );
}

export function PureMetadataActions({
    metadata,
    accountLabel,
    disabled = false,
    testID,
}: {
    /** `creationPointExport`: the JSON copied and shared alike. */
    metadata: string;
    /** The pure's name, for the controls' spoken labels. */
    accountLabel: string;
    disabled?: boolean;
    testID?: string;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const copy = useCopyValue();
    const shareMetadata = useShareMetadata();
    const painted = variantColors(colors, 'neutral');
    const share = () => shareMetadata(metadata);

    return (
        <View style={s.row} testID={testID}>
            <AppButton
                variant="neutral"
                label="Copy Metadata"
                disabled={disabled}
                onPress={() => void copy(metadata, 'Metadata copied')}
                accessibilityLabel={`Copy the metadata of ${accountLabel}`}
                style={s.copy}
                testID={testID ? `${testID}-copy` : undefined}
            />
            <TouchableOpacity
                style={[s.share, { backgroundColor: painted.background }]}
                onPress={share}
                disabled={disabled}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`Share the metadata of ${accountLabel}`}
                accessibilityState={{ disabled }}
                testID={testID ? `${testID}-share` : undefined}
            >
                <Icon
                    name="share"
                    role="control"
                    color={disabled ? colors.text.tertiary : painted.ink}
                />
            </TouchableOpacity>
        </View>
    );
}

const styles = memoStyles((_colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        row: { flexDirection: 'row', gap: spacing.sm },
        copy: { flex: 1 },
        // Square, and shaped as the button beside it: the same height and corner.
        share: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            borderRadius: layout.radius.control,
            alignItems: 'center',
            justifyContent: 'center',
        },
    })
);
