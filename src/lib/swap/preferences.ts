/**
 * The swap preferences that outlive a session: slippage, and how a trade is protected.
 *
 * Slippage is one percentage, stored as the bare number.
 *
 * Both control levels read and write the same values: they are general preferences, set
 * once and applied to every new trade.
 */
import { DEFAULT_PROTECTED_MEV_MODE, PROTECTED_MEV_MODES, type ProtectedMevMode } from './mev-mode';
import { clampSlippagePercent, DEFAULT_SLIPPAGE_PERCENT } from './slippage';

export const SWAP_SLIPPAGE_KEY = 'swap_slippage_v3';

/** Anything unrecognised falls back to the default rather than throwing at startup. */
export function resolveStoredSlippage(raw: unknown): number {
    if (typeof raw !== 'number') return DEFAULT_SLIPPAGE_PERCENT;
    return clampSlippagePercent(raw) ?? DEFAULT_SLIPPAGE_PERCENT;
}

export const SWAP_MEV_KEY = 'swap_mev_v1';

/**
 * How the user wants their trades protected, and by whom.
 *
 * One nested decision, kept in one place: whether to shield at all, then whether a relay
 * sends it, then which relay. Split across screens, each one would be unreadable without
 * the others. The relay account is held by wallet id rather than address so
 * renaming or re-deriving it does not silently point the wrapper at nothing.
 */
export interface SwapMevPreference {
    /** The shield itself. Everything below only matters while this is on. */
    readonly enabled: boolean;
    readonly mode: ProtectedMevMode;
    readonly personalRelayWalletId: string | null;
}

export const DEFAULT_SWAP_MEV_PREFERENCE: SwapMevPreference = {
    enabled: true,
    mode: DEFAULT_PROTECTED_MEV_MODE,
    personalRelayWalletId: null,
};

export function parseStoredMevPreference(raw: unknown): SwapMevPreference | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const value = raw as { enabled?: unknown; mode?: unknown; personalRelayWalletId?: unknown };
    if (!PROTECTED_MEV_MODES.includes(value.mode as ProtectedMevMode)) return null;
    const walletId = value.personalRelayWalletId;
    return {
        // Absent from records that predate the on/off switch, all of which mean on.
        enabled: typeof value.enabled === 'boolean' ? value.enabled : true,
        mode: value.mode as ProtectedMevMode,
        personalRelayWalletId: typeof walletId === 'string' && walletId !== '' ? walletId : null,
    };
}

/** Anything unrecognised falls back to the default rather than throwing at startup. */
export function resolveStoredMevPreference(raw: unknown): SwapMevPreference {
    return parseStoredMevPreference(raw) ?? DEFAULT_SWAP_MEV_PREFERENCE;
}
