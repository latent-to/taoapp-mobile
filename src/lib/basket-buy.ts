/**
 * Buying into a root validator's basket: `stake_into_basket` (SubtensorModule, call 147).
 *
 * The TAO is split across the fund's current holdings by their realizable value and buys
 * each one in its own pool — about 125 AMM buys on mainnet, every one at `max_price()`, so
 * the chain sets no price limit at all and only the MEV shield stands between the buyer and
 * a sandwich. Shares are priced at the fund's pre-buy realizable NAV and capped by the
 * holding the buy covered least; the buyer pays their own entry slippage. Nothing previews
 * a buy on chain, so no figure here pretends to know what the buy will be worth: what it
 * did is read from `BasketStakedIn` once it has landed.
 *
 * The only way out is a claim (`root-claim.ts`), which restakes on root — never to the free
 * balance. A buy is refused here when that exit would be refused.
 *
 * A refused buy still pays its fee, so the minimum is read from the fund as the chain will
 * split it — the summary plus the dividends it credits first (`legsMinimumRao`) — and a fund
 * whose queue can open a leg of unknown size is not offered (`queueUnpriced`).
 *
 * Everything that sizes or compares an amount is bigint rao. (subtensor spec 490,
 * `staking/claim_root.rs`: `try_stake_into_basket`, `deploy_tao_into_basket`;
 * `staking/basket_flush.rs`: `flush_basket_deposits_for_hotkey`.)
 */
import { u8aConcat, u8aToHex } from '@polkadot/util';
import { decodeAddress, encodeAddress, xxhashAsU8a } from '@polkadot/util-crypto';
import {
    decodeU16Le,
    decodeU64Le,
    hexToBytes,
    myValidatorsKeys,
    readCompactLength,
} from '@/src/lib/my-validators';
import {
    CLAIM_PREVIEWS_RUNTIME_METHOD,
    decodeClaimPreviews,
    readBuyExit,
    rootClaimKeys,
    type BuyExit,
    type RootClaimChainReader,
} from '@/src/lib/root-claim';
import { spendableRao } from '@/src/lib/send-transfer';
import { traderFeeShareRao } from '@/src/lib/swap/fee';
import type { SwapMevMode } from '@/src/lib/swap/mev-mode';
import type { AccountBalancesRao, ExtrinsicEvent } from '@/src/lib/subtensor-ws-client';
import type { TransactionMethod } from '@/src/types/wallet';
import type { HelpTopicId } from '@/src/lib/help-topics';
import type { IssueLine, SliderRemedy } from '@/src/lib/signing-slider';
import { LEDGER_DIRECT_SHIELD_WORD } from '@/src/lib/swap/cta';
import type { RelayGate } from '@/src/lib/swap/mev-mode';
import { coldkeySwapKeys } from './chain-guards';

export const BASKET_SUMMARY_RUNTIME_METHOD = 'BetaBasketRuntimeApi_get_validator_basket_summary';
export const ALL_BASKETS_RUNTIME_METHOD = 'BetaBasketRuntimeApi_get_all_validator_baskets';
export const BASKET_NAV_RUNTIME_METHOD = 'BetaBasketRuntimeApi_get_validator_basket_nav';

// ---------------------------------------------------------------------------
// The call.
// ---------------------------------------------------------------------------

export function buildStakeIntoBasketMethod(hotkey: string, amountRao: bigint): TransactionMethod {
    if (amountRao <= 0n) throw new Error('basket-buy: the amount must be above zero');
    return {
        moduleName: 'SubtensorModule',
        callName: 'stake_into_basket',
        args: {
            hotkey: u8aToHex(decodeAddress(hotkey)),
            amount_staked: amountRao.toString(),
        },
    };
}

// ---------------------------------------------------------------------------
// The fund, as the runtime summarises it.
// ---------------------------------------------------------------------------

export interface BasketHolding {
    readonly netuid: number;
    readonly alphaRao: bigint;
    /** At the pool's spot price: the headline mark, never what a sale fetches. */
    readonly spotRao: bigint;
    /** What selling it now would fetch, slippage included: what the fund is worth. */
    readonly realizableRao: bigint;
}

export interface BasketSummary {
    readonly hotkey: string;
    /** Realizable NAV: what selling every holding now would fetch. */
    readonly navRao: bigint;
    readonly spotNavRao: bigint;
    readonly shares: bigint;
    readonly depositedRao: bigint;
    readonly redeemedRao: bigint;
    /**
     * In the runtime's own order, which is the order a buy splits in: the escrow's stake rows
     * by storage key (`AlphaV2`, netuid as u16 little-endian — not ascending past 255).
     */
    readonly holdings: readonly BasketHolding[];
}

/** One queued dividend (`PendingBasketDeposits`) the chain credits into the fund before a buy splits. */
export interface BasketQueueRow {
    readonly netuid: number;
    readonly alphaRao: bigint;
}

const HOLDING_BYTES = 2 + 8 + 8 + 8;
const SUMMARY_HEAD_BYTES = 32 + 5 * 8;
const LAYOUT_ERROR = 'basket-buy: basket summary does not match the expected layout';

/** One `BasketSummary` from `offset`; returns it and where the next one starts. */
function readSummary(bytes: Uint8Array, offset: number): [BasketSummary, number] {
    if (offset + SUMMARY_HEAD_BYTES + 1 > bytes.length) throw new Error(LAYOUT_ERROR);
    const [count, start] = readCompactLength(bytes, offset + SUMMARY_HEAD_BYTES);
    const end = start + count * HOLDING_BYTES;
    if (end > bytes.length) throw new Error(LAYOUT_ERROR);
    const holdings: BasketHolding[] = [];
    for (let i = 0; i < count; i++) {
        const o = start + i * HOLDING_BYTES;
        holdings.push({
            netuid: decodeU16Le(bytes, o),
            alphaRao: decodeU64Le(bytes, o + 2),
            spotRao: decodeU64Le(bytes, o + 10),
            realizableRao: decodeU64Le(bytes, o + 18),
        });
    }
    const summary: BasketSummary = {
        hotkey: encodeAddress(bytes.slice(offset, offset + 32), 42),
        navRao: decodeU64Le(bytes, offset + 32),
        spotNavRao: decodeU64Le(bytes, offset + 40),
        shares: decodeU64Le(bytes, offset + 48),
        depositedRao: decodeU64Le(bytes, offset + 56),
        redeemedRao: decodeU64Le(bytes, offset + 64),
        holdings,
    };
    return [summary, end];
}

/**
 * `BasketSummary`: `hotkey[32] | nav u64 | spot_nav u64 | shares u64 | deposited u64 |
 * redeemed u64 | Vec<{ netuid u16 | alpha u64 | spot u64 | realizable u64 }>`. Bytes left
 * over, or missing, throw: a layout change must not be read as figures.
 */
export function decodeBasketSummary(hex: string): BasketSummary {
    const bytes = hexToBytes(hex);
    const [summary, end] = readSummary(bytes, 0);
    if (end !== bytes.length) throw new Error(LAYOUT_ERROR);
    return summary;
}

/** `Vec<BasketSummary>` (`get_all_validator_baskets`), every byte accounted for. */
export function decodeAllBasketSummaries(hex: string): BasketSummary[] {
    const bytes = hexToBytes(hex);
    const [count, start] = readCompactLength(bytes, 0);
    const out: BasketSummary[] = [];
    let offset = start;
    for (let i = 0; i < count; i++) {
        const [summary, next] = readSummary(bytes, offset);
        out.push(summary);
        offset = next;
    }
    if (offset !== bytes.length) throw new Error(LAYOUT_ERROR);
    return out;
}

// ---------------------------------------------------------------------------
// Limits.
// ---------------------------------------------------------------------------

/**
 * The least a buy must be for every leg of the split to get at least one rao. The split
 * keeps only holdings worth something, gives each but the last `floor(a·w/S)` and the last
 * the remainder, and a zero leg fails the buy after the work is done — at full fee. So a
 * must reach `ceil(S / w)` for the lightest of those legs. An empty fund (or one worth
 * nothing) takes the whole buy into its TAO slot: any amount splits.
 *
 * A hint, not a guarantee: the chain flushes queued dividends before it values the fund,
 * and a leg can still buy zero alpha in a pricey pool.
 */
/**
 * The least a buy must be for every leg of the split to buy something, read from the fund as
 * the chain will split it. The split keeps only holdings worth something, gives each but the
 * last `floor(a·w/S)` and the last the remainder, and a leg that gets nothing — or buys no
 * alpha — fails the buy after the work is done, at full fee (`claim_root.rs`
 * `deploy_tao_into_basket`). An empty fund (or one worth nothing) takes the whole buy into its
 * TAO slot: any amount splits.
 *
 * What it covers, beyond the summary:
 * - The queue. Before it values the fund, the chain credits queued dividends into the
 *   holdings, and S grows by up to their spot worth (a sale never fetches more than spot).
 *   Every row counts, below the threshold too: one can cross it before the buy lands.
 * - A priced pool. A slice smaller than the pool's price buys no alpha; a leg needs
 *   `ceil(2 · price)` rao there, 1 rao where alpha costs less than half a TAO.
 * - Drift: `DRIFT_HEADROOM` of S for the marks moving between this read and the block.
 *
 * Not covered: a large trade in the lightest pool in the same block. Rows queued on a subnet
 * outside the split can open a leg of unknown size; `queueUnpriced` refuses those funds.
 */
export function legsMinimumRao(
    holdings: readonly BasketHolding[],
    queue: readonly BasketQueueRow[]
): bigint {
    const kept = holdings.filter(holding => holding.realizableRao > 0n);
    if (kept.length <= 1) return 1n;
    const byNetuid = new Map(kept.map(holding => [holding.netuid, holding]));
    let worth = kept.reduce((sum, holding) => sum + holding.realizableRao, 0n);
    for (const row of queue) {
        const held = byNetuid.get(row.netuid);
        if (held === undefined) continue;
        worth += queuedWorthBoundRao(held, row.alphaRao);
    }
    const scaled = worth * DRIFT_HEADROOM.num;
    const last = kept.length - 1;
    let least = 1n;
    kept.forEach((leg, i) => {
        const den = leg.realizableRao * DRIFT_HEADROOM.den;
        const floor = legSliceFloorRao(leg);
        // A leg gets floor(a·w/S'), so a ≥ ceil(floor · S' / w). The last takes the
        // remainder, a whole number never below a·w/S', so it reaches `floor` once
        // a·w/S' > floor − 1: always for one rao, and from floor((floor − 1) · S' / w) + 1.
        const need =
            i < last ? (floor * scaled + den - 1n) / den : ((floor - 1n) * scaled) / den + 1n;
        if (need > least) least = need;
    });
    return least;
}

/** What the fund's realizable worth may still gain between the summary and the split. */
export const DRIFT_HEADROOM = { num: 1001n, den: 1000n } as const;

/**
 * At most what crediting `alphaRao` to a holding adds to its realizable worth: its spot worth,
 * at a price no lower than the summary's mark (`spot = floor(price · alpha)`, so price <
 * (spot + 1) / alpha), plus a rao for the pool's own rounding.
 */
function queuedWorthBoundRao(held: BasketHolding, alphaRao: bigint): bigint {
    if (alphaRao <= 0n) return 0n;
    return (alphaRao * (held.spotRao + 1n) + held.alphaRao - 1n) / held.alphaRao + 1n;
}

/**
 * The least slice a leg must get to buy any alpha: one rao where alpha costs at most about
 * half a TAO, twice the price above that (a smaller slice buys nothing and the swap refuses).
 * The root slot takes TAO as it is.
 */
function legSliceFloorRao(leg: BasketHolding): bigint {
    if (leg.netuid === 0 || leg.alphaRao <= 0n) return 1n;
    const floor = (2n * (leg.spotRao + 1n) + leg.alphaRao - 1n) / leg.alphaRao;
    return floor > 1n ? floor : 1n;
}

/** The minimum shown and filled: the chain's own floor or the split's, whichever is higher. */
/** The minimum shown and filled: the chain's own floor or the split's, whichever is higher. */
export function buyMinimumRao(
    chainMinimumRao: bigint,
    holdings: readonly BasketHolding[],
    queue: readonly BasketQueueRow[]
): bigint {
    const legs = legsMinimumRao(holdings, queue);
    return legs > chainMinimumRao ? legs : chainMinimumRao;
}

/**
 * The chain's cap on one flush and on a fund's snapshotted dividends (`MAX_ROOT_CLAIM_WORK`).
 * A longer queue does not settle in the buy, and a queue the flush leaves behind cannot be
 * snapshotted once the fund holds this many snapshots; either way the buy fails with
 * `BasketDepositPending` at full fee (`basket_flush.rs` `flush_basket_deposits_for_hotkey`,
 * `deferred_dividends.rs` `snapshot_deferred_dividends`).
 */
export const MAX_BASKET_QUEUE_ROWS = 256;

/**
 * Whether the queue can open a leg the minimum cannot size, or stop the buy: a row on a subnet
 * outside the split (not held, or held at a realizable worth of zero), whose credit becomes a
 * new leg of the fund's share of it; more rows than one flush settles; or any row while the
 * fund's snapshots (`deferredRows`) are at the cap.
 */
export function queueUnpriced(
    holdings: readonly BasketHolding[],
    queue: readonly BasketQueueRow[],
    deferredRows: number
): boolean {
    if (queue.length > MAX_BASKET_QUEUE_ROWS) return true;
    if (queue.length > 0 && deferredRows >= MAX_BASKET_QUEUE_ROWS) return true;
    const inSplit = new Set(
        holdings.filter(holding => holding.realizableRao > 0n).map(holding => holding.netuid)
    );
    return queue.some(row => row.alphaRao > 0n && !inSplit.has(row.netuid));
}

/**
 * The most the account can put in: what it can spend while staying alive (each leg's
 * transfer keeps the existential deposit), less the part of the fee it pays itself.
 */
export function buyMaximumRao(spendableRao: bigint, traderFeeRao: bigint): bigint {
    return spendableRao > traderFeeRao ? spendableRao - traderFeeRao : 0n;
}

/**
 * The most the account can put in under one transport: what it can spend alive (free, less
 * the existential deposit or what locks keep — each leg's transfer keeps the account), less
 * the part of the fee it pays itself. In personal mode the envelope's fee leaves the relay
 * account, so it does not come off this one; in external mode the relay's charge does.
 */
export function buyMaximumForMode(input: {
    readonly balances: AccountBalancesRao;
    readonly existentialDepositRao: bigint;
    readonly fee: { readonly totalRao: bigint; readonly wrapperRao: bigint };
    readonly mode: SwapMevMode;
}): bigint {
    const traderFee =
        traderFeeShareRao(
            { feeRao: input.fee.totalRao, wrapperFeeRao: input.fee.wrapperRao },
            input.mode
        ) ?? input.fee.totalRao;
    return buyMaximumRao(spendableRao(input.balances, input.existentialDepositRao), traderFee);
}

// ---------------------------------------------------------------------------
// What is read before signing.
// ---------------------------------------------------------------------------

const palletPrefix = (item: string) =>
    u8aConcat(xxhashAsU8a('SubtensorModule', 128), xxhashAsU8a(item, 128));

export const basketBuyKeys = {
    /** A coldkey swap is announced: the inner call of a shielded buy is refused at dispatch. */
    coldkeySwapAnnouncement: coldkeySwapKeys.announcement,
    coldkeySwapDispute: coldkeySwapKeys.dispute,
    /** `SeedBetaBasketV2Migration`: a storage alias, absent from metadata, set while seeding. */
    seedInProgress: () => u8aToHex(palletPrefix('SeedBetaBasketV2Migration')),
    /** `Uids` under Root: one key per validator on Root, ending in its hotkey. */
    rootUidsPrefix: () => u8aToHex(u8aConcat(palletPrefix('Uids'), new Uint8Array([0, 0]))),
    sharesPrefix: () => u8aToHex(palletPrefix('BasketShares')),
};

/** The hotkey a `Uids` key ends in (Blake2_128Concat: the account is its last 32 bytes). */
export function hotkeyFromUidsKey(keyHex: string): string {
    return encodeAddress(hexToBytes(keyHex).slice(-32), 42);
}

/**
 * One validator's basket for its page: `unavailable` where this chain sells no baskets (no
 * claim previews or no `stake_into_basket`) or the validator is not on Root; otherwise the fund, whether it is still being
 * seeded, and what the coldkey's part would pay on a claim (null without one).
 */
export type BasketCard =
    | { readonly kind: 'unavailable' }
    | {
          readonly kind: 'ready';
          readonly summary: BasketSummary;
          readonly seeding: boolean;
          readonly positionRao: bigint | null;
      };

/** Read-only list amounts are persisted as exact decimal rao, never display numbers. */
export interface BasketListEntry {
    readonly hotkey: string;
    readonly navRao: string;
    readonly positionRao: string | null;
}

export type BasketList =
    | { readonly kind: 'unavailable' }
    | {
          readonly kind: 'ready';
          readonly blockHash: string;
          readonly seeding: boolean;
          readonly baskets: readonly BasketListEntry[];
      };

/** Root funds worth something or held, largest first; ties retain storage order. */
export function shapeBasketList(
    summaries: readonly Pick<BasketSummary, 'hotkey' | 'navRao'>[],
    positions: ReadonlyMap<string, bigint>,
    onRoot: ReadonlySet<string>
): BasketListEntry[] {
    return summaries
        .filter(summary => onRoot.has(summary.hotkey))
        .map(summary => ({ ...summary, positionRao: positions.get(summary.hotkey) ?? 0n }))
        .filter(entry => entry.navRao > 0n || entry.positionRao > 0n)
        .sort((a, b) => (a.navRao === b.navRao ? 0 : a.navRao > b.navRao ? -1 : 1))
        .map(entry => ({
            hotkey: entry.hotkey,
            navRao: entry.navRao.toString(),
            positionRao: entry.positionRao > 0n ? entry.positionRao.toString() : null,
        }));
}

const BASKET_KEYS_PAGE_SIZE = 1000;
const BASKET_NAV_CONCURRENCY = 4;

/**
 * Every key under `prefix` at the reader's block, page by page. A key that is not under the
 * prefix, not hex, shorter than `suffixHex` past it, or not after the last one throws: a
 * partial or garbled list is an error, never a short one. `checkpoint` runs before each page
 * and may throw to stop.
 */
async function keysUnder(
    reader: Pick<RootClaimChainReader, 'getStorageKeysPaged'>,
    prefix: string,
    suffixHex: number,
    checkpoint: () => void = () => {}
): Promise<string[]> {
    const out: string[] = [];
    let cursor = prefix;
    for (;;) {
        checkpoint();
        const page = await reader.getStorageKeysPaged(prefix, BASKET_KEYS_PAGE_SIZE, cursor);
        if (!Array.isArray(page) || page.length > BASKET_KEYS_PAGE_SIZE) {
            throw new Error('Invalid basket storage keys');
        }
        for (const key of page) {
            if (
                typeof key !== 'string' ||
                !key.startsWith(prefix) ||
                !/^0x[0-9a-f]+$/i.test(key) ||
                key.length < prefix.length + suffixHex ||
                key.length % 2 !== 0 ||
                key <= cursor
            ) {
                throw new Error('Invalid basket storage key or cursor');
            }
            out.push(key);
            cursor = key;
        }
        if (page.length < BASKET_KEYS_PAGE_SIZE) return out;
    }
}

/**
 * The fund's queued dividends: `PendingBasketDeposits` under the hotkey (Identity netuid as
 * u16 little-endian, an `AlphaBalance` u64 each). A row that does not decode throws.
 */
async function readBasketQueue(
    reader: Pick<RootClaimChainReader, 'getStorageKeysPaged' | 'getStorageBatch'>,
    hotkey: Uint8Array
): Promise<BasketQueueRow[]> {
    const prefix = rootClaimKeys.pendingDepositsPrefix(hotkey);
    const keys = await keysUnder(reader, prefix, 4);
    if (keys.length === 0) return [];
    const values = await reader.getStorageBatch(keys);
    return keys.map(key => {
        if (key.length !== prefix.length + 4) throw new Error('Invalid basket queue key');
        const value = values.get(key);
        if (typeof value !== 'string' || !/^0x[0-9a-f]{16}$/i.test(value)) {
            throw new Error('Invalid basket queue value');
        }
        return {
            netuid: decodeU16Le(hexToBytes(key.slice(-4)), 0),
            alphaRao: decodeU64Le(hexToBytes(value), 0),
        };
    });
}

/** All reader methods must be bound to blockHash by the client. A partial list is an error. */
export async function fetchBasketList(
    reader: Pick<RootClaimChainReader, 'callRuntime' | 'getStorageRaw' | 'getStorageKeysPaged'>,
    coldkey: string | null,
    blockHash: string
): Promise<BasketList> {
    if (!/^0x[0-9a-f]{64}$/i.test(blockHash)) throw new Error('Invalid basket snapshot block');
    let readFailed = false;
    let readError: unknown;
    const fail = (error: unknown): never => {
        if (!readFailed) readError = error;
        readFailed = true;
        throw error;
    };
    const keys = (prefix: string) =>
        keysUnder(reader, prefix, 64, () => {
            if (readFailed) throw readError;
        });
    const readNavs = async () => {
        const keyReads = [
            keys(basketBuyKeys.rootUidsPrefix()).catch(fail),
            keys(basketBuyKeys.sharesPrefix()).catch(fail),
        ];
        // A failed scan stops pagination, but the sibling RPC still owns this read's slot.
        await Promise.allSettled(keyReads);
        const [rootKeys, fundKeys] = await Promise.all(keyReads);
        const onRoot = new Set(rootKeys.map(hotkeyFromUidsKey));
        const hotkeys = fundKeys.map(hotkeyFromUidsKey).filter(hotkey => onRoot.has(hotkey));
        const summaries: Pick<BasketSummary, 'hotkey' | 'navRao'>[] = [];
        // Like claim admission reads: bounded chunks, preserving order and failing closed.
        for (let start = 0; start < hotkeys.length; start += BASKET_NAV_CONCURRENCY) {
            if (readFailed) throw readError;
            const chunk = hotkeys.slice(start, start + BASKET_NAV_CONCURRENCY).map(async hotkey => {
                const hex = await reader.callRuntime(
                    BASKET_NAV_RUNTIME_METHOD,
                    u8aToHex(decodeAddress(hotkey))
                );
                if (!/^0x[0-9a-f]{16}$/i.test(hex)) throw new Error('Invalid basket NAV layout');
                return { hotkey, navRao: decodeU64Le(hexToBytes(hex), 0) };
            });
            // Drain this chunk before failing: Retry must not overlap its unfinished RPCs.
            await Promise.allSettled(chunk);
            summaries.push(...(await Promise.all(chunk)));
        }
        return { summaries, onRoot };
    };
    const reads = [
        readNavs().catch(fail),
        reader.getStorageRaw(basketBuyKeys.seedInProgress()).catch(fail),
        (coldkey === null
            ? Promise.resolve([])
            : reader
                  .callRuntime(CLAIM_PREVIEWS_RUNTIME_METHOD, u8aToHex(decodeAddress(coldkey)))
                  .then(decodeClaimPreviews)
        ).catch(fail),
    ] as const;
    // A sibling failure stops new chunks, but the in-flight slot stays owned until all
    // outstanding reads settle. A retry can then start without doubling node load.
    await Promise.allSettled(reads);
    const [{ summaries, onRoot }, seed, previews] = await Promise.all(reads);
    return {
        kind: 'ready',
        blockHash,
        seeding: seed !== null,
        baskets: shapeBasketList(
            summaries,
            new Map(previews.map(p => [p.hotkey, BigInt(p.redeemableRao)])),
            onRoot
        ),
    };
}

/** Only complete, exact snapshots can be restored from disk. */
export function isBasketList(value: unknown): value is BasketList {
    if (typeof value !== 'object' || value === null) return false;
    const v = value as Record<string, unknown>;
    if (v.kind === 'unavailable') return true;
    const isRao = (amount: unknown): amount is string =>
        typeof amount === 'string' &&
        /^(0|[1-9][0-9]{0,19})$/.test(amount) &&
        BigInt(amount) <= 18_446_744_073_709_551_615n;
    return (
        v.kind === 'ready' &&
        typeof v.blockHash === 'string' &&
        /^0x[0-9a-f]{64}$/i.test(v.blockHash) &&
        typeof v.seeding === 'boolean' &&
        Array.isArray(v.baskets) &&
        v.baskets.every(
            row =>
                typeof row === 'object' &&
                row !== null &&
                typeof row.hotkey === 'string' &&
                isRao(row.navRao) &&
                (row.positionRao === null || isRao(row.positionRao))
        )
    );
}

/** Everything a buy is checked against, read live right before it is offered and signed. */
export interface BasketBuyCheck {
    readonly summary: BasketSummary;
    /** Dividends the chain credits into the fund before the buy splits, read at the same block. */
    readonly queue: readonly BasketQueueRow[];
    /** How many dividend snapshots the fund holds (`DeferredBasketRates` rows). */
    readonly deferredRows: number;
    readonly onRoot: boolean;
    readonly seeding: boolean;
    readonly coldkeySwap: boolean;
    readonly exit: BuyExit;
}

export async function fetchBasketBuyCheck(
    reader: Pick<
        RootClaimChainReader,
        'callRuntime' | 'getStorageRaw' | 'getStorageBatch' | 'countKeys' | 'getStorageKeysPaged'
    >,
    input: { coldkey: string; hotkey: string }
): Promise<BasketBuyCheck> {
    const coldkey = decodeAddress(input.coldkey);
    const hotkey = decodeAddress(input.hotkey);
    const [summaryHex, queue, deferredRows, uid, seed, announced, disputed, exit] =
        await Promise.all([
            reader.callRuntime(BASKET_SUMMARY_RUNTIME_METHOD, u8aToHex(hotkey)),
            readBasketQueue(reader, hotkey),
            reader.countKeys(rootClaimKeys.deferredRatesPrefix(hotkey)),
            reader.getStorageRaw(myValidatorsKeys.uids(0, hotkey)),
            reader.getStorageRaw(basketBuyKeys.seedInProgress()),
            reader.getStorageRaw(basketBuyKeys.coldkeySwapAnnouncement(coldkey)),
            reader.getStorageRaw(basketBuyKeys.coldkeySwapDispute(coldkey)),
            readBuyExit(reader, input.coldkey, input.hotkey),
        ]);
    return {
        summary: decodeBasketSummary(summaryHex),
        queue,
        deferredRows,
        onRoot: uid !== null,
        seeding: seed !== null,
        coldkeySwap: announced !== null || disputed !== null,
        exit,
    };
}

/** `MAX_STAKING_HOTKEYS` (lib.rs): a buy adds the validator to this list. */
export const MAX_STAKING_HOTKEYS = 256;

/** Why a buy is not offered, in the order the chain would refuse it. */
export type BuyBlock =
    | 'coldkey-swap'
    | 'seeding'
    | 'not-root'
    | 'too-many-validators'
    | 'no-exit'
    | 'dividends-settling'
    | 'poor-cover'
    | 'below-minimum'
    | 'over-balance';

// ---------------------------------------------------------------------------
// What a buy returns.
// ---------------------------------------------------------------------------

/** A fraction of what is put in, kept exact: `num / den`, never above one. */
export interface BasketCoverage {
    readonly num: bigint;
    readonly den: bigint;
}

const WHOLE: BasketCoverage = { num: 1n, den: 1n };

/**
 * What share of a buy's worth comes back as the buyer's part, before the buy moves any pool.
 * The chain mints at most `added_i · P / held_i` shares for every holding the split buys
 * into (`claim_root.rs`, the least-covered bound). The split gives holding i a slice of the
 * amount by its realizable worth, and that slice buys alpha at the pool's spot price, so a
 * buy of `f` of the fund mints at most `f · realizable_i / spot_i` of it. The least-covered
 * holding — the one whose sale realizes least of its spot worth — prices every buy.
 *
 * A fund with no shares mints at par: everything comes back. Its own price impact only
 * lowers what comes back, so this is the most a buy can expect.
 */
export function basketCoverage(summary: BasketSummary): BasketCoverage {
    if (summary.shares === 0n) return WHOLE;
    let least = WHOLE;
    for (const holding of summary.holdings) {
        if (holding.realizableRao <= 0n || holding.spotRao <= 0n) continue;
        // realizable / spot < least.num / least.den
        if (holding.realizableRao * least.den < least.num * holding.spotRao) {
            least = { num: holding.realizableRao, den: holding.spotRao };
        }
    }
    return least;
}

/** What a buy of `amountRao` is expected to be worth as the buyer's part: an estimate, to the nearest rao. */
export function buyReturnRao(amountRao: bigint, coverage: BasketCoverage): bigint {
    return (2n * amountRao * coverage.num + coverage.den) / (2n * coverage.den);
}

/** Below half, a buy is not offered: most of it would stay with the fund's other holders. */
export function coverBlocks(coverage: BasketCoverage): boolean {
    return 2n * coverage.num < coverage.den;
}

/** Below 99%, the loss is named with its size before anything is signed. */
export function coverWarns(coverage: BasketCoverage): boolean {
    return 100n * coverage.num < 99n * coverage.den;
}

/**
 * Whether the share read again right before signing is worse than the one on screen by
 * more than 1% of it — the claim's tolerance. Past that, the person signs what they were
 * shown or nothing.
 */
export function coverageDropped(shown: BasketCoverage, fresh: BasketCoverage): boolean {
    // fresh / shown < 99 / 100, cross-multiplied: every denominator is positive.
    return 100n * fresh.num * shown.den < 99n * shown.num * fresh.den;
}

/**
 * The share as words: a percentage to the nearest hundredth below 1%, to the nearest whole
 * one above — never "0%" for something that returns a little, never "100%" for a loss.
 */
export function coverPercentText(coverage: BasketCoverage): string {
    const bps = (20_000n * coverage.num + coverage.den) / (2n * coverage.den);
    if (bps < 100n) {
        const shown = bps === 0n ? 1n : bps;
        return `${bps === 0n ? '< ' : ''}0.${shown.toString().padStart(2, '0')}%`;
    }
    const whole = (bps + 50n) / 100n;
    return `${whole === 100n && coverage.num < coverage.den ? 99n : whole}%`;
}

export function buyAdmission(input: {
    readonly check: BasketBuyCheck;
    readonly amountRao: bigint;
    readonly minimumRao: bigint;
    readonly maximumRao: bigint;
}): { readonly block: BuyBlock | null; readonly claimAllBreaks: boolean } {
    const { check } = input;
    const block: BuyBlock | null = check.coldkeySwap
        ? 'coldkey-swap'
        : check.seeding
          ? 'seeding'
          : !check.onRoot
            ? 'not-root'
            : !check.exit.alreadyStaking && check.exit.stakingHotkeys >= MAX_STAKING_HOTKEYS
              ? 'too-many-validators'
              : !check.exit.single && !check.exit.claimAll
                ? 'no-exit'
                : queueUnpriced(check.summary.holdings, check.queue, check.deferredRows)
                  ? 'dividends-settling'
                  : coverBlocks(basketCoverage(check.summary))
                    ? 'poor-cover'
                    : input.amountRao < input.minimumRao
                      ? 'below-minimum'
                      : input.amountRao > input.maximumRao
                        ? 'over-balance'
                        : null;
    // Only a buy that takes Claim all away says so: one that finds it already refused
    // changes nothing about it.
    return {
        block,
        claimAllBreaks: block === null && !check.exit.claimAll && check.exit.claimAllNow,
    };
}

// ---------------------------------------------------------------------------
// What the buy did.
// ---------------------------------------------------------------------------

export interface BasketBuyResult {
    readonly taoRao: bigint;
    /** What the buy added to the fund's realizable value — not what the buyer holds. */
    readonly valueRao: bigint;
    readonly shares: bigint;
}

const sameAccount = (a: string, b: string) => {
    try {
        return u8aToHex(decodeAddress(a)) === u8aToHex(decodeAddress(b));
    } catch {
        return false;
    }
};

/**
 * `BasketStakedIn { hotkey, coldkey, tao, value, shares }` of this buy, or null: an event of
 * another account, validator or amount is not this buy's result.
 */
export function basketBuyResult(
    events: readonly ExtrinsicEvent[],
    buy: { coldkey: string; hotkey: string; amountRao: bigint }
): BasketBuyResult | null {
    for (const event of events) {
        if (event.method !== 'BasketStakedIn' || event.data.length !== 5) continue;
        const [hotkey, coldkey, tao, value, shares] = event.data;
        if (!/^\d+$/.test(tao) || !/^\d+$/.test(value) || !/^\d+$/.test(shares)) continue;
        if (!sameAccount(hotkey, buy.hotkey) || !sameAccount(coldkey, buy.coldkey)) continue;
        if (BigInt(tao) !== buy.amountRao) continue;
        return { taoRao: BigInt(tao), valueRao: BigInt(value), shares: BigInt(shares) };
    }
    return null;
}

/** Why the buy's slider is shut, in words, and what a tap on it does. */
export interface BasketIssue {
    readonly label: string;
    /** The amount itself is what is wrong: it wears the error's edge. */
    readonly amount?: boolean;
    readonly retry?: () => void;
    readonly fill?: bigint;
    /** Still being found out — a wait, said plainly. */
    readonly pending?: boolean;
    /** What the word cannot say alone: the one line above the slider. */
    readonly sentence?: string;
    readonly helpTopic?: HelpTopicId;
}

/** The chain's own reasons a buy cannot go now. */
export const BASKET_BLOCK_LABELS: Record<
    Exclude<BuyBlock, 'below-minimum' | 'over-balance' | 'poor-cover'>,
    string
> = {
    'coldkey-swap': 'Coldkey swap pending',
    seeding: 'Basket still being set up',
    'not-root': 'Validator not on Root',
    'too-many-validators': 'Already at 256 validators',
    'no-exit': "Can't claim basket now",
    'dividends-settling': 'Basket dividends settling',
};

/** The personal relay's reasons, as the buy's slider says them. */
export const BASKET_GATE_LABELS: Record<Exclude<RelayGate, 'none'>, string> = {
    relay_checking: 'Checking relay account…',
    relay_balance_unknown: 'Relay account unavailable',
    relay_unfunded: "Relay can't pay fee",
};

/**
 * The buy slider's issue (`signingSlider`): a Ledger that cannot sign the direct shield, then
 * the form's issue — a blocker, or a wait while it is still being found out — then what is still
 * to come: the basket being read (a wait) or the amount to type (a to-do).
 */
export function basketSliderIssue(input: {
    readonly ledgerBlocked: boolean;
    readonly issue: BasketIssue | null;
    readonly remedy?: SliderRemedy;
    readonly pendingLabel: string | null;
    /** The basket itself is still being read. */
    readonly checking: boolean;
}): IssueLine | null {
    if (input.ledgerBlocked) return { word: LEDGER_DIRECT_SHIELD_WORD, cause: 'blocker' };
    const { issue } = input;
    if (issue !== null) {
        return {
            word: issue.label,
            cause: issue.pending ? 'wait' : 'blocker',
            ...(issue.sentence ? { sentence: issue.sentence } : {}),
            ...(issue.helpTopic ? { helpTopic: issue.helpTopic } : {}),
            ...(input.remedy ? { remedy: input.remedy } : {}),
        };
    }
    if (input.pendingLabel === null) return null;
    return { word: input.pendingLabel, cause: input.checking ? 'wait' : 'todo' };
}
