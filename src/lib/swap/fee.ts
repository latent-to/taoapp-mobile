/**
 * What a swap costs, per mode.
 *
 * Pure on purpose: this is the arithmetic the review screen shows and the CTA gates on, and
 * there is no React renderer in the test setup, so anything decided inside the hook would be
 * untestable. The hook is a cache and an effect around these two functions.
 *
 * Substrate prices an extrinsic by its length and weight, and neither depends on the *value*
 * of a fixed-width argument — so one estimate covers every amount of the same call. It does
 * depend on how many calls a batch carries, which is why the cache key includes the entry
 * count and not just the call name. Measured on Finney: the same call costs 0.00148 TAO
 * whether it stakes 1 TAO or 999,999, while three of them batched cost 0.00441.
 */
import type { TaoNetworkRelay } from '@/src/config/tao-network';
import type { TransactionMethod, TransactionSigningProfile } from '@/src/types/wallet';
import type { SwapMevMode } from './mev-mode';
import type { SwapCallPlan } from './snapshot';

/** The part of the chain client a fee estimate needs, and nothing more. */
export interface SwapFeeSource {
    estimateFeeRao(
        address: string,
        method: TransactionMethod,
        profile?: TransactionSigningProfile
    ): Promise<bigint | null>;
    estimateShieldWrapperFeeRao(
        address: string,
        innerMethod: TransactionMethod,
        profile?: TransactionSigningProfile,
        innerSigner?: { address: string; profile?: TransactionSigningProfile }
    ): Promise<bigint | null>;
    buildTransferMethod(params: { dest: string; amount: bigint }): TransactionMethod;
    buildBatchAllMethod(calls: TransactionMethod[]): TransactionMethod;
}

/** A trade's calls: those of the atomic batch it is made of, or the one call it is. */
function callsOfTrade(trade: TransactionMethod): TransactionMethod[] {
    if (trade.moduleName !== 'Utility' || trade.callName !== 'batch_all') return [trade];
    const { calls } = trade.args;
    if (!Array.isArray(calls) || calls.length === 0) {
        throw new Error('A batch with no calls cannot be signed');
    }
    return calls;
}

/**
 * What is signed for the relay: its charge and the trade's calls in one atomic batch. The chain
 * refuses a batch directly inside a batch, so a trade of several calls gives its calls to this
 * one. A relay that charges nothing needs no payment: batching a zero transfer with the trade
 * would cost a fee to move nothing.
 */
export function buildRelayedMethod(
    builders: Pick<SwapFeeSource, 'buildTransferMethod' | 'buildBatchAllMethod'>,
    trade: TransactionMethod,
    relay: TaoNetworkRelay
): TransactionMethod {
    if (relay.feeAddress === null || relay.feeRao <= 0n) return trade;
    return builders.buildBatchAllMethod([
        builders.buildTransferMethod({ dest: relay.feeAddress, amount: relay.feeRao }),
        ...callsOfTrade(trade),
    ]);
}

/**
 * Two trades with the same shape cost the same, whatever the amounts are.
 *
 * The signer is part of the shape because the estimate is taken against their account, and
 * the mode is part of it because each mode signs something different: a bare call, a batch
 * carrying the relay's fee, or a call plus a wrapper around it.
 */
export function swapFeeKey(
    calls: readonly SwapCallPlan[],
    mode: SwapMevMode,
    address: string | null,
    /** Who is paid and how much, which is inside the batch the user signs. */
    relay: TaoNetworkRelay | null,
    profile: TransactionSigningProfile = 'standard',
    wrapperAddress?: string | null
): string {
    if (calls.length === 0) return 'none';
    // The relay is part of the shape too: its fee transfer is one of the signed calls, so
    // a relay swapped or repriced under an open form must not keep the old estimate.
    const courier = relay === null ? 'no-relay' : `${relay.feeAddress ?? 'free'}:${relay.feeRao}`;
    // Every call's name, not the first one's: a batch drawn from several validators mixes
    // in-place swaps with hotkey moves, and the two are priced differently.
    const shape = calls.map(planned => planned.call).join('+');
    return `${shape}:${calls.length}:${mode}:${address ?? 'nobody'}:${courier}:${profile}:${wrapperAddress ?? 'trader'}`;
}

/**
 * What a trade costs in each mode.
 *
 * - off: the call, and nothing else.
 * - external: the batch that actually gets signed — the relay's fee transfer plus the trade's
 *   calls — and then the relay's charge itself.
 * - direct and personal: two extrinsics reach the chain and both are paid for. The author
 *   is compensated for decrypting by the wrapper's own fee; it does not make the inner
 *   free. Personal mode pays the wrapper from the user's other account, which is still
 *   the user's money, so the sum is what to show.
 */
export interface SwapFeeEstimate {
    /** Everything the trade costs, across both accounts. This is what the review shows. */
    readonly totalRao: bigint;
    /**
     * The part of it that the wrapper costs, which in personal mode leaves the relay
     * account rather than the trading one. Zero when there is no separate wrapper.
     */
    readonly wrapperRao: bigint;
    /** What the total is made of, and whose balance pays each part. Sums to `totalRao`. */
    readonly components: readonly SwapFeeComponent[];
}

/** Whose balance a part of the fee leaves: the account trading, or its relay account. */
export type SwapFeePayer = 'trader' | 'relay_account';

export interface SwapFeeComponent {
    /**
     * - `network`: the fee for what the trader signs — the call, or the relay's batch;
     * - `relay_charge`: the TAOApp relay's own charge, carried inside that batch;
     * - `wrapper`: the fee for the encrypted envelope, signed by whoever sends it.
     */
    readonly kind: 'network' | 'relay_charge' | 'wrapper';
    readonly amountRao: bigint;
    readonly payer: SwapFeePayer;
}

function estimateFrom(components: SwapFeeComponent[]): SwapFeeEstimate {
    return {
        totalRao: components.reduce((sum, part) => sum + part.amountRao, 0n),
        wrapperRao: components
            .filter(part => part.kind === 'wrapper')
            .reduce((sum, part) => sum + part.amountRao, 0n),
        components,
    };
}

export async function estimateFeeForMode(
    subtensor: SwapFeeSource,
    input: {
        address: string;
        method: TransactionMethod;
        mode: SwapMevMode;
        relay: TaoNetworkRelay | null;
        /**
         * The wrapper's price when the caller already holds it — the one a personal relay's
         * balance was judged against — so the breakdown shows the figure the decision used.
         */
        knownWrapperRao?: bigint | null;
        profile?: TransactionSigningProfile;
        wrapperAddress?: string | null;
    }
): Promise<SwapFeeEstimate | null> {
    if (input.profile === 'ledger' && input.mode === 'personal' && !input.wrapperAddress)
        return null;
    if (input.mode === 'external') {
        const relay = input.relay;
        if (!relay) return null;
        // Priced over what is actually signed.
        const signed = buildRelayedMethod(subtensor, input.method, relay);
        const estimated = await subtensor.estimateFeeRao(input.address, signed, input.profile);
        if (estimated === null) return null;
        // The relay's charge is inside the batch the user signs, so it is theirs to pay.
        return estimateFrom([
            { kind: 'network', amountRao: estimated, payer: 'trader' },
            ...(relay.feeRao > 0n
                ? [
                      {
                          kind: 'relay_charge' as const,
                          amountRao: relay.feeRao,
                          payer: 'trader' as const,
                      },
                  ]
                : []),
        ]);
    }

    const inner = await subtensor.estimateFeeRao(input.address, input.method, input.profile);
    if (inner === null) return null;
    const network: SwapFeeComponent = { kind: 'network', amountRao: inner, payer: 'trader' };
    if (input.mode === 'off') return estimateFrom([network]);

    const wrapper =
        input.knownWrapperRao ??
        (await subtensor.estimateShieldWrapperFeeRao(
            input.mode === 'personal' ? (input.wrapperAddress ?? input.address) : input.address,
            input.method,
            input.mode === 'personal' ? 'standard' : input.profile,
            { address: input.address, profile: input.profile }
        ));
    if (wrapper === null) return null;
    return estimateFrom([
        network,
        {
            kind: 'wrapper',
            amountRao: wrapper,
            // Personal mode is the one where another account of the user's signs the envelope.
            payer: input.mode === 'personal' ? 'relay_account' : 'trader',
        },
    ]);
}

/**
 * The part of the fee the trading account pays out of its own balance.
 *
 * Only personal mode moves the wrapper's share onto another account. Everything that
 * reserves TAO for the trader — MAX, the "amount plus fee" gate — has to use this and not
 * the total, or it withholds money the trader is free to spend.
 */
export function traderFeeShareRao(
    fee: { feeRao: bigint | null; wrapperFeeRao: bigint },
    mode: SwapMevMode
): bigint | null {
    if (fee.feeRao === null) return null;
    return mode === 'personal' ? fee.feeRao - fee.wrapperFeeRao : fee.feeRao;
}
