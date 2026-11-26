/**
 * Claim Root: the root dividends a coldkey can redeem from the validators' baskets, and
 * the two ways to redeem them.
 *
 * Root dividends are not paid out as they accrue. Each root validator's share of them
 * buys into that validator's basket (a fund of subnet alpha held by one escrow account),
 * and a staker's claim sells their slice of the fund back to TAO and **restakes it on
 * root** for the same validator — nothing lands on the free balance. There is no
 * automatic claim.
 *
 * What a claim would pay right now comes from the runtime's own claim preview
 * (`BetaBasketRuntimeApi::get_root_basket_claim_previews`, API v5): it flushes queued
 * deposits and applies the dust rules under a rolled-back transaction, so `redeemable`
 * is what the claim compares against the threshold and `forfeited` is what it leaves
 * behind. The plain `betaBasket_*` views overstate both — they are not used.
 *
 * Two calls redeem: `claim_root_with_hotkey` (one validator) and the coldkey-wide
 * `claim_root`. The runtime admits each only while the work it would walk — the hotkeys
 * plus their funds' raw escrow rows, and the deposits queued to flush first — stays
 * within a fixed budget (130 units for one validator on every network, 256 for all), and
 * it keeps the full fee when it refuses. Both budgets are counted here before a button is
 * offered. `batch_all` of single claims does not fit one transaction's weight, so it is
 * never used. Everything that sizes or compares an amount is bigint rao.
 */
import { u8aConcat, u8aToHex } from '@polkadot/util';
import { blake2AsU8a, decodeAddress, encodeAddress, xxhashAsU8a } from '@polkadot/util-crypto';
import {
    decodeU64Le,
    decodeVecAccountId32,
    hexToBytes,
    readCompactLength,
} from '@/src/lib/my-validators';
import type { TransactionMethod } from '@/src/types/wallet';
import type { IssueLine } from '@/src/lib/signing-slider';

// ---------------------------------------------------------------------------
// Chain constants (subtensor v486, the runtime of Finney and testnet).
// ---------------------------------------------------------------------------

/** blake2_64("BetaBasketRuntimeApi") — its id in `state_getRuntimeVersion().apis`. */
export const BETA_BASKET_API_ID = '0x43580abff6baab45';
/** The claim preview arrived in version 5 of the API. */
export const BETA_BASKET_PREVIEW_API_VERSION = 5;
export const CLAIM_PREVIEWS_RUNTIME_METHOD = 'BetaBasketRuntimeApi_get_root_basket_claim_previews';
/** `DefaultMinRootClaimAmount`: the threshold while `RootClaimableThreshold[0]` is unset. */
export const DEFAULT_CLAIM_THRESHOLD_RAO = 500_000n;
/** `MAX_ROOT_CLAIM_WORK` (lib.rs): the coldkey-wide claim's admission budget. */
export const MAX_ROOT_CLAIM_WORK = 256;
/**
 * `MAX_ROOT_CLAIM_HOTKEY_WORK` (lib.rs): one validator plus its fund's rows, the same on
 * every network (`root_claim_hotkey_declared_work`). The chain pins it at no less than
 * `SubnetLimit + 2` — one row per subnet, the root slot and the hotkey — so a full fund
 * always fits while the subnet limit does.
 */
export const MAX_ROOT_CLAIM_HOTKEY_WORK = 130;
/** `DefaultSubnetLimit` (lib.rs): the subnet limit while `SubnetLimit` is unset. */
export const DEFAULT_SUBNET_LIMIT = 128;
/** `MAX_BASKET_FLUSH_ROWS` (basket_flush.rs): `2 * MAX_BASKET_ROWS`, rows queued to flush. */
export const MAX_BASKET_FLUSH_ROWS = 512;
/**
 * Room kept under the budget for rows a fund may gain between this read and the block
 * that includes the claim — a refused claim still pays its full fee.
 */
export const ADMISSION_MARGIN = 8;
/** Swap-credit keys read per page. */
const SWAP_CREDITS_PAGE = 256;
/** Staking hotkeys whose rows are counted in parallel at a time. */
const ADMISSION_READ_CHUNK = 8;

/**
 * The escrow account every basket holding sits under:
 * `PalletId(*b"subtensr").into_sub_account_truncating(b"beta/esc")` — `modl`, the pallet
 * id and the sub-id, zero-padded to 32 bytes (5EYCAe5jLQhn6ofDSwHx3AZmsZPVFHnKpstqap4vqwDWtp7s).
 */
export const BETA_ESCROW_ACCOUNT: Uint8Array = (() => {
    const bytes = new Uint8Array(32);
    bytes.set(new TextEncoder().encode('modlsubtensrbeta/esc'));
    return bytes;
})();

// ---------------------------------------------------------------------------
// Storage keys. Hashers mirror the pallet declarations:
// Alpha / AlphaV2: NMap<(Blake2_128Concat hot, Blake2_128Concat cold, Identity netuid)>
// PendingBasketDeposits, DeferredBasketRates: DoubleMap<Blake2_128Concat hot, Identity netuid>
// StakingHotkeys: Map<Blake2_128Concat coldkey> -> Vec<AccountId32>
// RootClaimableThreshold: Map<Blake2_128Concat netuid> -> I96F32
// HotkeySwapBasketCredits: DoubleMap of coldkey and hotkey (both Blake2_128Concat) -> ()
// SubnetLimit: Value -> u16
// ---------------------------------------------------------------------------

const itemPrefix = (item: string) =>
    u8aConcat(xxhashAsU8a('SubtensorModule', 128), xxhashAsU8a(item, 128));
const blake2Concat = (bytes: Uint8Array) => u8aConcat(blake2AsU8a(bytes, 128), bytes);

export const rootClaimKeys = {
    /** Every escrow row a validator's fund holds in one of the two share maps. */
    escrowRowsPrefix: (item: 'Alpha' | 'AlphaV2', hotkey: Uint8Array) =>
        u8aToHex(
            u8aConcat(itemPrefix(item), blake2Concat(hotkey), blake2Concat(BETA_ESCROW_ACCOUNT))
        ),
    pendingDepositsPrefix: (hotkey: Uint8Array) =>
        u8aToHex(u8aConcat(itemPrefix('PendingBasketDeposits'), blake2Concat(hotkey))),
    /** The fund's snapshotted dividends, one row per subnet (same layout as the queue). */
    deferredRatesPrefix: (hotkey: Uint8Array) =>
        u8aToHex(u8aConcat(itemPrefix('DeferredBasketRates'), blake2Concat(hotkey))),
    stakingHotkeys: (coldkey: Uint8Array) =>
        u8aToHex(u8aConcat(itemPrefix('StakingHotkeys'), blake2Concat(coldkey))),
    rootClaimableThreshold: () =>
        u8aToHex(u8aConcat(itemPrefix('RootClaimableThreshold'), blake2Concat(new Uint8Array(2)))),
    subnetLimit: () => u8aToHex(itemPrefix('SubnetLimit')),
    /**
     * Validators a coldkey keeps a claim on after a hotkey swap left its stake behind. They
     * need not be in `StakingHotkeys`, and `claim_root` walks them all the same.
     */
    swapCreditsPrefix: (coldkey: Uint8Array) =>
        u8aToHex(u8aConcat(itemPrefix('HotkeySwapBasketCredits'), blake2Concat(coldkey))),
    /** BasketClaimed: DoubleMap<Blake2_128Concat hot, Blake2_128Concat cold> -> i128. */
    basketClaimed: (hotkey: Uint8Array, coldkey: Uint8Array) =>
        u8aToHex(
            u8aConcat(itemPrefix('BasketClaimed'), blake2Concat(hotkey), blake2Concat(coldkey))
        ),
    /** The coldkey's root shares under a hotkey, in either share map (netuid 0, Identity). */
    rootShares: (item: 'Alpha' | 'AlphaV2', hotkey: Uint8Array, coldkey: Uint8Array) =>
        u8aToHex(
            u8aConcat(
                itemPrefix(item),
                blake2Concat(hotkey),
                blake2Concat(coldkey),
                new Uint8Array(2)
            )
        ),
};

// ---------------------------------------------------------------------------
// Decoding.
// ---------------------------------------------------------------------------

/** One validator's claim, as the runtime previews it. Rao travels as decimal strings. */
export interface ClaimPreview {
    readonly hotkey: string;
    /** Full entitlement before the dust rules. */
    readonly accruedRao: string;
    /** What the claim pays: the entitlement without the dust slices. */
    readonly redeemableRao: string;
    /** Estimated value of the dust slices the claim leaves in the fund. */
    readonly forfeitedRao: string;
    /** Fund rows the claim scans after consolidation. */
    readonly rows: number;
    readonly dustRows: number;
}

const PREVIEW_BYTES = 84;
const decodeU32Le = (bytes: Uint8Array, offset: number) =>
    (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>>
    0;

/**
 * `Vec<BasketClaimPreview>`: `hotkey[32] | owed_shares u64 | accrued u64 | redeemable u64
 * | forfeited u64 | rows u32 | rows_to_sell u32 | dust_rows u32 | swept u32 |
 * flushed_credits u32`. A length that does not account for every byte throws — a layout
 * change must not be read as figures.
 */
export function decodeClaimPreviews(hex: string): ClaimPreview[] {
    const bytes = hexToBytes(hex);
    const [count, start] = readCompactLength(bytes, 0);
    if (start + count * PREVIEW_BYTES !== bytes.length) {
        throw new Error('root-claim: claim preview does not match the expected layout');
    }
    const out: ClaimPreview[] = [];
    for (let i = 0; i < count; i++) {
        const o = start + i * PREVIEW_BYTES;
        out.push({
            hotkey: encodeAddress(bytes.slice(o, o + 32), 42),
            accruedRao: decodeU64Le(bytes, o + 40).toString(),
            redeemableRao: decodeU64Le(bytes, o + 48).toString(),
            forfeitedRao: decodeU64Le(bytes, o + 56).toString(),
            rows: decodeU32Le(bytes, o + 64),
            dustRows: decodeU32Le(bytes, o + 72),
        });
    }
    return out;
}

/**
 * `RootClaimableThreshold[0]` is an I96F32 — 16 bytes of a fixed-point number with 32
 * fractional bits. Rounded UP to whole rao, as a threshold is: an amount that clears the
 * rounded figure clears the chain's own; the default when the value is unset.
 */
export function decodeClaimThreshold(hex: string | null): bigint {
    if (hex === null) return DEFAULT_CLAIM_THRESHOLD_RAO;
    const bytes = hexToBytes(hex);
    if (bytes.length !== 16) throw new Error('root-claim: unexpected threshold encoding');
    let bits = 0n;
    for (let i = 15; i >= 0; i--) bits = (bits << 8n) | BigInt(bytes[i]);
    if (bits >> 127n) bits -= 1n << 128n;
    if (bits <= 0n) return 0n;
    const whole = bits >> 32n;
    return (bits & 0xffffffffn) === 0n ? whole : whole + 1n;
}

/** `SubnetLimit`, a little-endian u16; the default when the value is unset. */
export function decodeSubnetLimit(hex: string | null): number {
    if (hex === null) return DEFAULT_SUBNET_LIMIT;
    const bytes = hexToBytes(hex);
    if (bytes.length !== 2) throw new Error('root-claim: unexpected subnet limit encoding');
    return bytes[0] | (bytes[1] << 8);
}

/** Whether the runtime answers claim previews: `BetaBasketRuntimeApi` at version 5 or later. */
export function basketPreviewSupported(apis: ReadonlyArray<readonly [string, number]>): boolean {
    return apis.some(
        ([id, version]) =>
            id.toLowerCase() === BETA_BASKET_API_ID && version >= BETA_BASKET_PREVIEW_API_VERSION
    );
}

// ---------------------------------------------------------------------------
// Calls.
// ---------------------------------------------------------------------------

/** Redeems one validator's basket slice for the signing coldkey. */
export function buildClaimRootWithHotkeyMethod(hotkey: string): TransactionMethod {
    return {
        moduleName: 'SubtensorModule',
        callName: 'claim_root_with_hotkey',
        args: { hotkey: u8aToHex(decodeAddress(hotkey)) },
    };
}

/**
 * Redeems every basket at once. `subnets` is ignored by the runtime and kept only so old
 * call data decodes; the web sends it empty too.
 */
export function buildClaimRootAllMethod(): TransactionMethod {
    return {
        moduleName: 'SubtensorModule',
        callName: 'claim_root',
        args: { subnets: [] },
    };
}

// ---------------------------------------------------------------------------
// Decisions.
// ---------------------------------------------------------------------------

export type ClaimRowState = 'claimable' | 'claimable-fee-warning' | 'below-threshold' | 'too-heavy';

export interface WalkedHotkey {
    readonly hotkey: string;
    /** Raw escrow keys under the hotkey in `Alpha` plus `AlphaV2`. */
    readonly rows: number;
    /** The part of `rows` in the retired `Alpha` map: nothing writes there, so it only shrinks. */
    readonly legacyRows: number;
    /** Queued basket deposits the claim would flush first. */
    readonly pending: number;
}

/**
 * The runtime's admission rule for one validator's claim (`claim_root_with_hotkey`): the
 * hotkey plus its fund's raw escrow rows within the budget, and its queued deposits within
 * the flush allowance.
 *
 * The rows are judged at the most the fund can hold by the block that includes the claim.
 * Each queued deposit may open a row and a validator's trade one more, but `AlphaV2` holds
 * at most one row per subnet plus the root slot (`SubnetLimit + 1`). Where that cap fits the
 * budget (Finney: 128 + 1 + 1 = 130) every fund is admitted, exactly as the chain promises;
 * where it does not (testnet), a fund near the budget is not offered.
 */
export function singleClaimAdmits(
    fund: Pick<WalkedHotkey, 'rows' | 'legacyRows' | 'pending'>,
    subnetLimit: number
): boolean {
    const cap = fund.legacyRows + subnetLimit + 1;
    const grown = fund.rows + fund.pending + 1;
    const worst = Math.max(fund.rows, Math.min(grown, cap));
    return (
        1 + worst <= MAX_ROOT_CLAIM_HOTKEY_WORK &&
        fund.pending <= MAX_BASKET_FLUSH_ROWS - ADMISSION_MARGIN
    );
}

/**
 * Two cases the chain charges for and does nothing: below the threshold it answers with a
 * silent no-op, and a fund too large to walk is refused outright. Those are the claims a
 * button is never offered for. The fee shown is the declared ceiling — the chain refunds
 * unused weight — so a fee at or above the amount is a warning, never a block.
 */
export function claimRowState(
    preview: Pick<ClaimPreview, 'redeemableRao'>,
    feeRao: bigint | null,
    thresholdRao: bigint,
    fund?: Pick<WalkedHotkey, 'rows' | 'legacyRows' | 'pending'>,
    /** The chain's `SubnetLimit`; its default when not given. */
    subnetLimit: number = DEFAULT_SUBNET_LIMIT
): ClaimRowState {
    const redeemable = BigInt(preview.redeemableRao);
    if (redeemable === 0n || redeemable < thresholdRao) return 'below-threshold';
    if (fund !== undefined && !singleClaimAdmits(fund, subnetLimit)) return 'too-heavy';
    if (feeRao !== null && redeemable <= feeRao) return 'claimable-fee-warning';
    return 'claimable';
}

/** Whether a row can be claimed on its own — its state, read as yes or no. */
export const isClaimable = (state: ClaimRowState) =>
    state === 'claimable' || state === 'claimable-fee-warning';

/**
 * Whether a coldkey-wide claim pays out from this validator: anything above the threshold,
 * a fund too large for a single claim included — `claim_root` walks it within its own
 * budget, which `claimAllAdmission` checks.
 */
export const paysOut = (state: ClaimRowState) => state !== 'below-threshold';

export interface ClaimAllAdmission {
    readonly fits: boolean;
    /** The budget units the claim would use, as far as they were counted. */
    readonly work: number;
}

/**
 * The runtime's admission rule for the coldkey-wide claim (`claim_root`), kept below the
 * budget by `ADMISSION_MARGIN`: no more than 256 staking hotkeys and swap credits read
 * together; every walked hotkey plus its fund's raw escrow rows within the budget; queued
 * deposits within the flush allowance. `walked` may be a superset of what the runtime
 * walks — counting more only ever hides the button, never offers a claim that would be
 * refused.
 */
export function claimAllAdmission(
    /** `StakingHotkeys` plus the swap credits the claim reads (`selection_scanned`). */
    selectionLen: number,
    walked: readonly WalkedHotkey[]
): ClaimAllAdmission {
    const budget = MAX_ROOT_CLAIM_WORK - ADMISSION_MARGIN;
    let work = walked.length;
    let pending = 0;
    for (const entry of walked) {
        work += entry.rows;
        pending += entry.pending;
    }
    return {
        fits:
            selectionLen <= MAX_ROOT_CLAIM_WORK &&
            work <= budget &&
            pending <= MAX_BASKET_FLUSH_ROWS - ADMISSION_MARGIN,
        work,
    };
}

/**
 * Whether the figures read again right before signing are worse than the ones on screen:
 * the payout down, or the forfeit up, by more than 1% (and a rao). Pool prices move every
 * block, so an exact match would stop nearly every claim; past 1%, the person signs what
 * they were shown or nothing.
 */
export function claimFiguresChanged(
    shown: Pick<ClaimPreview, 'redeemableRao' | 'forfeitedRao'>,
    fresh: Pick<ClaimPreview, 'redeemableRao' | 'forfeitedRao'> | undefined
): boolean {
    if (fresh === undefined) return true;
    const shownRedeemable = BigInt(shown.redeemableRao);
    const shownForfeited = BigInt(shown.forfeitedRao);
    const freshRedeemable = BigInt(fresh.redeemableRao);
    const freshForfeited = BigInt(fresh.forfeitedRao);
    const redeemableFloor = shownRedeemable - shownRedeemable / 100n - 1n;
    const forfeitedCeiling = shownForfeited + shownForfeited / 100n + 1n;
    return freshRedeemable < redeemableFloor || freshForfeited > forfeitedCeiling;
}

/**
 * The re-check right before signing, as one decision: stop when the claim is no longer
 * claimable, when the fee could not be read or came back higher than the one shown, or
 * when the payout or forfeit moved past the tolerance. A claim signs only what was seen.
 */
export function claimRecheckStops(check: {
    stillClaimable: boolean;
    shownFeeRao: bigint | null;
    freshFeeRao: bigint | null;
    shown: Pick<ClaimPreview, 'redeemableRao' | 'forfeitedRao'>;
    fresh: Pick<ClaimPreview, 'redeemableRao' | 'forfeitedRao'> | undefined;
}): boolean {
    if (!check.stillClaimable) return true;
    if (check.shownFeeRao === null || check.freshFeeRao === null) return true;
    if (check.freshFeeRao > check.shownFeeRao) return true;
    return claimFiguresChanged(check.shown, check.fresh);
}

// ---------------------------------------------------------------------------
// Selection. The chain redeems one validator (`claim_root_with_hotkey`) or every one
// (`claim_root`); two single claims in one `batch_all` pass a transaction's weight. So
// the page selects one validator or all of them — never a set in between.
// ---------------------------------------------------------------------------

/** What the page has chosen to claim. */
export type ClaimSelection =
    | { readonly kind: 'none' }
    | { readonly kind: 'one'; readonly hotkey: string }
    | { readonly kind: 'all' };

export const NO_CLAIM_SELECTION: ClaimSelection = { kind: 'none' };
export const ALL_CLAIM_SELECTION: ClaimSelection = { kind: 'all' };

/**
 * A selection as the page holds it. A validator that no longer pays (a refresh took it
 * below the threshold) is no longer selected: nothing could be claimed from it. With a
 * single validator that pays, choosing it and choosing all are one state — "all".
 */
export function normalizeClaimSelection(
    selection: ClaimSelection,
    payingHotkeys: readonly string[]
): ClaimSelection {
    if (selection.kind !== 'one') return selection;
    if (!payingHotkeys.includes(selection.hotkey)) return NO_CLAIM_SELECTION;
    return payingHotkeys.length === 1 ? ALL_CLAIM_SELECTION : selection;
}

/**
 * A row's tap: it becomes the one selected — or, when it is already the whole of the
 * selection, clears it.
 */
export function toggleClaimSelection(
    selection: ClaimSelection,
    hotkey: string,
    payingHotkeys: readonly string[]
): ClaimSelection {
    const current = normalizeClaimSelection(selection, payingHotkeys);
    const whole =
        (current.kind === 'one' && current.hotkey === hotkey) ||
        (current.kind === 'all' && payingHotkeys.length === 1 && payingHotkeys[0] === hotkey);
    return whole ? NO_CLAIM_SELECTION : { kind: 'one', hotkey };
}

/** Whether a row shows as selected: a validator that pays, under "all" or as the one. */
export function claimRowSelected(
    selection: ClaimSelection,
    hotkey: string,
    state: ClaimRowState
): boolean {
    if (!paysOut(state)) return false;
    return selection.kind === 'all' || (selection.kind === 'one' && selection.hotkey === hotkey);
}

/**
 * What a selection signs, or why it signs nothing:
 * - `idle`: nothing is selected;
 * - `blocked`: something is selected that no call can carry;
 * - `one` / `all`: the call, ready to price and sign.
 */
export type ClaimSelectionVerdict =
    | { readonly kind: 'idle'; readonly label: string }
    | { readonly kind: 'blocked'; readonly label: string }
    | { readonly kind: 'one'; readonly hotkey: string; readonly method: TransactionMethod }
    | { readonly kind: 'all'; readonly method: TransactionMethod };

/**
 * The claim slider's issue (`signingSlider`): an account with no key here, an empty selection
 * (a to-do), one no call can carry (a blocker), the fee on its way (a wait) or unreadable (a
 * blocker whose cure is reading it again). Null once the claim can be signed.
 */
export function claimSliderIssue(input: {
    /** What an account that cannot sign here is called; null when it can. */
    readonly cannotSign: string | null;
    readonly verdict: ClaimSelectionVerdict;
    readonly feePending: boolean;
    readonly feeFailed: boolean;
    readonly retryFee: () => void;
}): IssueLine | null {
    if (input.cannotSign !== null) return { word: input.cannotSign, cause: 'blocker' };
    if (input.verdict.kind === 'idle') return { word: input.verdict.label, cause: 'todo' };
    if (input.verdict.kind === 'blocked') return { word: input.verdict.label, cause: 'blocker' };
    if (input.feePending) return { word: 'Estimating the fee…', cause: 'wait' };
    if (input.feeFailed) {
        return {
            word: 'Fee unavailable',
            cause: 'blocker',
            remedy: { press: input.retryFee, hint: 'Tries again' },
        };
    }
    return null;
}

/** What the claim slider says once it can be slid. */
export function claimSlideWords(all: boolean): { slide: string; release: string } {
    return all
        ? { slide: 'Slide to claim all', release: 'Release to claim all' }
        : { slide: 'Slide to claim', release: 'Release to claim' };
}

/**
 * Whether "all" is a claim the chain takes. One paying validator that a single claim
 * admits is its own claim; otherwise "all" is the coldkey-wide claim, offered only while
 * the chain would admit it.
 */
export function claimAllPossible(
    rows: ReadonlyArray<{ readonly state: ClaimRowState }>,
    claimAll: { readonly fits: boolean } | null
): boolean {
    const paying = rows.filter(row => paysOut(row.state));
    if (paying.length === 0) return false;
    if (paying.length === 1 && isClaimable(paying[0].state)) return true;
    return claimAll?.fits === true;
}

/**
 * What the page opens on: every paying validator when they can be claimed together;
 * otherwise the first — the largest payout — that can be claimed on its own.
 */
export function defaultClaimSelection(
    rows: ReadonlyArray<{ readonly hotkey: string; readonly state: ClaimRowState }>,
    claimAll: { readonly fits: boolean } | null
): ClaimSelection {
    if (claimAllPossible(rows, claimAll)) return ALL_CLAIM_SELECTION;
    const first = rows.find(row => isClaimable(row.state));
    return first ? { kind: 'one', hotkey: first.hotkey } : NO_CLAIM_SELECTION;
}

export const SELECT_ONE_OR_ALL_LABEL = 'Select one or all';
export const TOO_LARGE_ALONE_LABEL = 'Too large · claim all';
export const TOO_LARGE_NOW_LABEL = 'Too large to claim now';
export const TOO_MANY_AT_ONCE_LABEL = 'Too many for one claim';
export const NOTHING_TO_CLAIM_LABEL = 'Nothing to claim yet';

/** Under the name of a validator too large for a claim of its own: how it is claimed, if it can be. */
export const CLAIM_WITH_ALL_LABEL = 'Claim it with all';

export function tooHeavyRowLabel(claimAllPossible: boolean): string {
    return claimAllPossible ? CLAIM_WITH_ALL_LABEL : TOO_LARGE_NOW_LABEL;
}

/**
 * The call a selection stands for. A validator a single claim admits is claimed alone; a
 * fund too large for that is redeemed only by the coldkey-wide claim, while the chain
 * would admit it. "All" over one paying validator is whichever of the two takes it.
 */
export function resolveClaimSelection(
    selection: ClaimSelection,
    rows: ReadonlyArray<{ readonly hotkey: string; readonly state: ClaimRowState }>,
    claimAll: { readonly fits: boolean } | null
): ClaimSelectionVerdict {
    const paying = rows.filter(row => paysOut(row.state));
    const allFits = claimAll?.fits === true;
    const coldkeyWide: ClaimSelectionVerdict = { kind: 'all', method: buildClaimRootAllMethod() };
    // Nothing selected: what to do next, or that nothing pays yet.
    const idle: ClaimSelectionVerdict = {
        kind: 'idle',
        label: paying.length === 0 ? NOTHING_TO_CLAIM_LABEL : SELECT_ONE_OR_ALL_LABEL,
    };
    if (selection.kind === 'one') {
        const row = paying.find(entry => entry.hotkey === selection.hotkey);
        if (!row) return idle;
        if (isClaimable(row.state)) {
            return {
                kind: 'one',
                hotkey: row.hotkey,
                method: buildClaimRootWithHotkeyMethod(row.hotkey),
            };
        }
        return { kind: 'blocked', label: allFits ? TOO_LARGE_ALONE_LABEL : TOO_LARGE_NOW_LABEL };
    }
    if (selection.kind === 'all' && paying.length > 0) {
        if (paying.length === 1 && isClaimable(paying[0].state)) {
            return {
                kind: 'one',
                hotkey: paying[0].hotkey,
                method: buildClaimRootWithHotkeyMethod(paying[0].hotkey),
            };
        }
        if (allFits) return coldkeyWide;
        return {
            kind: 'blocked',
            label: paying.length === 1 ? TOO_LARGE_NOW_LABEL : TOO_MANY_AT_ONCE_LABEL,
        };
    }
    return idle;
}

/** Totals over a set of previews: what "Claim all" pays and leaves behind. */
export function sumPreviews(previews: readonly ClaimPreview[]): {
    redeemableRao: string;
    forfeitedRao: string;
} {
    let redeemable = 0n;
    let forfeited = 0n;
    for (const preview of previews) {
        redeemable += BigInt(preview.redeemableRao);
        forfeited += BigInt(preview.forfeitedRao);
    }
    return { redeemableRao: redeemable.toString(), forfeitedRao: forfeited.toString() };
}

// ---------------------------------------------------------------------------
// Assembly.
// ---------------------------------------------------------------------------

export type RootClaimSnapshot =
    | { readonly kind: 'unsupported'; readonly coldkey: string }
    | {
          readonly kind: 'ready';
          readonly coldkey: string;
          readonly thresholdRao: string;
          /** Declared fee of one claim, rao; null when the estimate failed. */
          readonly claimFeeRao: string | null;
          readonly previews: readonly ClaimPreview[];
          /** Raw fund size and queued deposits of every previewed validator. */
          readonly funds: readonly WalkedHotkey[];
          /** This chain's `SubnetLimit`: how many rows a fund can grow to before a claim lands. */
          readonly subnetLimit: number;
          /**
           * Read when "all" can differ from one claim: two or more validators pay, or the
           * only one that pays is too large to claim alone. Null otherwise.
           */
          readonly claimAll: {
              readonly fits: boolean;
              readonly work: number;
              readonly feeRao: string | null;
          } | null;
      };

/** The chain reads the snapshot is assembled from; the WS client provides them. */
export interface RootClaimChainReader {
    getRuntimeApis(): Promise<ReadonlyArray<readonly [string, number]>>;
    hasCall(name: string): Promise<boolean>;
    callRuntime(method: string, argsHex: string): Promise<string>;
    getStorageRaw(keyHex: string): Promise<string | null>;
    /** state_queryStorageAt over many keys, at the reader's block; missing keys are null. */
    getStorageBatch(keysHex: string[]): Promise<Map<string, string | null>>;
    /** How many keys sit under a prefix (paged by the reader). */
    countKeys(prefixHex: string): Promise<number>;
    /** state_getKeysPaged at the reader's block: up to `count` keys after `startKey`. */
    getStorageKeysPaged(prefixHex: string, count: number, startKey: string): Promise<string[]>;
    /** The declared fee of a call signed by `signer`; null when it cannot be estimated. */
    estimateFee(signer: string, method: TransactionMethod): Promise<bigint | null>;
}

/** One fund's raw escrow rows (both share maps) and its queued deposits. */
async function countFund(
    reader: Pick<RootClaimChainReader, 'countKeys'>,
    hotkey: Uint8Array
): Promise<WalkedHotkey> {
    const [alpha, alphaV2, pending] = await Promise.all([
        reader.countKeys(rootClaimKeys.escrowRowsPrefix('Alpha', hotkey)),
        reader.countKeys(rootClaimKeys.escrowRowsPrefix('AlphaV2', hotkey)),
        reader.countKeys(rootClaimKeys.pendingDepositsPrefix(hotkey)),
    ]);
    return { hotkey: encodeAddress(hotkey, 42), rows: alpha + alphaV2, legacyRows: alpha, pending };
}

/** The chain's `SubnetLimit`, which bounds how many rows any fund can hold. */
async function readSubnetLimit(reader: Pick<RootClaimChainReader, 'getStorageRaw'>) {
    return decodeSubnetLimit(await reader.getStorageRaw(rootClaimKeys.subnetLimit()));
}

/**
 * The first `limit` of the coldkey's swap credits, in storage order — the ones the
 * runtime's `iter_key_prefix(coldkey).take(limit)` reads. A key not of the map's shape
 * throws: a hotkey read from the wrong bytes must not be counted.
 */
async function readSwapCredits(
    reader: Pick<RootClaimChainReader, 'getStorageKeysPaged'>,
    coldkey: Uint8Array,
    limit: number
): Promise<Uint8Array[]> {
    const prefix = rootClaimKeys.swapCreditsPrefix(coldkey);
    // The prefix, then blake2_128 of the hotkey and the hotkey itself.
    const keyLength = prefix.length + 2 * (16 + 32);
    const credits: Uint8Array[] = [];
    let cursor: string = prefix;
    while (credits.length < limit) {
        const count = Math.min(SWAP_CREDITS_PAGE, limit - credits.length);
        const page = await reader.getStorageKeysPaged(prefix, count, cursor);
        for (const key of page) {
            if (!key.startsWith(prefix) || key.length !== keyLength || key <= cursor) {
                throw new Error('root-claim: unexpected swap credit key');
            }
            credits.push(hexToBytes(key).slice(-32));
            cursor = key;
        }
        if (page.length < count) break;
    }
    return credits.slice(0, limit);
}

/** A stored value that is present and not all zero bytes. */
const holdsSomething = (hex: string | null) => hex !== null && hexToBytes(hex).some(b => b !== 0);

/**
 * Which of these hotkeys `claim_root` walks for the coldkey — the runtime's
 * `root_claim_hotkeys`: root stake under it, or a negative `BasketClaimed` watermark
 * (shares still to redeem). Root stake is read as any non-zero root share row, a superset
 * of a non-zero stake, so this can only include more hotkeys than the runtime walks.
 * One batched read for all of them, at the reader's block.
 */
async function readWalkedHotkeys(
    reader: Pick<RootClaimChainReader, 'getStorageBatch'>,
    coldkey: Uint8Array,
    hotkeys: readonly Uint8Array[]
): Promise<Set<string>> {
    const keysOf = hotkeys.map(hotkey => ({
        hotkey,
        claimed: rootClaimKeys.basketClaimed(hotkey, coldkey),
        alpha: rootClaimKeys.rootShares('Alpha', hotkey, coldkey),
        alphaV2: rootClaimKeys.rootShares('AlphaV2', hotkey, coldkey),
    }));
    const values =
        keysOf.length === 0
            ? new Map<string, string | null>()
            : await reader.getStorageBatch(
                  keysOf.flatMap(entry => [entry.claimed, entry.alpha, entry.alphaV2])
              );
    const walked = new Set<string>();
    for (const entry of keysOf) {
        const claimed = values.get(entry.claimed) ?? null;
        let owes = false;
        if (claimed !== null) {
            const bytes = hexToBytes(claimed);
            if (bytes.length !== 16) {
                throw new Error('root-claim: unexpected BasketClaimed encoding');
            }
            // i128, little-endian: the sign is the top bit of the last byte.
            owes = (bytes[15] & 0x80) !== 0;
        }
        if (
            owes ||
            holdsSomething(values.get(entry.alpha) ?? null) ||
            holdsSomething(values.get(entry.alphaV2) ?? null)
        ) {
            walked.add(encodeAddress(entry.hotkey, 42));
        }
    }
    return walked;
}

/**
 * Counts what `claim_root` would walk — the hotkeys `readWalkedHotkeys` finds and the
 * coldkey's swap credits (`root_claim_hotkeys`), each with its fund — stopping as soon as
 * the budget is passed. Funds already counted for the rows are not read twice.
 */
async function readClaimAllAdmission(
    reader: Pick<
        RootClaimChainReader,
        'getStorageRaw' | 'getStorageBatch' | 'countKeys' | 'getStorageKeysPaged'
    >,
    coldkey: Uint8Array,
    known: readonly WalkedHotkey[],
    /**
     * The hotkeys instead of the stored list: a buy's list as it would become. `walked` is
     * the validator bought into — walked whatever the chain holds for it today.
     */
    projected?: {
        readonly hotkeys: readonly Uint8Array[];
        readonly length: number;
        readonly walked: Uint8Array;
    }
): Promise<ClaimAllAdmission> {
    let hotkeys: readonly Uint8Array[];
    let length: number;
    if (projected) {
        hotkeys = projected.hotkeys;
        length = projected.length;
    } else {
        const raw = await reader.getStorageRaw(rootClaimKeys.stakingHotkeys(coldkey));
        hotkeys = raw === null ? [] : decodeVecAccountId32(hexToBytes(raw));
        length = hotkeys.length;
    }
    if (length > MAX_ROOT_CLAIM_WORK) return { fits: false, work: length };
    // Credits are read one past what fits beside the list, as the runtime reads them, so an
    // overflow shows (`claim_root`: `selection_scanned <= MAX_ROOT_CLAIM_WORK`). Only what
    // `claim_root` walks is counted: a staking hotkey with neither root stake nor shares to
    // redeem is skipped by the runtime, however large its fund; a credit is walked whatever
    // the coldkey holds there.
    const [credits, walking] = await Promise.all([
        readSwapCredits(reader, coldkey, MAX_ROOT_CLAIM_WORK - length + 1),
        readWalkedHotkeys(reader, coldkey, hotkeys),
    ]);
    const selectionLen = length + credits.length;
    if (selectionLen > MAX_ROOT_CLAIM_WORK) return { fits: false, work: selectionLen };
    const counted = new Map(known.map(fund => [fund.hotkey, fund]));
    const walked: WalkedHotkey[] = [];
    if (projected) walking.add(encodeAddress(projected.walked, 42));
    for (const credit of credits) walking.add(encodeAddress(credit, 42));
    const seen = new Set<string>();
    const toCount = [...hotkeys, ...credits].filter(hotkey => {
        const address = encodeAddress(hotkey, 42);
        if (!walking.has(address) || seen.has(address)) return false;
        seen.add(address);
        return true;
    });
    // A few funds at a time: in parallel within a chunk, stopping between chunks as soon as
    // the budget is passed.
    for (let start = 0; start < toCount.length; start += ADMISSION_READ_CHUNK) {
        const chunk = toCount.slice(start, start + ADMISSION_READ_CHUNK);
        walked.push(
            ...(await Promise.all(
                chunk.map(
                    hotkey => counted.get(encodeAddress(hotkey, 42)) ?? countFund(reader, hotkey)
                )
            ))
        );
        const sofar = claimAllAdmission(selectionLen, walked);
        if (!sofar.fits) return sofar;
    }
    return claimAllAdmission(selectionLen, walked);
}

/** Whether a basket bought into now could be claimed back out of, and by which claim. */
export interface BuyExit {
    /** `claim_root_with_hotkey` would be admitted for this validator's fund. */
    readonly single: boolean;
    /** The coldkey-wide `claim_root` would still be admitted once this validator is added. */
    readonly claimAll: boolean;
    /** The coldkey-wide `claim_root` is admitted today, before the buy. */
    readonly claimAllNow: boolean;
    readonly stakingHotkeys: number;
    /** The validator is already in the coldkey's `StakingHotkeys`: a buy adds no entry. */
    readonly alreadyStaking: boolean;
}

/**
 * The exit a buy would leave behind, counted before it is signed: the fund's own rows for
 * a single claim, and every staking hotkey plus this one for the coldkey-wide claim (which
 * stops counting once it is past its budget — that much already answers "no").
 */
export async function readBuyExit(
    reader: Pick<
        RootClaimChainReader,
        'getStorageRaw' | 'getStorageBatch' | 'countKeys' | 'getStorageKeysPaged'
    >,
    coldkey: string,
    hotkey: string
): Promise<BuyExit> {
    const [target, subnetLimit] = await Promise.all([
        countFund(reader, decodeAddress(hotkey)),
        readSubnetLimit(reader),
    ]);
    const raw = await reader.getStorageRaw(rootClaimKeys.stakingHotkeys(decodeAddress(coldkey)));
    const hotkeys = raw === null ? [] : decodeVecAccountId32(hexToBytes(raw));
    const alreadyStaking = hotkeys.some(entry => encodeAddress(entry, 42) === target.hotkey);
    const others = hotkeys.filter(entry => encodeAddress(entry, 42) !== target.hotkey);
    const afterLength = hotkeys.length + (alreadyStaking ? 0 : 1);
    const all = await readClaimAllAdmission(reader, decodeAddress(coldkey), [target], {
        hotkeys: [...others, decodeAddress(hotkey)],
        length: afterLength,
        walked: decodeAddress(hotkey),
    });
    // A buy only adds work, so a claim that fits after it fits today; only when it will not
    // fit is today's answer read, to tell a buy that breaks Claim all from one that finds
    // it already broken.
    const now = all.fits
        ? all
        : await readClaimAllAdmission(reader, decodeAddress(coldkey), [target]);
    return {
        single: singleClaimAdmits(target, subnetLimit),
        claimAll: all.fits,
        claimAllNow: now.fits,
        stakingHotkeys: hotkeys.length,
        alreadyStaking,
    };
}

/**
 * Just the runtime's previews and the threshold — what a single-validator claim checks
 * again right before it is signed. Largest payout first: the claim most worth making
 * leads the page.
 */
export async function fetchClaimPreviews(
    reader: Pick<RootClaimChainReader, 'callRuntime' | 'getStorageRaw'>,
    coldkey: string
): Promise<{ previews: ClaimPreview[]; thresholdRao: bigint }> {
    const [previewHex, thresholdHex] = await Promise.all([
        reader.callRuntime(CLAIM_PREVIEWS_RUNTIME_METHOD, u8aToHex(decodeAddress(coldkey))),
        reader.getStorageRaw(rootClaimKeys.rootClaimableThreshold()),
    ]);
    const previews = decodeClaimPreviews(previewHex).sort((a, b) => {
        const difference = BigInt(b.redeemableRao) - BigInt(a.redeemableRao);
        return difference > 0n ? 1 : difference < 0n ? -1 : 0;
    });
    return { previews, thresholdRao: decodeClaimThreshold(thresholdHex) };
}

/** What a coldkey's baskets are worth: what claiming every one of them would pay. */
export interface BasketValue {
    /** Sum of every preview's `redeemable`: dust excluded, rounded down by the runtime. */
    readonly redeemableRao: bigint;
    /** Validators whose basket pays something. */
    readonly validators: number;
}

/**
 * The baskets as a holding, for the wallet's totals: one preview call, no fund scans and no
 * fee estimate, so nothing unrelated to the value can fail it. A runtime without previews
 * has no baskets to hold — zero, not unknown. Every amount is what a claim pays (dust
 * excluded, floored), never the threshold-filtered figure: below the threshold a slice is
 * still held. A fund the runtime cannot value is left out of its answer, so the figure can
 * only understate.
 */
export async function fetchBasketValue(
    reader: Pick<RootClaimChainReader, 'getRuntimeApis' | 'callRuntime'>,
    coldkey: string
): Promise<BasketValue> {
    if (!basketPreviewSupported(await reader.getRuntimeApis())) {
        return { redeemableRao: 0n, validators: 0 };
    }
    const previews = decodeClaimPreviews(
        await reader.callRuntime(CLAIM_PREVIEWS_RUNTIME_METHOD, u8aToHex(decodeAddress(coldkey)))
    );
    let redeemableRao = 0n;
    let validators = 0;
    for (const preview of previews) {
        const rao = BigInt(preview.redeemableRao);
        if (rao <= 0n) continue;
        redeemableRao += rao;
        validators += 1;
    }
    return { redeemableRao, validators };
}

/** What one validator's claim is checked against right before it is signed. */
export interface ClaimCheck {
    readonly preview: ClaimPreview | undefined;
    readonly thresholdRao: bigint;
    readonly fund: WalkedHotkey;
    readonly feeRao: bigint;
    /** The `SubnetLimit` the fund was judged against. */
    readonly subnetLimit: number;
}

/**
 * Everything a single claim depends on, read again: its preview, the threshold, its
 * fund's admission count and the fee. Strict — a fee that cannot be estimated throws,
 * so a claim is never signed against a fee nobody saw.
 */
export async function fetchClaimCheck(
    reader: RootClaimChainReader,
    coldkey: string,
    hotkey: string
): Promise<ClaimCheck> {
    const [{ previews, thresholdRao }, fund, subnetLimit, feeRao] = await Promise.all([
        fetchClaimPreviews(reader, coldkey),
        countFund(reader, decodeAddress(hotkey)),
        readSubnetLimit(reader),
        reader.estimateFee(coldkey, buildClaimRootWithHotkeyMethod(hotkey)),
    ]);
    if (feeRao === null) throw new Error('Could not estimate the claim fee');
    return {
        preview: previews.find(preview => preview.hotkey === hotkey),
        thresholdRao,
        fund,
        feeRao,
        subnetLimit,
    };
}

/**
 * One full read. A runtime without the preview, or without the single-validator claim,
 * reads as `unsupported`; any read that fails throws, so a dropped connection is a
 * Retry and never "not available on this network".
 */
export async function fetchRootClaimSnapshot(
    reader: RootClaimChainReader,
    coldkey: string
): Promise<RootClaimSnapshot> {
    const [apis, hasSingleClaim] = await Promise.all([
        reader.getRuntimeApis(),
        reader.hasCall('SubtensorModule.claim_root_with_hotkey'),
    ]);
    if (!basketPreviewSupported(apis) || !hasSingleClaim) return { kind: 'unsupported', coldkey };

    const coldkeyBytes = decodeAddress(coldkey);
    const [{ previews, thresholdRao }, subnetLimit] = await Promise.all([
        fetchClaimPreviews(reader, coldkey),
        readSubnetLimit(reader),
    ]);
    // Every previewed fund is sized now: a row whose claim the chain would refuse for its
    // size is never offered, and Claim all reuses the counts.
    const [funds, claimFee] = await Promise.all([
        Promise.all(previews.map(preview => countFund(reader, decodeAddress(preview.hotkey)))),
        previews.length > 0
            ? reader.estimateFee(coldkey, buildClaimRootWithHotkeyMethod(previews[0].hotkey))
            : Promise.resolve(null),
    ]);
    // A page that offers a claim shows its fee; one that cannot read it is a Retry.
    if (previews.length > 0 && claimFee === null) {
        throw new Error('Could not estimate the claim fee');
    }

    const states = previews.map((preview, index) =>
        claimRowState(preview, claimFee, thresholdRao, funds[index], subnetLimit)
    );
    const paying = states.filter(paysOut);
    let claimAll: Extract<RootClaimSnapshot, { kind: 'ready' }>['claimAll'] = null;
    // "All" is its own claim when several pay, or when the one that pays is too large for a
    // single claim — `claim_root` walks it within its own, larger budget.
    if (paying.length >= 2 || (paying.length === 1 && !isClaimable(paying[0]))) {
        const admission = await readClaimAllAdmission(reader, coldkeyBytes, funds);
        const feeRao = admission.fits
            ? await reader.estimateFee(coldkey, buildClaimRootAllMethod())
            : null;
        if (admission.fits && feeRao === null) {
            throw new Error('Could not estimate the claim fee');
        }
        claimAll = {
            fits: admission.fits,
            work: admission.work,
            feeRao: feeRao === null ? null : feeRao.toString(),
        };
    }

    return {
        kind: 'ready',
        coldkey,
        thresholdRao: thresholdRao.toString(),
        claimFeeRao: claimFee === null ? null : claimFee.toString(),
        previews,
        funds,
        subnetLimit,
        claimAll,
    };
}

const isDecimal = (value: unknown): value is string =>
    typeof value === 'string' && /^\d+$/.test(value);
const isCount = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0;

function isClaimPreview(value: unknown): value is ClaimPreview {
    if (typeof value !== 'object' || value === null) return false;
    const v = value as Record<string, unknown>;
    return (
        typeof v.hotkey === 'string' &&
        isDecimal(v.accruedRao) &&
        isDecimal(v.redeemableRao) &&
        isDecimal(v.forfeitedRao) &&
        isCount(v.rows) &&
        isCount(v.dustRows)
    );
}

function isFund(value: unknown): value is WalkedHotkey {
    if (typeof value !== 'object' || value === null) return false;
    const v = value as Record<string, unknown>;
    return (
        typeof v.hotkey === 'string' &&
        isCount(v.rows) &&
        isCount(v.legacyRows) &&
        (v.legacyRows as number) <= (v.rows as number) &&
        isCount(v.pending)
    );
}

export function isRootClaimSnapshot(value: unknown): value is RootClaimSnapshot {
    if (typeof value !== 'object' || value === null) return false;
    const v = value as Record<string, unknown>;
    if (typeof v.coldkey !== 'string') return false;
    if (v.kind === 'unsupported') return true;
    if (v.kind !== 'ready') return false;
    const claimAll = v.claimAll as Record<string, unknown> | null;
    return (
        isDecimal(v.thresholdRao) &&
        (v.claimFeeRao === null || isDecimal(v.claimFeeRao)) &&
        Array.isArray(v.previews) &&
        v.previews.every(isClaimPreview) &&
        Array.isArray(v.funds) &&
        v.funds.every(isFund) &&
        // One counted fund per previewed validator, as the snapshot is built.
        v.funds.length === v.previews.length &&
        isCount(v.subnetLimit) &&
        (claimAll === null ||
            (typeof claimAll === 'object' &&
                typeof claimAll.fits === 'boolean' &&
                isCount(claimAll.work) &&
                (claimAll.feeRao === null || isDecimal(claimAll.feeRao))))
    );
}
