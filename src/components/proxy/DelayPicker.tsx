/**
 * A proxy's delay, in blocks — the chain's own unit: a card with the number and about how long it
 * waits, which opens a sheet of None, 1 day, 1 week and Custom. Custom is any whole number of
 * blocks from 1, stepped or typed in that same sheet; the number changes as it is set.
 */
import React, { useRef, useState } from 'react';
import { StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { SettingsRow } from '@/src/components/SettingsRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { Divider } from '@/src/components/ui/Divider';
import { NumberStepper } from '@/src/components/ui/NumberStepper';
import { PickerField } from '@/src/components/ui/PickerField';
import { useKeyboardShown } from '@/src/hooks/useKeyboardShown';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { spacing } from '@/src/theme';
import { DELAY_PRESETS, MAX_DELAY_BLOCKS } from '@/src/lib/account-operation';
import { countdownWords } from '@/src/lib/block-countdown';
import { groupThousands } from '@/src/lib/group-thousands';

/** "No delay", or about how long the blocks take: "≈ 1 d". */
export const delayWait = (blocks: number) =>
    blocks === 0 ? 'No delay' : `≈ ${countdownWords(blocks)}`;

const blocksWords = (blocks: number) =>
    `${groupThousands(String(blocks))} ${blocks === 1 ? 'block' : 'blocks'}`;

interface DelayPickerProps {
    readonly value: number;
    readonly onChange: (blocks: number) => void;
    readonly disabled?: boolean;
    readonly testID?: string;
}

export function DelayPicker({
    value,
    onChange,
    disabled = false,
    testID = 'operation-delay',
}: DelayPickerProps) {
    const layout = useModeLayout();
    const keyboardShown = useKeyboardShown();
    const scrollRef = useRef<ScrollViewInstance | null>(null);
    const [open, setOpen] = useState(false);
    // Custom stays chosen while its number is set, even through a preset's own count.
    const [custom, setCustom] = useState(false);
    const isPreset = DELAY_PRESETS.some(preset => preset.value === value);
    const customChosen = custom || !isPreset;
    const close = () => {
        setOpen(false);
        setCustom(false);
    };

    return (
        <>
            <PickerField
                label="Delay (blocks)"
                help="proxy-delay"
                value={groupThousands(String(value))}
                caption={delayWait(value)}
                onPress={() => setOpen(true)}
                accessibilityHint="Opens the delays"
                disabled={disabled}
                testID={testID}
            />
            <BottomModal
                visible={open}
                onClose={close}
                title="Delay"
                // Custom is typed on the number pad: Done rides above it, as far from it as
                // from the sheet's sides, and the number is brought up over Done.
                keyboardAvoiding
                footerKeyboardGap={layout.screenPadding}
                scrollViewRef={scrollRef}
                onScrollViewLayout={() => {
                    if (keyboardShown && customChosen) {
                        scrollRef.current?.scrollToEnd({ animated: true });
                    }
                }}
                footer={
                    customChosen ? (
                        <AppButton
                            variant="accent"
                            label="Done"
                            onPress={close}
                            testID={`${testID}-done`}
                        />
                    ) : undefined
                }
            >
                {DELAY_PRESETS.map((preset, at) => (
                    <View key={preset.value}>
                        {at > 0 && <Divider />}
                        <SettingsRow
                            title={preset.label}
                            description={blocksWords(preset.value)}
                            descriptionLines={1}
                            trailing="check"
                            value={!customChosen && preset.value === value}
                            onPress={() => {
                                onChange(preset.value);
                                close();
                            }}
                            accessibilityLabel={`${preset.label}, ${blocksWords(preset.value)}`}
                            testID={`${testID}-${preset.value}`}
                        />
                    </View>
                ))}
                <Divider />
                <SettingsRow
                    title="Custom"
                    // Set here, the wait is said beside its name; the number is the stepper's.
                    description={customChosen ? delayWait(value) : 'Any number of blocks'}
                    descriptionLines={1}
                    trailing="check"
                    value={customChosen}
                    onPress={() => {
                        setCustom(true);
                        if (value < 1) onChange(1);
                    }}
                    accessibilityLabel="Custom"
                    testID={`${testID}-custom`}
                />
                {customChosen ? (
                    <View style={styles.custom}>
                        <NumberStepper
                            value={Math.max(1, value)}
                            min={1}
                            max={MAX_DELAY_BLOCKS}
                            onChange={onChange}
                            label="Delay in blocks"
                            editable
                            testID={`${testID}-blocks`}
                        />
                    </View>
                ) : null}
            </BottomModal>
        </>
    );
}

const styles = StyleSheet.create({
    custom: { paddingTop: spacing.sm },
});
