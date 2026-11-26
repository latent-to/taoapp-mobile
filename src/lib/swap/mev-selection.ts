/**
 * What the user chose for MEV Shield, in words.
 *
 * The Settings door and the swap gear describe the arrangement as it was chosen — the
 * choice is what the user made and can change, and on every network we deploy to it is
 * also what runs. What a particular trade ends up using is stated where that trade is
 * reviewed, not here.
 *
 * Pure, and speaking `describeMevMode`'s dictionary, so one state never wears two words.
 */
import { describeMevMode } from './mev-mode';
import type { SwapMevPreference } from './preferences';

/** Who sends the encrypted swap, as chosen. */
export type RelaySelection =
    | { readonly kind: 'taoapp' }
    | { readonly kind: 'account'; readonly label: string }
    /** An account was chosen and is no longer one that can sign here. */
    | { readonly kind: 'removed' }
    /** Accounts have not loaded yet; nothing can be said about which one. */
    | { readonly kind: 'pending' };

export interface RelayCandidate {
    readonly id: string;
    readonly label: string;
    /** Only an account whose key is on this device can sign as a relay. */
    readonly canSign: boolean;
}

/**
 * The relay the preference names. `accounts` is null until the wallet list has loaded:
 * before then an account can look missing that is only not read yet.
 */
export function resolveRelaySelection(
    preference: Pick<SwapMevPreference, 'mode' | 'personalRelayWalletId'>,
    accounts: readonly RelayCandidate[] | null
): RelaySelection {
    if (preference.mode !== 'personal') return { kind: 'taoapp' };
    // A personal mode naming nobody cannot be reached from the controls, only from a
    // damaged record; it is still a relay account that is not there.
    if (preference.personalRelayWalletId === null) return { kind: 'removed' };
    if (accounts === null) return { kind: 'pending' };
    const chosen = accounts.find(account => account.id === preference.personalRelayWalletId);
    return chosen?.canSign ? { kind: 'account', label: chosen.label } : { kind: 'removed' };
}

/** The relay alone, for the row that opens the choice. */
export function describeRelaySelection(selection: RelaySelection): string {
    switch (selection.kind) {
        case 'taoapp':
            return 'TAOApp relay';
        case 'account':
            return selection.label;
        case 'removed':
            return 'Account removed';
        case 'pending':
            return 'Your relay account';
    }
}

/** The whole arrangement, for the Settings door. */
export function describeMevSelection(
    preference: Pick<SwapMevPreference, 'enabled' | 'mode'>,
    relay: RelaySelection
): string {
    if (!preference.enabled) return describeMevMode('off');
    if (preference.mode !== 'personal') return describeMevMode(preference.mode);
    switch (relay.kind) {
        case 'account':
            return `On · via ${relay.label}`;
        case 'removed':
            return 'On · relay account removed';
        default:
            return describeMevMode('personal');
    }
}

/**
 * The relay switch, for every place that shows it (Settings and the swap's gear). Off is
 * a direct send — the trading account signs both extrinsics, no third party. On goes back
 * to the relay last chosen: the user's account if one is named, else the TAOApp relay.
 */
export function withRelayEnabled<
    T extends Pick<SwapMevPreference, 'mode' | 'personalRelayWalletId'>,
>(preference: T, enabled: boolean): T {
    return {
        ...preference,
        mode: !enabled ? 'direct' : preference.personalRelayWalletId ? 'personal' : 'external',
    };
}

/** The label of that switch, shared by both hosts so it never reads two ways. */
export const RELAY_TOGGLE_LABEL = 'Use relay';
