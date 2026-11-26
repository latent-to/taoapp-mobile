/**
 * How encrypted swaps are sent: by you, or by a relay on your behalf.
 *
 * Shaped as nesting rather than as three peers, because that is what it is. "Send it
 * yourself" is not a third kind of relay — it is the absence of one, and a segmented
 * control offering `Direct | TAO.app | My account` would make the reader compare things that
 * are not comparable. Turning the relay off *is* direct.
 *
 * Lives in Settings, for both control levels: whose account signs for you is a wallet-level
 * decision, made once here and applied to every swap. Advanced controls also offer the
 * switch and the relay inside the swap's gear; both places write the one preference.
 *
 * Only in-app accounts can be a relay. A watch-only account holds no key, and a Ledger
 * account's key never leaves its device — silently offering either would fail after the
 * trade was already signed.
 */
import { Divider } from '@/src/components/ui/Divider';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { RelayAccountList, RelayAccountSheetTitle } from '@/src/components/RelayAccountList';
import { SettingsRow, settingsSectionStyles } from '@/src/components/SettingsRow';
import {
    RELAY_TOGGLE_LABEL,
    describeMevSelection,
    resolveRelaySelection,
    withRelayEnabled,
} from '@/src/lib/swap/mev-selection';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useAppMode } from '@/src/contexts/AppModeContext';
import { getMevModeSupport, resolvePreferredMevMode } from '@/src/lib/swap/mev-mode';
import { useWallet } from '@/src/hooks/useWallet';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useMevPreference } from '@/src/contexts/MevPreferenceContext';
import { useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { isInAppSource } from '@/src/types/wallet';
import { offers, hasTaoAppRelay } from '@/src/backendless/features';
import { NO_RELAY_CHOOSE_ACCOUNT } from '@/src/backendless/wording';

/**
 * What the MEV Shield row in Settings says: the arrangement as chosen — what the user set
 * and can change behind it. What one particular trade runs under is stated in that
 * trade's review.
 */
export function useMevShieldLine(): string {
    const { wallets, isHydrated } = useWallet();
    const { preference } = useMevPreference();
    return describeMevSelection(
        preference,
        resolveRelaySelection(
            preference,
            isHydrated
                ? wallets.map(wallet => ({
                      id: wallet.id,
                      label: wallet.label,
                      canSign: isInAppSource(wallet.source),
                  }))
                : null
        )
    );
}

export function SettingsMevRelaySection({
    standalone = false,
}: {
    /** On its own screen the title bar names the subject; the section label would say it twice. */
    standalone?: boolean;
} = {}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { wallets, address, isHydrated } = useWallet();
    const { mode } = useAppMode();
    const { capabilities, profile } = useNetwork();
    const hasRelayService = hasTaoAppRelay(profile);

    // The one preference the swap's Advanced panel also writes. Reading it from there
    // rather than keeping a copy is what stops the two screens overwriting each other.
    const { preference, loaded, setPreference } = useMevPreference();
    const [picking, setPicking] = useState(false);
    const closePicker = useCallback(() => setPicking(false), []);

    const selected =
        wallets.find(
            wallet => wallet.id === preference.personalRelayWalletId && isInAppSource(wallet.source)
        ) ?? null;

    // Where a swap goes once its chosen relay account is gone: the swap's own rule, asked.
    const removedRelayGoesTo = resolvePreferredMevMode({
        level: mode,
        enabled: true,
        preferred: 'personal',
        // Support as the swap computes it, for an account that is not there to sign.
        support: getMevModeSupport({
            shieldPallet: offers(capabilities, 'mevShield'),
            hasRelay: hasRelayService,
            personalRelayAddress: null,
            signerAddress: address ?? null,
        }),
        relayAccount: 'removed',
    });

    const shieldOn = preference.enabled;
    const toggleShield = useCallback(() => {
        setPreference(current => ({ ...current, enabled: !current.enabled }));
    }, [setPreference]);

    // Off means the swap is sent by the trading account itself — two signatures, no third
    // party. It is not a kind of relay, so it is not offered as one.
    const relayOn = preference.mode !== 'direct';
    const toggleRelay = useCallback(() => {
        setPreference(current => withRelayEnabled(current, current.mode === 'direct'));
    }, [setPreference]);

    // Nothing to configure where the chain cannot encrypt anything in the first place.
    if (!offers(capabilities, 'mevShield')) return null;

    return (
        <View style={s.section}>
            {!standalone && (
                <View style={s.sectionTitle}>
                    <GroupTitle title="MEV Shield" />
                </View>
            )}

            <SettingsRow
                testID="mev-shield-toggle"
                title="MEV Shield"
                help="swap-mev-shield"
                description={shieldOn ? 'Swaps are encrypted' : 'Swaps are visible before they run'}
                trailing="switch"
                value={shieldOn}
                // Until storage has answered these rows show the defaults, and flipping a
                // default would write it over a setting nobody has seen yet.
                busy={!loaded}
                onPress={toggleShield}
                accessibilityLabel="MEV Shield"
            />

            {/* Nothing below matters while the shield is off, so nothing below is shown. */}
            {shieldOn && <Divider />}
            {shieldOn && (
                <SettingsRow
                    testID="mev-relay-toggle"
                    title={RELAY_TOGGLE_LABEL}
                    description={relayOn ? 'A relay signs and pays for it' : 'You sign and send it'}
                    trailing="switch"
                    value={relayOn}
                    busy={!loaded}
                    onPress={toggleRelay}
                    accessibilityLabel={RELAY_TOGGLE_LABEL}
                />
            )}

            {/* Who the relay is, only once there is one. */}
            {shieldOn && relayOn && <Divider />}
            {shieldOn && relayOn && (
                <SettingsRow
                    testID="mev-relay-account-row"
                    title="Relay account"
                    description={
                        // The chosen relay can be (or become, via an account switch) the
                        // trading account itself; that combination is a direct send, and
                        // this row says so rather than naming a relay the swap does not use.
                        selected
                            ? selected.address === address
                                ? `${selected.label} — the active account, so swaps go direct`
                                : selected.label
                            : // An account chosen once and since removed is not the same as
                              // no choice at all: say where such swaps go instead — by the
                              // same rule the swap itself follows at this control level.
                              preference.personalRelayWalletId !== null && isHydrated
                              ? removedRelayGoesTo === 'external'
                                  ? 'The chosen account is gone — swaps use the TAOApp relay'
                                  : 'The chosen account is gone — swaps go direct'
                              : hasRelayService
                                ? 'TAOApp relay'
                                : NO_RELAY_CHOOSE_ACCOUNT
                    }
                    trailing="chevron"
                    busy={!loaded}
                    onPress={() => setPicking(true)}
                    accessibilityLabel="Relay account"
                />
            )}

            <BottomModal
                visible={picking}
                onClose={() => setPicking(false)}
                // The one relay title both hosts share — what a relay account is lives
                // behind its (?), never as a paragraph under the name.
                title={<RelayAccountSheetTitle />}
            >
                <RelayAccountList onChosen={closePicker} />
            </BottomModal>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        ...settingsSectionStyles(colors, layout),
    })
);
