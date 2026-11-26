/**
 * The route chooser's pinned footer: how the chosen route signs, whether it is the account's
 * default, and the two buttons — Cancel in words, the primary named by what it does. At large
 * text only the buttons stay pinned: the outcome and the toggle go to the body's end
 * (`RouteChooserOutcome`), and the buttons stack, the primary first.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { RouteOutcomeLine } from '@/src/components/proxy/RouteOutcomeLine';
import { AppButton } from '@/src/components/ui/AppButton';
import { ToggleRow } from '@/src/components/ui/ToggleRow';
import type { RouteDraft } from '@/src/hooks/useRouteDraft';
import type { PublicKeyHex } from '@/src/lib/proxy-relations';
import { spacing, stackFontScale, useTheme } from '@/src/theme';
import type { ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useFontScale } from '@/src/hooks/useFontScale';

/** Whether the text is large enough that only the buttons stay pinned. */
export function useChooserStacks(): boolean {
    return useFontScale() >= stackFontScale;
}

/** The outcome, the second operation's line and the default toggle. */
export function RouteChooserOutcome({
    draft,
    target,
    labelOf,
    disabled = false,
    testID = 'route-chooser',
}: {
    readonly draft: RouteDraft;
    readonly target: PublicKeyHex;
    readonly labelOf: (account: PublicKeyHex) => string;
    readonly disabled?: boolean;
    readonly testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    // The list's rows carry their own outcome; the steps' footer says it once.
    const showOutcome = draft.face === 'steps' || draft.route === null;
    return (
        <View style={s.outcome}>
            {showOutcome && (
                <RouteOutcomeLine
                    outcome={draft.outcome}
                    fallback={draft.incomplete ? 'Pick who signs' : 'No route can sign this'}
                    labelOf={labelOf}
                    secondOperation={draft.face === 'steps'}
                    testID={`${testID}-outcome`}
                />
            )}
            {draft.toggleShown && (
                <ToggleRow
                    label={`Use as default for ${labelOf(target)}`}
                    {...(draft.caption ? { description: draft.caption } : {})}
                    value={draft.toggle}
                    onValueChange={draft.setToggle}
                    help="route-remember"
                    disabled={disabled}
                    testID={`${testID}-default`}
                />
            )}
        </View>
    );
}

export function RouteChooserFooter({
    draft,
    target,
    labelOf,
    onCancel,
    onUse,
    disabled = false,
    testID = 'route-chooser',
}: {
    readonly draft: RouteDraft;
    readonly target: PublicKeyHex;
    readonly labelOf: (account: PublicKeyHex) => string;
    readonly onCancel: () => void;
    readonly onUse: () => void;
    readonly disabled?: boolean;
    readonly testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const stacks = useChooserStacks();
    const primary = draft.primary;
    const primaryButton = (
        <AppButton
            label={primary.label}
            variant={primary.destructive ? 'danger' : 'accent'}
            onPress={onUse}
            disabled={disabled || primary.disabled}
            style={stacks ? undefined : s.primary}
            testID={`${testID}-use`}
        />
    );
    const cancel = (
        <AppButton
            label="Cancel"
            variant="plain"
            onPress={onCancel}
            disabled={disabled}
            testID={`${testID}-cancel`}
        />
    );
    return (
        <View style={s.footer}>
            {!stacks && (
                <RouteChooserOutcome
                    draft={draft}
                    target={target}
                    labelOf={labelOf}
                    disabled={disabled}
                    testID={testID}
                />
            )}
            {stacks ? (
                <View style={s.stack}>
                    {primaryButton}
                    {cancel}
                </View>
            ) : (
                <View style={s.buttons}>
                    {cancel}
                    {primaryButton}
                </View>
            )}
        </View>
    );
}

const styles = memoStyles((_colors: ColorPalette) =>
    StyleSheet.create({
        footer: { gap: spacing.sm },
        outcome: { gap: spacing.xs },
        buttons: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        primary: { flex: 1 },
        stack: { gap: spacing.sm },
    })
);
