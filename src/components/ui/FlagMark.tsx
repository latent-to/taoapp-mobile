import React from 'react';
import { StyleSheet, Text } from 'react-native';

/**
 * An emoji flag in a row's leading icon slot, at the size the slot gives its icons. It
 * keeps that size at any text size, as the icons beside it do; the row's own label names
 * the currency, so the flag is not read aloud.
 */
export function flagMark(flag: string): React.ComponentType<{ size: number; color: string }> {
    function FlagMark({ size }: { size: number; color: string }) {
        return (
            <Text
                style={[styles.flag, { fontSize: size }]}
                allowFontScaling={false}
                importantForAccessibility="no"
                accessibilityElementsHidden
            >
                {flag}
            </Text>
        );
    }
    return FlagMark;
}

const styles = StyleSheet.create({
    flag: {
        textAlign: 'center',
    },
});
