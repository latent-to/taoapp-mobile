import type { SwapLockPlan } from './source-locks';
import type { SwapBatchEntry } from './positions';
/**
 * The frozen trade.
 *
 * Pressing the primary button the first time takes a copy of everything the trade
 * consists of. The second press signs that copy and nothing else, so the operation that
 * reaches the chain is demonstrably the one that was on screen. Any change to the form
 * invalidates it and sends the button back to its first state.
 */
import type { TaoNetworkRelay } from '@/src/config/tao-network';
import type { SwapFeeComponent } from './fee';
import { getSwapRouteCapabilities, type SwapRoute } from './route';
import { sidesEqual } from './sides';
import { LIMIT_PRICE_NONE } from './limit-price';
import { resolveRouteMevMode, type SwapMevMode } from './mev-mode';
import type { PriceImpact, SwapPriceRow } from './price-impact';
import type { SwapChainCall, SwapPersonalRelay, SwapSide, SwapSnapshot } from './types';

export interface BuildSnapshotInput {
    route: SwapRoute;
    source: SwapSide;
    dest: SwapSide;
    amountRao: bigint;
    actualTotalRao: bigint;
    outputRao: bigint | null;
    limitPriceRao: string | null;
    limitPriceUnit?: string;
    slippagePercent: number;
    sourceImpact?: PriceImpact | null;
    destImpact?: PriceImpact | null;
    /** The traded tokens' τ prices as the sheet showed them when the trade froze. */
    priceRows?: readonly SwapPriceRow[];
    /** Each alpha side's spot in τ rao per whole token at the freeze; null for a τ side. */
    sourcePriceRao?: bigint | null;
    destPriceRao?: bigint | null;
    allowPartial: boolean;
    mevMode: SwapMevMode;
    address: string;
    signingProfile?: 'standard' | 'ledger';
    walletId?: string;
    hotkey: string;
    destHotkey: string;
    batchEntries: readonly SwapBatchEntry[];
    lockPlan?: SwapLockPlan;
    fullExit?: boolean;
    feeRao: bigint | null;
    feeComponents?: readonly SwapFeeComponent[];
    feeKey?: string;
    /** The network's relay and the user's relay account, whichever this mode sends by. */
    relay?: TaoNetworkRelay | null;
    personalRelay?: SwapPersonalRelay | null;
    quoteKey: string;
    now?: number;
}

/**
 * Whether this trade can be partly filled.
 *
 * A full exit goes through `removeStakeFullLimit`, which has no partial-fill field at all,
 * and the route still reads as the partial call — so the answer cannot be read off the
 * preference alone. One rule, read by the snapshot that is signed and by the form that
 * describes the trade before there is one, so the two can never say different things.
 */
export function allowsPartialFill(args: {
    supportsAllowPartial: boolean;
    fullExit: boolean;
    chosen: boolean;
}): boolean {
    return args.supportsAllowPartial && !args.fullExit && args.chosen;
}

export function buildSwapSnapshot(input: BuildSnapshotInput): SwapSnapshot {
    const capabilities = getSwapRouteCapabilities(input.route);
    const mevMode = resolveRouteMevMode(input.mevMode, capabilities.canMovePrice);
    return {
        operation: input.route.operation,
        // Frozen with the rest of it, so signing does not have to consult a route that
        // may have moved on since the review was taken.
        route: input.route,
        source: input.source,
        dest: input.dest,
        amountRao: input.amountRao,
        actualTotalRao: input.actualTotalRao,
        outputRao: input.outputRao,
        // A route with no price guard must record the sentinel, not a stale number that
        // would read as protection it does not have.
        limitPriceRao: capabilities.supportsLimitPrice
            ? (input.limitPriceRao ?? LIMIT_PRICE_NONE)
            : LIMIT_PRICE_NONE,
        limitPriceUnit: input.limitPriceUnit ?? '',
        slippagePercent: input.slippagePercent,
        sourceImpact: input.sourceImpact ?? null,
        destImpact: input.destImpact ?? null,
        priceRows: (input.priceRows ?? []).map(row => ({ ...row })),
        sourcePriceRao: input.sourcePriceRao ?? null,
        destPriceRao: input.destPriceRao ?? null,
        allowPartial: allowsPartialFill({
            supportsAllowPartial: capabilities.supportsAllowPartial,
            fullExit: Boolean(input.fullExit),
            chosen: input.allowPartial,
        }),
        // Nothing to front-run without a pool, so shielding a Root trade only pays for
        // protection it cannot use. The same rule prices the fee and gates the CTA, so
        // what is signed, what is charged and what is shown cannot disagree.
        mevMode,
        address: input.address,
        signingProfile: input.signingProfile,
        walletId: input.walletId,
        hotkey: input.hotkey,
        destHotkey: input.destHotkey,
        batchEntries: input.batchEntries.map(entry => ({ ...entry })),
        lockPlan: input.lockPlan
            ? { ...input.lockPlan, positions: input.lockPlan.positions.map(p => ({ ...p })) }
            : undefined,
        fullExit: Boolean(input.fullExit),
        feeRao: input.feeRao,
        feeComponents: (input.feeComponents ?? []).map(part => ({ ...part })),
        feeKey: input.feeKey ?? '',
        // Only the courier this mode actually uses is part of the trade.
        relay: mevMode === 'external' && input.relay ? { ...input.relay } : null,
        personalRelay:
            mevMode === 'personal' && input.personalRelay
                ? { walletId: input.personalRelay.walletId, address: input.personalRelay.address }
                : null,
        quoteKey: input.quoteKey,
        takenAt: input.now ?? Date.now(),
    };
}

/** Same relay, same terms — compared by value, since the profile object is rebuilt freely. */
export function relaysEqual(left: TaoNetworkRelay | null, right: TaoNetworkRelay | null): boolean {
    if (left === null || right === null) return left === right;
    return (
        left.url === right.url &&
        left.feeRao === right.feeRao &&
        left.feeAddress === right.feeAddress
    );
}

function personalRelaysEqual(
    left: SwapPersonalRelay | null,
    right: SwapPersonalRelay | null
): boolean {
    if (left === null || right === null) return left === right;
    return left.walletId === right.walletId && left.address === right.address;
}

function feeComponentsEqual(
    left: readonly SwapFeeComponent[],
    right: readonly SwapFeeComponent[]
): boolean {
    if (left.length !== right.length) return false;
    return left.every(
        (part, index) =>
            part.kind === right[index].kind &&
            part.payer === right[index].payer &&
            part.amountRao === right[index].amountRao
    );
}

/**
 * Whether the courier on the settings now is the one the review was taken with.
 *
 * Checked at the moment of signing, against the live network relay and relay account: the
 * review refreezes on its own when they change, but a slide can land in between. A mismatch
 * means the trade on screen is not the one about to be signed, so nothing is signed.
 */
export function relayTermsMatch(
    snapshot: Pick<SwapSnapshot, 'mevMode' | 'relay' | 'personalRelay'>,
    live: { relay: TaoNetworkRelay | null; personalRelay: SwapPersonalRelay | null }
): boolean {
    if (snapshot.mevMode === 'external') return relaysEqual(snapshot.relay, live.relay);
    if (snapshot.mevMode === 'personal') {
        return personalRelaysEqual(snapshot.personalRelay, live.personalRelay);
    }
    return true;
}

/**
 * The same, for a trade signed through a route: a route carries it in the leaf's own envelope or
 * by the personal relay, never by the external relay, so only the personal relay it uses is
 * checked — a change of a relay it does not use stops nothing.
 */
export function routedRelayTermsMatch(
    snapshot: Pick<SwapSnapshot, 'personalRelay'>,
    envelope: { readonly kind: 'direct' | 'personal' } | null,
    live: { personalRelay: SwapPersonalRelay | null }
): boolean {
    return (
        envelope?.kind !== 'personal' ||
        personalRelaysEqual(snapshot.personalRelay, live.personalRelay)
    );
}

export interface SnapshotComparison {
    source: SwapSide;
    dest: SwapSide;
    amountRao: bigint;
    slippagePercent: number;
    limitPriceRao: string;
    allowPartial: boolean;
    mevMode: SwapMevMode;
    address: string;
    signingProfile?: 'standard' | 'ledger';
    walletId?: string;
    hotkey: string;
    destHotkey: string;
    quoteKey: string;
    /**
     * What will actually be sold, and out of which positions.
     *
     * The typed amount is not enough. A holding can grow or shrink under a frozen review,
     * which moves the batch's fill, the dust round-up and whether this is a full exit —
     * and a full exit signs `removeStakeFullLimit`, which closes the position at whatever
     * size it has when it lands, not at the size that was reviewed.
     */
    actualTotalRao: bigint;
    fullExit: boolean;
    batchEntries: readonly SwapBatchEntry[];
    lockPlan?: SwapLockPlan;
    /**
     * Who sends it and what it costs, part by part. A relay swapped or repriced, a relay
     * account changed, or the fee moved between payers is a different trade to review, even
     * where every figure above it stayed put.
     */
    relay: TaoNetworkRelay | null;
    personalRelay: SwapPersonalRelay | null;
    feeKey: string;
    feeComponents: readonly SwapFeeComponent[];
}

/**
 * The comparable view of a snapshot, for holding one against a candidate built from the
 * current form. Built from a *snapshot* rather than from raw form state on purpose:
 * `buildSwapSnapshot` normalises what it records — MEV forced off where no pool exists,
 * partial fill forced off on a full exit — and holding raw inputs against normalised
 * records reads as permanently stale and puts the auto-refreeze in a loop.
 */
export function snapshotComparison(snapshot: SwapSnapshot): SnapshotComparison {
    return {
        source: snapshot.source,
        dest: snapshot.dest,
        amountRao: snapshot.amountRao,
        slippagePercent: snapshot.slippagePercent,
        limitPriceRao: snapshot.limitPriceRao,
        allowPartial: snapshot.allowPartial,
        mevMode: snapshot.mevMode,
        address: snapshot.address,
        signingProfile: snapshot.signingProfile,
        walletId: snapshot.walletId,
        hotkey: snapshot.hotkey,
        destHotkey: snapshot.destHotkey,
        quoteKey: snapshot.quoteKey,
        actualTotalRao: snapshot.actualTotalRao,
        fullExit: snapshot.fullExit,
        batchEntries: snapshot.batchEntries,
        lockPlan: snapshot.lockPlan,
        relay: snapshot.relay,
        personalRelay: snapshot.personalRelay,
        feeKey: snapshot.feeKey,
        feeComponents: snapshot.feeComponents,
    };
}

/** Same positions, same amounts, same order — the order is the order they are signed in. */
function batchesEqual(left: readonly SwapBatchEntry[], right: readonly SwapBatchEntry[]): boolean {
    if (left.length !== right.length) return false;
    return left.every(
        (entry, index) =>
            entry.hotkey === right[index].hotkey &&
            entry.amountRao === right[index].amountRao &&
            entry.fullExit === right[index].fullExit
    );
}

function lockPlansEqual(left: SwapLockPlan | undefined, right: SwapLockPlan | undefined): boolean {
    if (!left || !right) return left === right;
    return (
        left.minStakeRao === right.minStakeRao &&
        left.minEntryRao === right.minEntryRao &&
        left.onlyHotkey === right.onlyHotkey &&
        left.excludeHotkey === right.excludeHotkey &&
        left.sweep?.minStakeRao === right.sweep?.minStakeRao &&
        left.sweep?.priceFloorRao === right.sweep?.priceFloorRao &&
        left.positions.length === right.positions.length &&
        left.positions.every((p, i) => {
            const other = right.positions[i];
            return (
                p.hotkey === other.hotkey &&
                p.netuid === other.netuid &&
                p.alphaRao === other.alphaRao &&
                p.taoValueRao === other.taoValueRao
            );
        })
    );
}

/**
 * Whether the form has moved since the snapshot was taken.
 * Compares the trade itself, not incidental state — the fee and the output are derived
 * from these, so a change to any of them is already covered.
 */
export function isSnapshotStale(snapshot: SwapSnapshot, current: SnapshotComparison): boolean {
    return (
        !sidesEqual(snapshot.source, current.source) ||
        !sidesEqual(snapshot.dest, current.dest) ||
        snapshot.amountRao !== current.amountRao ||
        snapshot.slippagePercent !== current.slippagePercent ||
        // The guard is signed as-is. A hand-entered limit lives outside the form state and
        // moves without touching the amount or the quote, and a re-derived one can move
        // with spot while the simulated output stays put; neither is caught elsewhere.
        snapshot.limitPriceRao !== current.limitPriceRao ||
        snapshot.allowPartial !== current.allowPartial ||
        snapshot.mevMode !== current.mevMode ||
        // Switching accounts keeps every figure identical on a buy — same amount, same
        // pool, same quote — so nothing else here would notice that the money now comes
        // from somewhere the user never reviewed.
        snapshot.address !== current.address ||
        (snapshot.signingProfile ?? 'standard') !== (current.signingProfile ?? 'standard') ||
        snapshot.walletId !== current.walletId ||
        snapshot.hotkey !== current.hotkey ||
        snapshot.destHotkey !== current.destHotkey ||
        snapshot.quoteKey !== current.quoteKey ||
        // The sale itself, not just the amount asked for: a holding that moved under the
        // review changes what is signed while every figure above it stays put.
        snapshot.actualTotalRao !== current.actualTotalRao ||
        snapshot.fullExit !== current.fullExit ||
        !batchesEqual(snapshot.batchEntries, current.batchEntries) ||
        !lockPlansEqual(snapshot.lockPlan, current.lockPlan) ||
        !relaysEqual(snapshot.relay, current.relay) ||
        !personalRelaysEqual(snapshot.personalRelay, current.personalRelay) ||
        snapshot.feeKey !== current.feeKey ||
        !feeComponentsEqual(snapshot.feeComponents, current.feeComponents)
    );
}

/**
 * The chain calls a snapshot resolves to, as data.
 *
 * Kept pure so the mapping from a reviewed trade to signed calls is testable; the hook
 * only turns each entry into a `TransactionMethod` through the client's builders.
 * More than one entry means the calls are wrapped in `utility.batch_all`, which is atomic
 * — a partial batch would leave the account in a state nobody reviewed.
 */
export type SwapCallPlan =
    | { call: 'addStake'; hotkey: string; netuid: number; amountRao: bigint }
    | {
          call: 'addStakeLimit';
          hotkey: string;
          netuid: number;
          amountRao: bigint;
          limitPriceRao: string;
          allowPartial: boolean;
      }
    | { call: 'removeStake'; hotkey: string; netuid: number; amountRao: bigint }
    | {
          call: 'removeStakeLimit';
          hotkey: string;
          netuid: number;
          amountRao: bigint;
          limitPriceRao: string;
          allowPartial: boolean;
      }
    | { call: 'removeStakeFullLimit'; hotkey: string; netuid: number; limitPriceRao: string }
    | {
          call: 'swapStakeLimit';
          hotkey: string;
          originNetuid: number;
          destinationNetuid: number;
          amountRao: bigint;
          limitPriceRao: string;
          allowPartial: boolean;
      }
    | {
          call: 'moveStake';
          originHotkey: string;
          destinationHotkey: string;
          originNetuid: number;
          destinationNetuid: number;
          amountRao: bigint;
      }
    | {
          call: 'moveStakeLimit';
          originHotkey: string;
          destinationHotkey: string;
          originNetuid: number;
          destinationNetuid: number;
          amountRao: bigint;
          limitPriceRao: string;
          allowPartial: boolean;
      };

/**
 * The call a buy with no amount yet stands for, in the shape the real one will have: a route is
 * judged and priced on it before anything can be frozen. It is never signed.
 */
export function swapStandInCall(input: {
    chainCall: SwapChainCall | null | undefined;
    hotkey: string;
    netuid: number;
    allowPartial: boolean;
}): SwapCallPlan {
    const { hotkey, netuid, allowPartial } = input;
    return input.chainCall === 'addStakeLimit'
        ? { call: 'addStakeLimit', hotkey, netuid, amountRao: 0n, limitPriceRao: '1', allowPartial }
        : { call: 'addStake', hotkey, netuid, amountRao: 0n };
}

/**
 * Everything the calls depend on lives on the snapshot, so what gets signed cannot drift
 * from what was reviewed. Deriving any of it from live state would defeat the freeze: the
 * portfolio refreshes on a timer, which would silently rewrite the batch entries under a
 * snapshot the user has already approved.
 */
export function planSwapCalls(snapshot: SwapSnapshot, route: SwapRoute): SwapCallPlan[] {
    const capabilities = getSwapRouteCapabilities(route);
    const netuid = route.selectedNetuid;
    if (netuid === null) return [];
    // The same subnet on both sides only means something when a *different* validator is
    // named — otherwise there is no call to make. Without this the swap branch below would
    // fall through to `swapStakeLimit` with origin === destination, which builds a perfectly
    // well-formed extrinsic that the chain rejects after taking the fee.
    if (capabilities.chainCall === null) return [];

    if (snapshot.operation === 'stake') {
        const hotkey = snapshot.destHotkey || snapshot.hotkey;
        if (!hotkey) return [];
        return capabilities.chainCall === 'addStake'
            ? [{ call: 'addStake', hotkey, netuid, amountRao: snapshot.amountRao }]
            : [
                  {
                      call: 'addStakeLimit',
                      hotkey,
                      netuid,
                      amountRao: snapshot.amountRao,
                      limitPriceRao: snapshot.limitPriceRao,
                      allowPartial: snapshot.allowPartial,
                  },
              ];
    }

    // Selling and swapping draw from real positions, so every entry names its own
    // validator. With no position there is no validator, and therefore no call — emitting
    // one with an empty hotkey throws inside the address decoder, asynchronously,
    // as an unhandled rejection.
    const entries = snapshot.batchEntries.length
        ? snapshot.batchEntries
        : !snapshot.lockPlan && snapshot.hotkey
          ? [{ hotkey: snapshot.hotkey, amountRao: snapshot.amountRao }]
          : [];
    if (entries.length === 0) return [];

    if (snapshot.operation === 'unstake') {
        return entries.map(entry =>
            capabilities.chainCall === 'removeStake'
                ? { call: 'removeStake', hotkey: entry.hotkey, netuid, amountRao: entry.amountRao }
                : (entry.fullExit ?? snapshot.fullExit)
                  ? {
                        call: 'removeStakeFullLimit',
                        hotkey: entry.hotkey,
                        netuid,
                        limitPriceRao: snapshot.limitPriceRao,
                    }
                  : {
                        call: 'removeStakeLimit',
                        hotkey: entry.hotkey,
                        netuid,
                        amountRao: entry.amountRao,
                        limitPriceRao: snapshot.limitPriceRao,
                        allowPartial: snapshot.allowPartial,
                    }
        );
    }

    const destinationNetuid = route.destinationNetuid;
    if (destinationNetuid === null) return [];

    // Decided per position, not per route: a batch drawn from several validators has no
    // single source hotkey (the route's is empty then), and one global answer either
    // strips the guard from entries already sitting on the destination validator or
    // "moves" stake onto the hotkey it is already on. An entry on the destination
    // validator swaps in place; any other moves — guarded where the runtime can.
    const moveCall = (entry: { hotkey: string; amountRao: bigint }): SwapCallPlan =>
        capabilities.chainCall === 'moveStakeLimit'
            ? {
                  call: 'moveStakeLimit',
                  originHotkey: entry.hotkey,
                  destinationHotkey: snapshot.destHotkey,
                  originNetuid: netuid,
                  destinationNetuid,
                  amountRao: entry.amountRao,
                  limitPriceRao: snapshot.limitPriceRao,
                  allowPartial: snapshot.allowPartial,
              }
            : {
                  call: 'moveStake',
                  originHotkey: entry.hotkey,
                  destinationHotkey: snapshot.destHotkey,
                  originNetuid: netuid,
                  destinationNetuid,
                  amountRao: entry.amountRao,
              };
    const swapCall = (entry: { hotkey: string; amountRao: bigint }): SwapCallPlan => ({
        call: 'swapStakeLimit',
        hotkey: entry.hotkey,
        originNetuid: netuid,
        destinationNetuid,
        amountRao: entry.amountRao,
        limitPriceRao: snapshot.limitPriceRao,
        allowPartial: snapshot.allowPartial,
    });
    const movesHotkeys =
        capabilities.chainCall === 'moveStake' || capabilities.chainCall === 'moveStakeLimit';
    // Swapping in place only exists across subnets: within one, an entry already on the
    // destination validator has nowhere to go and never reaches here (`chainCall` is null).
    const swapsInPlace = netuid !== destinationNetuid;
    return entries.map(entry =>
        movesHotkeys && !(swapsInPlace && entry.hotkey === snapshot.destHotkey)
            ? moveCall(entry)
            : swapCall(entry)
    );
}

/**
 * A snapshot can only be taken from a quote that is current and did not fail, and from a
 * fee priced for this trade's shape — not the last one's, which is still on hand for the
 * render after the shape changes.
 */
export function canFreezeSnapshot(args: {
    quoteCurrent: boolean;
    quoteFailed: boolean;
    quoteLoading: boolean;
    feeRao: bigint | null;
    feeCurrent: boolean;
    amountRao: bigint;
}): boolean {
    return (
        args.quoteCurrent &&
        !args.quoteFailed &&
        !args.quoteLoading &&
        args.feeRao !== null &&
        args.feeCurrent &&
        args.amountRao > 0n
    );
}

/**
 * The frozen review, flattened for the journal.
 *
 * `JSON.stringify` cannot carry the snapshot's bigints, and the journal must not carry a
 * shape that silently drops them. Bigints travel as tagged strings; the tag is unusual
 * enough that no formatted figure can collide with it.
 */
const BIGINT_TAG = '\u00a7big\u00a7';

export function encodeSwapSnapshot(snapshot: SwapSnapshot): string {
    return JSON.stringify(snapshot, (_key, value: unknown) =>
        typeof value === 'bigint' ? BIGINT_TAG + value.toString() : value
    );
}

/**
 * Null for anything that does not decode to a usable snapshot — an entry written by an
 * older build, or damaged storage. The journal entry itself stays useful without it.
 */
/**
 * The only keys a bigint ever lives under. The reviver honours the tag there and nowhere
 * else: any other string is somebody's *text* — a token symbol is chain-controlled, and a
 * symbol crafted to open with the tag must stay a string, not become a number.
 */
const BIGINT_KEYS = new Set([
    'amountRao',
    'actualTotalRao',
    'outputRao',
    'feeRao',
    'sourcePriceRao',
    'destPriceRao',
    'alphaRao',
    'taoValueRao',
    'minStakeRao',
    'minEntryRao',
    'priceFloorRao',
]);

export function decodeSwapSnapshot(raw: string): SwapSnapshot | null {
    try {
        const parsed: unknown = JSON.parse(raw, (key, value: unknown) =>
            BIGINT_KEYS.has(key) && typeof value === 'string' && value.startsWith(BIGINT_TAG)
                ? BigInt(value.slice(BIGINT_TAG.length))
                : value
        );
        if (typeof parsed !== 'object' || parsed === null) return null;
        const snapshot = parsed as SwapSnapshot;
        const usable =
            typeof snapshot.address === 'string' &&
            typeof snapshot.amountRao === 'bigint' &&
            typeof snapshot.actualTotalRao === 'bigint' &&
            typeof snapshot.takenAt === 'number' &&
            typeof snapshot.source === 'object' &&
            snapshot.source !== null &&
            typeof snapshot.dest === 'object' &&
            snapshot.dest !== null;
        return usable ? snapshot : null;
    } catch {
        return null;
    }
}
