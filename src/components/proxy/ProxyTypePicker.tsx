/**
 * The proxy type, chosen wherever a proxy relation is made: one row with the type chosen, which
 * opens a sheet of every type the chain offers as one flat list, the chosen one checked — as the
 * currency list is chosen from. The chain's list runs long; a field of chips does not hold it.
 */
import React, { useState } from 'react';
import { View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { SettingsRow } from '@/src/components/SettingsRow';
import { Divider } from '@/src/components/ui/Divider';
import { PickerField } from '@/src/components/ui/PickerField';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { proxyTypeDescription } from '@/src/lib/proxy-type-descriptions';

interface ProxyTypePickerProps {
    /** The types to choose from; retired ones already left out. Listed by name, A to Z. */
    readonly types: readonly string[];
    readonly value: string;
    readonly onChange: (type: string) => void;
    readonly help?: HelpTopicId;
    readonly disabled?: boolean;
    readonly testID?: string;
}

export function ProxyTypePicker({
    types,
    value,
    onChange,
    help = 'proxy-types',
    disabled = false,
    testID = 'proxy-type',
}: ProxyTypePickerProps) {
    const [open, setOpen] = useState(false);
    const sorted = [...types].sort((a, b) => a.localeCompare(b, 'en'));
    return (
        <>
            {/* A form field like the address over it: the type and what it allows, one tap away. */}
            <PickerField
                label="Proxy type"
                help={help}
                value={value}
                caption={proxyTypeDescription(value)}
                onPress={() => setOpen(true)}
                accessibilityHint="Opens the proxy types"
                disabled={disabled}
                testID={testID}
            />
            <BottomModal visible={open} onClose={() => setOpen(false)} title="Proxy type">
                {sorted.map((type, at) => (
                    <View key={type}>
                        {at > 0 && <Divider />}
                        <SettingsRow
                            title={type}
                            // What the type lets its proxy do, cut to the row's width.
                            {...(proxyTypeDescription(type)
                                ? { description: proxyTypeDescription(type)!, descriptionLines: 1 }
                                : {})}
                            trailing="check"
                            value={type === value}
                            onPress={() => {
                                onChange(type);
                                setOpen(false);
                            }}
                            accessibilityLabel={type}
                            testID={`${testID}-${type}`}
                        />
                    </View>
                ))}
            </BottomModal>
        </>
    );
}
