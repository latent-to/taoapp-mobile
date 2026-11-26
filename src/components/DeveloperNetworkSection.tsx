import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { DeveloperField } from '@/src/components/DeveloperField';
import { AppButton } from '@/src/components/ui/AppButton';
import { DeveloperRelaySection } from '@/src/components/DeveloperRelaySection';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { SegmentedControl } from '@/src/components/ui/SegmentedControl';
import {
    TAO_NETWORK_PROFILES,
    type KnownTaoNetworkId,
    type TaoNetworkId,
} from '@/src/config/tao-network';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useDeveloperNetworkSwitch } from '@/src/contexts/DeveloperNetworkSwitchContext';
import {
    DeveloperMenuSessionController,
    getDeveloperNetworkFailureMessage,
} from '@/src/lib/developer-network-switch';
import {
    CUSTOM_NETWORK_SWITCH_NOTE,
    getNetworkSwitchUnavailableServices,
    TESTNET_SWITCH_HEADING,
} from '@/src/backendless/network-switch';
import { showsCustomRelaySection } from '@/src/backendless/own-node';
import { withTestnetRelay } from '@/src/lib/testnet-relay';
import {
    DEFAULT_CUSTOM_RPC_ENDPOINT,
    MAX_CUSTOM_RPC_ENDPOINT_LENGTH,
    validateCustomRpcEndpoint,
} from '@/src/lib/custom-rpc';
import { lastCustomRpcEndpointStore } from '@/src/lib/custom-rpc-endpoint';
import { usePreference } from '@/src/lib/preference-store';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

type Confirming = { kind: KnownTaoNetworkId } | { kind: 'custom'; endpoint: string };

const NETWORK_TABS: { value: TaoNetworkId; label: string; testID: string }[] = [
    { value: 'finney', label: 'Finney', testID: 'developer-network-finney' },
    { value: 'testnet', label: 'Testnet', testID: 'developer-network-testnet' },
    { value: 'custom', label: 'Custom', testID: 'developer-network-custom' },
];

/**
 * The network the app runs on, as one closed choice: Finney, Testnet or a node of your own.
 * Finney and Testnet are confirmed in a sheet; Custom opens its endpoint field, and the node
 * is confirmed the same way. The dev relay belongs to the dev networks, so it is offered
 * while one of them is chosen or still in use. Drawn only while developer mode is on.
 */
export function DeveloperNetworkSection() {
    const { profile, testnetRelayUrl } = useNetwork();
    // The network now, read when a result lands rather than when its request began.
    const profileIdRef = useRef(profile.id);
    profileIdRef.current = profile.id;
    const { progress, selectNetwork, selectCustomRpc } = useDeveloperNetworkSwitch();
    const { colors } = useTheme();
    const s = styles(colors);
    const pending = progress !== null;
    // What the segment shows: the network in use, or Custom while its endpoint is typed.
    const [choice, setChoice] = useState<TaoNetworkId>(profile.id);
    const [confirming, setConfirming] = useState<Confirming | null>(null);
    // The node in use when there is one, so Reconnect reaches it rather than the default;
    // otherwise the one last connected to.
    const activeEndpoint = profile.customSession?.endpoint ?? null;
    const lastEndpoint = usePreference(lastCustomRpcEndpointStore);
    const [customEndpoint, setCustomEndpoint] = useState(activeEndpoint ?? lastEndpoint);
    // Once typed in, the field is the developer's: a late read of the last node leaves it be.
    const endpointTyped = useRef(false);
    const [customError, setCustomError] = useState<string | null>(null);
    // The screen is the session: a result that lands after it is gone is not published.
    const sessionRef = useRef(new DeveloperMenuSessionController(true));
    const sessionEpoch = sessionRef.current.setVisible(true);
    const [error, setError] = useState<{ epoch: number; message: string } | null>(null);

    useEffect(() => setChoice(profile.id), [profile.id]);

    useEffect(() => {
        if (activeEndpoint !== null) setCustomEndpoint(activeEndpoint);
    }, [activeEndpoint]);

    useEffect(() => {
        if (activeEndpoint === null && !endpointTyped.current) setCustomEndpoint(lastEndpoint);
    }, [lastEndpoint]);

    useEffect(
        () => () => {
            sessionRef.current.setVisible(false);
        },
        []
    );

    const publish = (result: Awaited<ReturnType<typeof selectNetwork>>, requestEpoch: number) => {
        if (!sessionRef.current.canPublish(requestEpoch)) return;
        setConfirming(null);
        if (result.status === 'failed') {
            setChoice(profileIdRef.current);
            setError({
                epoch: requestEpoch,
                message: getDeveloperNetworkFailureMessage(result.message),
            });
        }
    };
    const select = async (networkId: KnownTaoNetworkId) => {
        if (pending) return;
        const requestEpoch = sessionRef.current.capture();
        setError(null);
        publish(await selectNetwork(networkId), requestEpoch);
    };
    const connectCustom = async (endpoint: string) => {
        if (pending) return;
        const requestEpoch = sessionRef.current.capture();
        setError(null);
        const result = await selectCustomRpc(endpoint);
        if (result.status !== 'failed') void lastCustomRpcEndpointStore.set(endpoint);
        publish(result, requestEpoch);
    };
    const choose = (next: TaoNetworkId) => {
        if (pending) return;
        setError(null);
        setChoice(next);
        if (next === profile.id && next !== 'custom') return;
        if (next !== 'custom') setConfirming({ kind: next });
    };
    const reviewCustom = () => {
        const validation = validateCustomRpcEndpoint(customEndpoint);
        if (!validation.ok) {
            setCustomError(validation.message);
            return;
        }
        setCustomError(null);
        setConfirming({ kind: 'custom', endpoint: validation.endpoint });
    };
    // A known network was only asked about: the segment goes back to the one in use. Custom
    // stays chosen, with its field.
    const cancel = () => {
        if (confirming && confirming.kind !== 'custom') setChoice(profile.id);
        setConfirming(null);
    };

    return (
        <View style={s.section}>
            <View style={s.choice}>
                <View style={s.labelRow}>
                    <Text style={s.label}>Network</Text>
                    <HelpHint topic="developer-network" />
                </View>
                <SegmentedControl<TaoNetworkId>
                    tabs={NETWORK_TABS}
                    activeValue={choice}
                    onValueChange={choose}
                    role="radio"
                />
            </View>
            {error?.epoch === sessionEpoch && <InlineNotice tone="error" text={error.message} />}
            {choice === 'custom' && (
                <DeveloperField
                    label="Endpoint"
                    help="developer-custom-rpc"
                    value={customEndpoint}
                    onChangeText={value => {
                        endpointTyped.current = true;
                        setCustomEndpoint(value);
                        setCustomError(null);
                    }}
                    placeholder={DEFAULT_CUSTOM_RPC_ENDPOINT}
                    note="Until the app restarts"
                    error={customError}
                    keyboardType="url"
                    maxLength={MAX_CUSTOM_RPC_ENDPOINT_LENGTH}
                    testID="custom-rpc-endpoint-input"
                >
                    <AppButton
                        variant="accent"
                        label={profile.id === 'custom' ? 'Reconnect' : 'Connect'}
                        onPress={reviewCustom}
                        style={s.action}
                        testID="custom-rpc-connect"
                    />
                </DeveloperField>
            )}
            {/* Gone only once Finney, or a node on its chain, is in use: asking about it moves
                nothing behind the sheet. */}
            {showsCustomRelaySection(choice, profile) && <DeveloperRelaySection />}
            <BottomModal
                visible={confirming !== null}
                onClose={cancel}
                title={
                    confirming?.kind === 'custom'
                        ? 'Connect to your node?'
                        : `Switch to ${NETWORK_TABS.find(tab => tab.value === confirming?.kind)?.label}?`
                }
                // The switch's own overlay, drawn over the whole app, covers this sheet too.
                dismissBlocked={pending}
            >
                <View style={s.sheet}>
                    {confirming?.kind === 'custom' ? (
                        <View style={s.sheetBody}>
                            <Text style={s.sheetText} selectable>
                                {confirming.endpoint}
                            </Text>
                            {confirming.endpoint.startsWith('ws://') && (
                                <InlineNotice
                                    tone="warning"
                                    text="Not encrypted. Use only a node you trust."
                                />
                            )}
                            <Text style={s.sheetNote}>{CUSTOM_NETWORK_SWITCH_NOTE}</Text>
                        </View>
                    ) : confirming?.kind === 'testnet' ? (
                        <View style={s.sheetBody}>
                            <Text style={s.sheetNote}>{TESTNET_SWITCH_HEADING}</Text>
                            {getNetworkSwitchUnavailableServices(
                                withTestnetRelay(TAO_NETWORK_PROFILES.testnet, testnetRelayUrl)
                            ).map(service => (
                                <Text key={service} style={s.sheetText}>
                                    {'•'} {service}
                                </Text>
                            ))}
                        </View>
                    ) : null}
                    <View style={s.sheetActions}>
                        <AppButton
                            variant="neutral"
                            label="Cancel"
                            onPress={cancel}
                            style={s.action}
                        />
                        <AppButton
                            variant="accent"
                            label={confirming?.kind === 'custom' ? 'Connect' : 'Switch'}
                            onPress={() =>
                                confirming?.kind === 'custom'
                                    ? void connectCustom(confirming.endpoint)
                                    : confirming && void select(confirming.kind)
                            }
                            style={s.action}
                            testID="developer-network-confirm"
                        />
                    </View>
                </View>
            </BottomModal>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        section: { gap: spacing.lg },
        // The segment stands in the rows' inset, in line with the field and button under it.
        choice: { gap: spacing.sm },
        labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
        label: { ...textStyles(colors).overline, color: colors.text.tertiary },
        action: { flex: 1 },
        // The actions stand apart from what the sheet says; Finney's says nothing but its title.
        sheet: { gap: spacing.xl },
        sheetBody: { gap: spacing.sm },
        sheetText: { ...textStyles(colors).body, color: colors.text.primary },
        sheetNote: { ...textStyles(colors).caption, color: colors.text.secondary },
        sheetActions: { flexDirection: 'row', gap: spacing.sm },
    })
);
