/**
 * The one search input. Sheets and the Accounts manager draw it on its tertiary plate;
 * the unrolling header (`ActionSearchHeader`) draws the same row bare, straight on the
 * band. One face, one loupe, one clear — wherever a search is typed, it is this field.
 */
import React from 'react';
import { StyleSheet, TouchableOpacity, View, type TextInputInstance } from 'react-native';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    componentSizes,
    inputLineBox,
    touchHitSlopIconButton,
    touchHitSlopWide,
    spacing,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useKeyboardDone } from '@/src/components/ui/KeyboardDoneBar';
import { Icon } from '@/src/components/icons';

interface SearchFieldProps {
    value: string;
    onChangeText: (value: string) => void;
    placeholder: string;
    testID?: string;
    /** Drops the plate — for the header overlay, where the field sits bare on the band. */
    bare?: boolean;
    /**
     * Turns the trailing ✕ into an always-shown close control instead of the
     * clear-on-content one — the header uses it to fold the search away.
     */
    onClose?: () => void;
    closeTestID?: string;
    inputRef?: React.Ref<TextInputInstance>;
    onBlur?: () => void;
    /** The Done accessory. The header search drops it — its return key already reads Search. */
    showDoneBar?: boolean;
}

export function SearchField({
    value,
    onChangeText,
    placeholder,
    testID,
    bare = false,
    onClose,
    closeTestID,
    inputRef,
    onBlur,
    showDoneBar = true,
}: SearchFieldProps) {
    const { colors } = useTheme();
    const { inputAccessoryViewID, doneBar } = useKeyboardDone();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <View style={[s.container, bare && s.containerBare]}>
            <Icon name="search" role="inline" color={colors.text.tertiary} />
            <AppTextInput
                ref={inputRef}
                style={s.input}
                testID={testID}
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                placeholderTextColor={colors.text.tertiary}
                autoCapitalize="none"
                returnKeyType="search"
                accessibilityLabel={placeholder}
                inputAccessoryViewID={showDoneBar ? inputAccessoryViewID : undefined}
                onBlur={onBlur}
            />
            {showDoneBar && doneBar}
            {onClose ? (
                <TouchableOpacity
                    testID={closeTestID}
                    onPress={onClose}
                    accessibilityRole="button"
                    accessibilityLabel="Close search"
                    hitSlop={touchHitSlopWide}
                >
                    <Icon name="close" role="control" color={colors.text.secondary} />
                </TouchableOpacity>
            ) : (
                value.length > 0 && (
                    <TouchableOpacity
                        onPress={() => onChangeText('')}
                        accessibilityRole="button"
                        accessibilityLabel="Clear search"
                        hitSlop={touchHitSlopIconButton}
                    >
                        <Icon name="close" role="control" color={colors.text.secondary} />
                    </TouchableOpacity>
                )
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            minHeight: componentSizes.touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            paddingHorizontal: spacing.md,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
        },
        containerBare: {
            backgroundColor: 'transparent',
        },
        input: {
            flex: 1,
            fontFamily: typography.fontFamily.body,
            color: colors.text.primary,
            ...inputLineBox(typography.fontSize.base),
        },
    })
);
