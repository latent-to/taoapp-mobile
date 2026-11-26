/**
 * Where a locally-run relay lives, for testing the external MEV Shield mode on the dev
 * networks — Testnet and a custom RPC.
 *
 * No relay is deployed against either, so "TAO.app relay" is correctly absent there.
 * Setting a URL here makes it appear; clearing the field makes it disappear again. It never
 * affects Finney: the override applies to the dev networks only (`withTestnetRelay`), and
 * Finney's relay is described by the build.
 *
 * A setting touched rarely, so the screen holds one row with its value and the field opens
 * in a sheet. Offered only while a dev network is chosen on the Developers screen.
 *
 * See docs/relay.md for running the relay itself.
 */
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { DeveloperField } from '@/src/components/DeveloperField';
import { SettingsRow, SettingsSection } from '@/src/components/SettingsRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { isValidRelayUrl } from '@/src/lib/testnet-relay';

function relayHost(url: string): string {
    try {
        return new URL(url).host;
    } catch {
        return url;
    }
}

export function DeveloperRelaySection() {
    const { testnetRelayUrl: saved, setTestnetRelay } = useNetwork();
    const [open, setOpen] = useState(false);
    const [value, setValue] = useState('');
    const [failed, setFailed] = useState(false);

    const trimmed = value.trim();
    const invalid = trimmed !== '' && !isValidRelayUrl(trimmed);
    const canApply = trimmed === '' ? saved !== null : !invalid && trimmed !== saved;

    const apply = async () => {
        if (trimmed !== '' && invalid) return;
        try {
            await setTestnetRelay(trimmed === '' ? null : trimmed);
            setFailed(false);
            setOpen(false);
        } catch {
            setFailed(true);
        }
    };

    return (
        <>
            <SettingsSection>
                <SettingsRow
                    icon="dev-relay"
                    title="Dev MEV Shield Relay"
                    description={saved ? relayHost(saved) : 'Not set'}
                    help="developer-relay"
                    trailing="chevron"
                    onPress={() => {
                        setValue(saved ?? '');
                        setFailed(false);
                        setOpen(true);
                    }}
                    accessibilityLabel="Dev MEV Shield Relay"
                    testID="developer-relay-row"
                />
            </SettingsSection>
            <BottomModal
                visible={open}
                onClose={() => setOpen(false)}
                title="Dev MEV Shield Relay"
                keyboardAvoiding
            >
                <View>
                    <DeveloperField
                        label="Relay URL"
                        value={value}
                        onChangeText={next => {
                            setValue(next);
                            setFailed(false);
                        }}
                        placeholder="http://localhost:8787/api/relay/submit"
                        note="Used on Testnet and your own node"
                        error={
                            invalid
                                ? 'Enter an http:// or https:// address.'
                                : failed
                                  ? 'Could not save. Try again.'
                                  : null
                        }
                        keyboardType="url"
                        testID="testnet-relay-url-input"
                        withDoneBar={false}
                    >
                        <AppButton
                            variant="accent"
                            // An empty field with something stored removes it; with nothing
                            // stored it is only the start.
                            label={saved !== null && trimmed === '' ? 'Remove relay' : 'Save'}
                            onPress={() => void apply()}
                            disabled={!canApply}
                            style={styles.action}
                            testID="testnet-relay-url-apply"
                        />
                    </DeveloperField>
                </View>
            </BottomModal>
        </>
    );
}

// No palette reads — a static sheet.
const styles = StyleSheet.create({
    action: { flex: 1 },
});
