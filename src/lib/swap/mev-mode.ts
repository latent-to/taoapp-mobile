/**
 * How a swap reaches the chain, and which of those ways this network and account allow.
 *
 * A mode rather than a boolean: a boolean cannot say *how* a trade is protected, so the
 * review could say "MEV Shield: On" while the executor fell back to a plain submission
 * wherever we run no relay. With a mode, what is shown is what is signed.
 *
 * Every protected mode ends in the same extrinsic — `MevShield.submit_encrypted` — so all
 * three need the pallet. They differ only in who signs and pays for that wrapper.
 */

import type { AppMode } from '../app-mode';

export type SwapMevMode =
    /** Plain submission. The trade is visible in the mempool before it executes. */
    | 'off'
    /** A relay we operate signs and submits the wrapper; the user pays it a flat fee. */
    | 'external'
    /** The user signs the wrapper themselves: two signatures, two fees, nobody else involved. */
    | 'direct'
    /** A second account of the user's own signs the wrapper, and pays for it. */
    | 'personal';

/** The modes a preference can hold: "off" is a per-trade choice, not a stored taste. */
export type ProtectedMevMode = Exclude<SwapMevMode, 'off'>;

export const PROTECTED_MEV_MODES: readonly ProtectedMevMode[] = ['external', 'direct', 'personal'];

/**
 * Where we run a relay, the relay stays the default.
 *
 * Not for cost — measured on Finney at specVersion 448, the direct shield is the cheaper
 * of the two: 0.000355 τ against the relay's 0.000555 τ, because the relay's flat charge
 * and its fee transfer outweigh the wrapper's extra kilobyte.
 *
 * It stays the default because it is the path that has been carrying real trades, and a
 * default is not the place to change that. The extra signature costs an in-app account
 * nothing — its key is on the device, so one swipe still signs both — but a connected
 * external wallet has to be tapped twice, and both taps must land inside the shield key's
 * ~36 s life. Direct is offered to everyone and chosen deliberately.
 */
export const DEFAULT_PROTECTED_MEV_MODE: ProtectedMevMode = 'external';

export interface MevModeSupport {
    readonly ledger?: boolean;
    readonly external: boolean;
    readonly direct: boolean;
    readonly personal: boolean;
}

export interface MevModeSupportInput {
    readonly signingProfile?: 'standard' | 'ledger';
    /** The `MevShield` pallet is present. Without it no mode can encrypt anything. */
    readonly shieldPallet: boolean;
    /** A relay is described by this network's profile. */
    readonly hasRelay: boolean;
    /** The account configured to sign wrappers, if one is set and can sign. */
    readonly personalRelayAddress: string | null;
    /** Who signs the trade itself. */
    readonly signerAddress: string | null;
}

/**
 * The floor a personal relay account must hold to be worth offering — the extension's
 * constant, mirrored. Coarse on purpose: in the picker no transaction exists yet, so a
 * generous "enough for a wrapper fee" is all that can be said. The exact gate lives at
 * the swap CTA, where the real wrapper's fee is estimated against the live balance.
 */
export const MIN_RELAY_BALANCE_RAO = 100_000n;

export function getMevModeSupport(input: MevModeSupportInput): MevModeSupport {
    if (!input.shieldPallet) {
        return {
            external: false,
            direct: false,
            personal: false,
            ...(input.signingProfile === 'ledger' ? { ledger: true } : {}),
        };
    }
    return {
        external: input.hasRelay,
        // Offered to every account that can sign. A connected external wallet may well be
        // too slow to catch the block its key opens — the confirmation lives in another
        // app — but being slow now costs nothing: the wrapper is not sent once its block
        // has passed. That is a retry, not a loss, and not a reason to take the choice away.
        ledger: input.signingProfile === 'ledger',
        direct: input.signingProfile !== 'ledger',
        // A personal relay that IS the signer is not a second account at all — the same
        // trade signed the same way is `direct`, which coordinates both nonces on the one
        // account. Marking it unsupported here is what resolves that choice to direct,
        // so the review names the mode that actually executes.
        personal:
            input.personalRelayAddress !== null &&
            input.personalRelayAddress !== input.signerAddress,
    };
}

export function isMevModeSupported(mode: SwapMevMode, support: MevModeSupport): boolean {
    return mode === 'off' ? true : support[mode];
}

/**
 * The mode that will actually execute.
 *
 * A stored preference travels with the user across networks, so it will sometimes name a
 * mode this one cannot do. Falling back is safe only because the review screen states the
 * resolved mode rather than the stored one — the user is never told a mode they are not
 * getting. `direct` is the fallback because it needs nothing but the chain.
 */
export function resolveMevMode(preferred: ProtectedMevMode, support: MevModeSupport): SwapMevMode {
    if (isMevModeSupported(preferred, support)) return preferred;
    if (support.direct) return 'direct';
    if (support.external) return 'external';
    // Never falls back to a personal relay: that would quietly draw a second account of
    // theirs into the trade without them choosing it.
    return 'off';
}

/**
 * Where the chosen relay account stands, for a preference that names one.
 *
 * - `usable`: an account of the user's, able to sign, other than the one trading.
 * - `self`: the trading account itself — the same trade signed the same way is `direct`.
 * - `removed`: chosen once and gone, or no longer able to sign here.
 */
export type RelayAccountState = 'usable' | 'self' | 'removed';

/**
 * The mode the form is on before any money is checked: the stored taste, narrowed to what
 * this network, this account and this control level make of it.
 *
 * A relay account that is gone is where the levels differ. Advanced keeps today's rule —
 * the swap goes direct, which needs nothing but the chain. Simple carries on through the
 * TAOApp relay where there is one, which is how Simple sends every other swap; the stored
 * choice is left as it is, so the account is looked for again next time.
 */
export function resolvePreferredMevMode(args: {
    level: AppMode;
    enabled: boolean;
    preferred: ProtectedMevMode;
    support: MevModeSupport;
    relayAccount: RelayAccountState;
}): SwapMevMode {
    if (!args.enabled) return 'off';
    if (args.preferred === 'personal' && args.relayAccount === 'removed') {
        if (args.level === 'lite' && args.support.external) return 'external';
    }
    return resolveMevMode(args.preferred, args.support);
}

/** What is known about a personal relay's ability to pay for this trade's wrapper. */
export type RelayFunding =
    | { readonly status: 'checking' }
    /** Its balance or the wrapper's price could not be read. Unknown is not broke. */
    | { readonly status: 'unknown' }
    | { readonly status: 'known'; readonly balanceRao: bigint; readonly wrapperFeeRao: bigint };

/** Why a personal relay holds the trade back, if it does. */
export type RelayGate = 'none' | 'relay_checking' | 'relay_balance_unknown' | 'relay_unfunded';

/**
 * The trade's mode once the personal relay's money is known.
 *
 * The inner trade is signed before the wrapper is built, so a relay that cannot pay has to
 * be caught before the first signature. A relay known to be short: Simple sends this trade
 * through the TAOApp relay instead, Advanced stops and says so. A relay whose balance
 * cannot be read stops both — guessing either way would be wrong — until it is read again.
 * Nothing here writes the preference: the next trade, or a re-check, looks again.
 */
export function applyRelayFunding(args: {
    level: AppMode;
    /** The route's mode, after `resolveRouteMevMode`. Only `personal` has a relay to fund. */
    mode: SwapMevMode;
    support: MevModeSupport;
    funding: RelayFunding;
}): { mode: SwapMevMode; gate: RelayGate } {
    if (args.mode !== 'personal') return { mode: args.mode, gate: 'none' };
    if (args.funding.status === 'checking') return { mode: 'personal', gate: 'relay_checking' };
    if (args.funding.status === 'unknown') {
        return { mode: 'personal', gate: 'relay_balance_unknown' };
    }
    if (args.funding.balanceRao >= args.funding.wrapperFeeRao) {
        return { mode: 'personal', gate: 'none' };
    }
    if (args.level === 'lite' && args.support.external) return { mode: 'external', gate: 'none' };
    return { mode: 'personal', gate: 'relay_unfunded' };
}

/**
 * The mode this particular trade executes in.
 *
 * A route with no pool cannot be front-run, so shielding it buys nothing and is dropped.
 * Everything that costs or states money — the fee estimate, MAX, the CTA, the frozen
 * review — must read the trade's mode through here rather than the form's stored one, or
 * a Root stake gets priced for a wrapper it will never carry: the review says the shield
 * is off while the fee says otherwise, MAX holds back TAO that is free to spend, and a
 * stake that fits is refused as unaffordable.
 */
export function resolveRouteMevMode(mode: SwapMevMode, canMovePrice: boolean): SwapMevMode {
    return canMovePrice ? mode : 'off';
}

/**
 * The state's one name, everywhere it is written: the review line, the Advanced panel
 * and the Settings door all speak this dictionary, so the same state never wears two
 * words. Neutral and stateless — what stands, not what happened.
 */
export function describeMevMode(mode: SwapMevMode): string {
    switch (mode) {
        case 'off':
            return 'Off';
        case 'external':
            return 'On · TAOApp relay';
        case 'direct':
            return 'On · direct';
        case 'personal':
            return 'On · via your relay account';
    }
}
