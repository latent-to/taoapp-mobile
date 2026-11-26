/**
 * The debounced quote: what the user gets out, what it costs in price impact, and the
 * limit price that will actually guard the trade.
 *
 * Two properties matter more than anything else here.
 *
 * `isCurrent` — the quote carries the identity of the form it was computed for. The
 * moment the form moves, the quote is stale and cannot be signed. Without that link a
 * stale figure could sit on screen next to a live button.
 *
 * Fail closed — a failed simulation sets `failed`, never a zero. A zero reads as a real
 * quote of nothing, and would let the form offer a trade it never priced.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import {
    calcLimitPriceFallbackStake,
    calcLimitPriceFallbackSwap,
    calcLimitPriceFallbackUnstake,
    limitPriceAt,
    type LimitBasis,
} from '@/src/lib/swap/limit-price';
import { calcPriceImpact, type PriceImpact } from '@/src/lib/swap/price-impact';
import { buildQuotePlan, planLegPrices, type QuotePlan } from '@/src/lib/swap/quote-plan';
import type { SwapRoute } from '@/src/lib/swap/route';
import { RAO_PER_TAO } from '@/src/lib/swap/amount';

/** Long enough that typing does not fire a call per keystroke, short enough to feel live. */
const SIMULATE_DEBOUNCE_MS = 300;

export interface SwapQuote {
    /** What the destination side receives, in its own unit. */
    estimatedOutputRao: bigint | null;
    /** What the source side must supply, when the user typed the output instead. */
    estimatedInputRao: bigint | null;
    /**
     * The trade measured in TAO: the input on a stake, the output on an unstake, the
     * middle leg on a swap. The chain's minimum-stake rule is a TAO figure, so this is
     * what the form holds against it. Null when nothing has priced the trade in TAO.
     */
    taoLegRao: bigint | null;
    sourceImpact: PriceImpact | null;
    destImpact: PriceImpact | null;
    limitPriceRao: string | null;
    /**
     * What `limitPriceRao` was built from, so the same limit can be read at another
     * slippage without simulating again (the gear's figure). Null when no simulation
     * priced the trade — nothing typed, no pool crossed, or the simulation failed.
     */
    limitBasis: LimitBasis | null;
    loading: boolean;
    /** The quote matches the form as it stands right now. */
    isCurrent: boolean;
    failed: boolean;
}

export interface UseSwapQuoteParams {
    route: SwapRoute | null;
    amountRao: bigint;
    outputRao: bigint;
    lastEditedField: 'input' | 'output';
    /** netuid → TAO rao per whole alpha: the spot every figure here is computed from. */
    alphaPricesRao: Readonly<Record<string, bigint>>;
    slippagePercent: number;
    /** False while the host is off screen — no simulation, no debounce. */
    active: boolean;
}

const IDLE: SwapQuote = {
    estimatedOutputRao: null,
    estimatedInputRao: null,
    taoLegRao: null,
    sourceImpact: null,
    destImpact: null,
    limitPriceRao: null,
    limitBasis: null,
    loading: false,
    isCurrent: true,
    failed: false,
};

/**
 * `rao · price` (or `rao / price`), exactly, with the price in TAO rao per whole alpha; the
 * one rounding is down, to the rao. Zero without a usable price.
 */
function scaleByPrice(rao: bigint, priceRao: bigint, invert = false): bigint {
    if (priceRao <= 0n) return 0n;
    return invert ? (rao * RAO_PER_TAO) / priceRao : (rao * priceRao) / RAO_PER_TAO;
}

export function useSwapQuote(params: UseSwapQuoteParams): SwapQuote {
    const subtensor = useContext(SubtensorContext);
    const [quote, setQuote] = useState<SwapQuote>(IDLE);
    const [resolvedKey, setResolvedKey] = useState<string | null>(null);

    const plan = buildQuotePlan(params.route);
    // Priced off the plan's legs, never the route's fields: a stake keeps its target in
    // `selectedNetuid` and leaves `destinationNetuid` null, so pricing off the route would
    // hand every buy a spot of 1.
    const { sourcePriceRao, destPriceRao } = planLegPrices(plan, params.alphaPricesRao);
    // A buy leg with no sale leg is signed two different ways: a stake signs
    // `add_stake_limit`, whose limit is τ per alpha, while a swap out of Root signs
    // `swap_stake_limit`, whose Root corner reads the limit inverted — alpha per τ.
    const swapFromRoot =
        plan.kind === 'legs' && plan.source === null && params.route?.operation === 'swap';

    const queryKey = JSON.stringify([
        params.route?.operation ?? null,
        params.route?.selectedNetuid ?? null,
        params.route?.destinationNetuid ?? null,
        params.amountRao.toString(),
        params.outputRao.toString(),
        params.lastEditedField,
        sourcePriceRao.toString(),
        destPriceRao.toString(),
        params.slippagePercent,
    ]);

    const latestKey = useRef(queryKey);
    latestKey.current = queryKey;

    useEffect(() => {
        if (!params.active) return;

        const settle = (next: Omit<SwapQuote, 'isCurrent'>) => {
            setQuote({ ...next, isCurrent: true });
            setResolvedKey(queryKey);
        };

        const drivingRao = params.lastEditedField === 'input' ? params.amountRao : params.outputRao;
        if (plan.kind === 'unavailable' || drivingRao <= 0n) {
            settle({ ...IDLE, loading: false });
            return;
        }

        if (plan.kind === 'identity') {
            settle({
                estimatedOutputRao:
                    params.lastEditedField === 'input' ? params.amountRao : params.outputRao,
                estimatedInputRao: params.lastEditedField === 'output' ? params.outputRao : null,
                // Root alpha is TAO one for one; a validator move inside another subnet
                // never passes through TAO here, so its TAO worth is not known.
                taoLegRao: params.route?.selectedNetuid === 0 ? drivingRao : null,
                sourceImpact: null,
                destImpact: null,
                limitPriceRao: null,
                limitBasis: null,
                loading: false,
                failed: false,
            });
            return;
        }

        // Reverse entry: derive the input from spot first, then price that input properly.
        const inputRao =
            params.lastEditedField === 'input'
                ? params.amountRao
                : reverseInputFromSpot(plan, params.outputRao, sourcePriceRao, destPriceRao);

        if (inputRao <= 0n) {
            settle({ ...IDLE, loading: false });
            return;
        }

        let cancelled = false;
        setQuote(previous => ({
            ...previous,
            loading: previous.estimatedOutputRao === null,
            isCurrent: false,
        }));

        const timer = setTimeout(() => {
            void runSimulation({
                plan,
                swapFromRoot,
                inputRao,
                sourcePriceRao,
                destPriceRao,
                slippagePercent: params.slippagePercent,
                subtensor,
            })
                .then(result => {
                    if (cancelled || latestKey.current !== queryKey) return;
                    settle({
                        ...result,
                        estimatedInputRao: params.lastEditedField === 'output' ? inputRao : null,
                        loading: false,
                    });
                })
                .catch(() => {
                    if (cancelled || latestKey.current !== queryKey) return;
                    settle({
                        estimatedOutputRao: null,
                        estimatedInputRao: null,
                        taoLegRao: null,
                        sourceImpact: null,
                        destImpact: null,
                        limitPriceRao: fallbackLimitPrice(
                            plan,
                            swapFromRoot,
                            sourcePriceRao,
                            destPriceRao,
                            params.slippagePercent
                        ),
                        limitBasis: null,
                        loading: false,
                        failed: true,
                    });
                });
        }, SIMULATE_DEBOUNCE_MS);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
        // `queryKey` is the whole dependency: it is built from every input above.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [queryKey, params.active, subtensor]);

    return { ...quote, isCurrent: resolvedKey === queryKey };
}

/** Exported for its exactness tests; the hook is its one caller. */
export function reverseInputFromSpot(
    plan: QuotePlan,
    outputRao: bigint,
    sourcePriceRao: bigint,
    destPriceRao: bigint
): bigint {
    if (plan.kind !== 'legs') return 0n;
    // Stake: output is alpha, input is TAO — multiply by the destination price.
    if (plan.source === null) return scaleByPrice(outputRao, destPriceRao);
    // Unstake: output is TAO, input is alpha — divide by the source price.
    if (plan.dest === null) return scaleByPrice(outputRao, sourcePriceRao, true);
    // Swap: destination alpha back to source alpha through both prices — one exact
    // fraction, rounded once, not two roundings in a row.
    if (sourcePriceRao <= 0n || destPriceRao <= 0n) return 0n;
    return (outputRao * destPriceRao) / sourcePriceRao;
}

function fallbackLimitPrice(
    plan: QuotePlan,
    swapFromRoot: boolean,
    sourcePriceRao: bigint,
    destPriceRao: bigint,
    slippagePercent: number
): string | null {
    if (plan.kind !== 'legs') return null;
    if (plan.source === null) {
        // Root's own price is 1, so the swap fallback's ratio is 1/destPriceRao — alpha
        // per τ, the way swap_stake_limit reads a Root origin's guard.
        return swapFromRoot
            ? calcLimitPriceFallbackSwap(sourcePriceRao, destPriceRao, slippagePercent)
            : calcLimitPriceFallbackStake(destPriceRao, slippagePercent);
    }
    if (plan.dest === null) return calcLimitPriceFallbackUnstake(sourcePriceRao, slippagePercent);
    return calcLimitPriceFallbackSwap(sourcePriceRao, destPriceRao, slippagePercent);
}

async function runSimulation(args: {
    plan: QuotePlan;
    /** The buy is signed as `swap_stake_limit` from Root, whose guard is inverted. */
    swapFromRoot: boolean;
    inputRao: bigint;
    sourcePriceRao: bigint;
    destPriceRao: bigint;
    slippagePercent: number;
    subtensor: React.ContextType<typeof SubtensorContext>;
}): Promise<Omit<SwapQuote, 'isCurrent' | 'loading' | 'estimatedInputRao'>> {
    const {
        plan,
        swapFromRoot,
        inputRao,
        sourcePriceRao,
        destPriceRao,
        slippagePercent,
        subtensor,
    } = args;
    if (plan.kind !== 'legs' || !subtensor) throw new Error('No simulation to run');

    // Selling into TAO, either as the whole trade or as the first half of a swap.
    let taoRao = inputRao;
    let sourceImpact: PriceImpact | null = null;
    if (plan.source !== null) {
        taoRao = await subtensor.simSwapAlphaForTao(plan.source, inputRao);
        sourceImpact = calcPriceImpact({
            actualOutputRao: taoRao,
            inputRao,
            spotPriceRao: sourcePriceRao,
            isSelling: true,
        });
        if (plan.dest === null) {
            const limitBasis: LimitBasis = {
                source: plan.source,
                dest: null,
                swapFromRoot: false,
                inputRao,
                outputRao: taoRao,
                sourcePriceRao,
                destPriceRao,
            };
            return {
                estimatedOutputRao: taoRao,
                taoLegRao: taoRao,
                sourceImpact,
                destImpact: null,
                limitPriceRao: limitPriceAt(limitBasis, slippagePercent),
                limitBasis,
                failed: false,
            };
        }
    }

    const alphaRao = await subtensor.simSwapTaoForAlpha(plan.dest!, taoRao);
    const destImpact = calcPriceImpact({
        actualOutputRao: alphaRao,
        inputRao: taoRao,
        spotPriceRao: destPriceRao,
        isSelling: false,
    });

    const limitBasis: LimitBasis = {
        source: plan.source,
        dest: plan.dest,
        swapFromRoot,
        inputRao,
        outputRao: alphaRao,
        sourcePriceRao,
        destPriceRao,
    };
    return {
        estimatedOutputRao: alphaRao,
        // On a stake this is the TAO being spent; on a swap, the TAO the sale produced
        // before it was spent on the destination.
        taoLegRao: taoRao,
        sourceImpact,
        destImpact,
        limitPriceRao: limitPriceAt(limitBasis, slippagePercent),
        limitBasis,
        failed: false,
    };
}
