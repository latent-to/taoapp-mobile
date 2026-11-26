/**
 * How a route signs, in one line: "Signs now", or what it waits for with a clock and its (?) —
 * and the second operation it opens, where it opens one. One face for the route chooser's
 * footer and Send's "Sign with", so the two never read differently.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/src/components/icons';
import { HelpHint } from '@/src/components/ui/HelpHint';
import type { PublicKeyHex } from '@/src/lib/proxy-relations';
import type { RouteOutcome } from '@/src/lib/route-chooser';
import { componentSizes, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function RouteOutcomeLine({
    outcome,
    fallback,
    labelOf,
    secondOperation = true,
    testID,
}: {
    readonly outcome: RouteOutcome | null;
    /** Said while there is no outcome (nothing picked whole, no route). */
    readonly fallback?: string;
    readonly labelOf: (account: PublicKeyHex) => string;
    /** The second operation's line under it, where the route opens one. */
    readonly secondOperation?: boolean;
    readonly testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const words = outcome?.words ?? fallback;
    return (
        <>
            {words !== undefined && (
                <View style={s.line} testID={testID}>
                    {outcome?.waits && <Icon name="time" role="inline" />}
                    <Text style={s.words}>{words}</Text>
                    {outcome?.waits && <HelpHint topic="route-waits" />}
                </View>
            )}
            {secondOperation && outcome?.secondOperation && (
                <View style={s.line}>
                    <Text style={s.secondary}>
                        {`Opens a second operation on ${labelOf(outcome.secondOperation)}`}
                    </Text>
                    <HelpHint topic="route-second-operation" />
                </View>
            )}
        </>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        line: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            minHeight: componentSizes.touchTarget,
        },
        words: { ...textStyles(colors).body, flexShrink: 1 },
        secondary: { ...textStyles(colors).caption, flexShrink: 1 },
    })
);
