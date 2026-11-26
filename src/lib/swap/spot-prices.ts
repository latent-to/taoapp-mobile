/**
 * Which price the swap quote treats as "spot".
 *
 * Price impact is `expected_at_spot / actual_from_pool − 1`. `actual` comes from the chain
 * AMM simulation, so `spot` has to be the pool's own marginal price (`tao_in / alpha_in`,
 * i.e. `SwapRuntimeApi_current_alpha_price_all`) or the two disagree and the figure stops
 * meaning "impact". Measured on Finney: the chain price equals the pool's marginal ratio
 * exactly, while the backend screener price is a different, lagging series — feeding it in
 * produces phantom impact, including impossible negative values.
 *
 * The backend price still fills any netuid the chain fetch has not delivered yet, so the
 * form is never dead while prices load; the chain price wins wherever it exists.
 */
import { RAO_PER_TAO } from './amount';
import { priceRaoOfNumber } from './rational';

const ROOT_KEY = '0';

/**
 * Where a netuid's spot came from: read off the chain during this visit (`live`), read off
 * the chain before it (`previous` — a price the quote keeps using until the refresh lands),
 * or taken from the backend screener (`backend`) because the chain has not given one.
 * Only `live` is the pool's price now; the other two are shown with a warning.
 */
export type SpotPriceSource = 'live' | 'previous' | 'backend';

export interface SpotPrices {
    /** netuid → TAO rao per one whole alpha — the price every calculation is made from. */
    readonly rao: Readonly<Record<string, bigint>>;
    readonly source: Readonly<Record<string, SpotPriceSource>>;
}

export function resolveSpotPrices(
    displayPrices: Readonly<Record<string, number>>,
    chainPricesRao: Readonly<Record<string, bigint>> | null,
    chainLive: boolean
): SpotPrices {
    const rao: Record<string, bigint> = {};
    const source: Record<string, SpotPriceSource> = {};
    // The backend's price turned into rao at once, so from here on it is one kind of number.
    for (const [netuid, price] of Object.entries(displayPrices)) {
        const priceRao = priceRaoOfNumber(price);
        if (priceRao === null) continue;
        rao[netuid] = priceRao;
        source[netuid] = 'backend';
    }
    if (chainPricesRao) {
        for (const [netuid, priceRao] of Object.entries(chainPricesRao)) {
            if (priceRao <= 0n) continue;
            rao[netuid] = priceRao;
            source[netuid] = chainLive ? 'live' : 'previous';
        }
    }
    // Root has no pool: one for one by definition, the same from every source, never stale.
    rao[ROOT_KEY] = RAO_PER_TAO;
    source[ROOT_KEY] = 'live';
    return { rao, source };
}

/**
 * The spot for a page's subnet list: each subnet's own (backend or direct) price, the
 * chain's wherever it has one. One composition for every page that values holdings.
 */
export function resolveSubnetSpotPrices(
    subnets: readonly { readonly netuid: number; readonly price: number }[],
    chainPricesRao: Readonly<Record<string, bigint>> | null,
    chainLive: boolean
): SpotPrices {
    const displayPrices: Record<string, number> = {};
    for (const subnet of subnets) displayPrices[String(subnet.netuid)] = subnet.price;
    return resolveSpotPrices(displayPrices, chainPricesRao, chainLive);
}

/** The display figure of a rao price: TAO per alpha as a number, for the screen only. */
export function spotPriceNumbers(prices: Readonly<Record<string, bigint>>): Record<string, number> {
    const numbers: Record<string, number> = {};
    for (const [netuid, priceRao] of Object.entries(prices)) {
        numbers[netuid] = Number(priceRao) / 1e9;
    }
    return numbers;
}
