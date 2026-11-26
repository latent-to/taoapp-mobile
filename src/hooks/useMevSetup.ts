import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
/**
 * What the MEV shield can do for one account here: the personal relay the user chose, if it
 * can still sign, and which modes this network and that relay make possible. Shared by every
 * form that sends a price-moving transaction, so a relay chosen in Settings and a network
 * without a relay read the same in each.
 *
 * Which mode a transaction then takes is the form's own decision (`resolvePreferredMevMode`,
 * `applyRelayFunding`): it depends on the transaction.
 */
import { useMemo } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useMevPreference } from '@/src/contexts/MevPreferenceContext';
import { useWallet } from '@/src/hooks/useWallet';
import {
    getMevModeSupport,
    type MevModeSupport,
    type RelayAccountState,
} from '@/src/lib/swap/mev-mode';
import { isInAppSource } from '@/src/types/wallet';
import { offers, hasTaoAppRelay } from '@/src/backendless/features';

export interface PersonalRelay {
    readonly walletId: string;
    readonly address: string;
    readonly label: string;
}

export function useMevSetup(address: string | null): {
    personalRelay: PersonalRelay | null;
    support: MevModeSupport;
    /** Where the chosen relay account stands for `address` (see `RelayAccountState`). */
    relayAccount: RelayAccountState;
} {
    const { profile, capabilities } = useNetwork();
    const shieldPallet = offers(capabilities, 'mevShield');
    const hasRelay = hasTaoAppRelay(profile);
    const { wallets, activeWallet } = useWallet();
    const { preference } = useMevPreference();

    const personalRelay = useMemo(() => {
        const walletId = preference.personalRelayWalletId;
        if (!walletId) return null;
        const wallet = wallets.find(candidate => candidate.id === walletId);
        // Only an in-app account holds a key we can sign a wrapper with.
        if (!wallet || !isInAppSource(wallet.source)) return null;
        return { walletId, address: wallet.address, label: wallet.label };
    }, [preference.personalRelayWalletId, wallets]);

    const support = useMemo(
        () =>
            getMevModeSupport({
                signingProfile: getTransactionSigningProfile(activeWallet),
                shieldPallet,
                hasRelay,
                personalRelayAddress: personalRelay?.address ?? null,
                signerAddress: address,
            }),
        [shieldPallet, hasRelay, personalRelay, address, activeWallet?.source]
    );

    const relayAccount: RelayAccountState =
        personalRelay === null ? 'removed' : personalRelay.address === address ? 'self' : 'usable';

    return { personalRelay, support, relayAccount };
}
