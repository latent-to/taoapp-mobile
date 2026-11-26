/**
 * What can be done about a pure proxy still being created: import a signatory's share, add the
 * pure made elsewhere, or stop following it. Stopping is confirmed inside the one sheet (no second
 * modal over a BottomModal); where a row leads opens once the sheet has gone, through its host.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { SettingsRow, SettingsSection } from '@/src/components/SettingsRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import type { PureIntentRow } from '@/src/lib/account-details';
import { spacing } from '@/src/theme';

export function PureIntentSheet({
    intent,
    onClose,
    onCloseComplete,
    onImportShare,
    onAddExisting,
    onStopFollowing,
}: {
    /** Null: the sheet is shut. */
    intent: PureIntentRow | null;
    onClose: () => void;
    onCloseComplete: () => void;
    onImportShare: () => void;
    onAddExisting: () => void;
    onStopFollowing: (id: string) => Promise<void>;
}) {
    // What it shows while it slides away: the row may already be gone from the page.
    const [shown, setShown] = useState(intent);
    if (intent !== null && intent !== shown) setShown(intent);
    const [confirming, setConfirming] = useState(false);
    const [stopping, setStopping] = useState(false);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (intent !== null) return;
        setConfirming(false);
        setFailed(false);
    }, [intent]);

    const stop = async () => {
        if (!shown) return;
        setStopping(true);
        setFailed(false);
        try {
            await onStopFollowing(shown.id);
            onClose();
        } catch (error) {
            console.warn('[PureIntentSheet] could not stop following:', error);
            setFailed(true);
        } finally {
            setStopping(false);
        }
    };

    return (
        <BottomModal
            visible={intent !== null}
            onClose={onClose}
            onCloseComplete={onCloseComplete}
            dismissBlocked={stopping}
            title={shown?.label ?? ''}
        >
            {confirming ? (
                <View style={styles.form} testID="pure-intent-confirm">
                    <InlineNotice
                        tone={failed ? 'error' : 'warning'}
                        text={
                            failed
                                ? 'Could not save this. Try again.'
                                : 'It may still go through on the chain.'
                        }
                        helpTopic="pure-stop-following"
                    />
                    <AppButton
                        variant="danger"
                        label={stopping ? 'Stopping…' : 'Stop following'}
                        disabled={stopping}
                        onPress={() => void stop()}
                        testID="pure-intent-stop-confirm"
                    />
                    <AppButton
                        variant="plain"
                        label="Cancel"
                        disabled={stopping}
                        onPress={() => {
                            setConfirming(false);
                            setFailed(false);
                        }}
                        testID="pure-intent-stop-cancel"
                    />
                </View>
            ) : (
                <SettingsSection testID="pure-intent-actions">
                    {shown?.shareNeeded ? (
                        <SettingsRow
                            title={shown.note}
                            accessibilityLabel={shown.note}
                            trailing="chevron"
                            onPress={onImportShare}
                            testID="pure-intent-import-share"
                        />
                    ) : (
                        <SettingsRow
                            title={shown?.note ?? ''}
                            accessibilityLabel={shown?.note ?? ''}
                            trailing="none"
                            testID="pure-intent-state"
                        />
                    )}
                    {shown?.addable ? (
                        <SettingsRow
                            title="Add existing pure proxy"
                            accessibilityLabel="Add existing pure proxy"
                            help="pure-add-existing"
                            trailing="chevron"
                            onPress={onAddExisting}
                            testID="pure-intent-add-existing"
                        />
                    ) : null}
                    <SettingsRow
                        title="Stop following"
                        accessibilityLabel="Stop following"
                        help="pure-stop-following"
                        tone="destructive"
                        trailing="none"
                        onPress={() => setConfirming(true)}
                        testID="pure-intent-stop"
                    />
                </SettingsSection>
            )}
        </BottomModal>
    );
}

const styles = StyleSheet.create({
    form: { gap: spacing.md },
});
