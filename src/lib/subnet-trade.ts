import { decodeRuntimeApiResult } from './runtime-api-v15';
const RAO_PER_TAO = 1_000_000_000;

export interface SubnetTradeItem {
    readonly netuid: number;
    readonly subnetName: string;
    readonly tokenSymbol: string;
    readonly price: number;
    readonly alphaLiquidity: number;
    readonly isActiveDiscover?: boolean;
}

export interface BackendSubnetTradeSource {
    readonly netuid: number;
    readonly subnet_name?: string | null;
    readonly symbol?: string | null;
    readonly price: number;
    readonly alpha_in?: number | null;
}

export function resolveSubnetTradePresentation({
    useBackend,
    backendItems,
    directItems,
}: {
    useBackend: boolean;
    backendItems: readonly BackendSubnetTradeSource[];
    directItems: readonly SubnetTradeItem[];
}): SubnetTradeItem[] {
    const selected = useBackend
        ? backendItems.map(item => ({
              netuid: item.netuid,
              subnetName: item.subnet_name || `Subnet ${item.netuid}`,
              tokenSymbol: item.symbol || (item.netuid === 0 ? 'TAO' : `SN${item.netuid}`),
              price: item.netuid === 0 ? 1 : item.price,
              alphaLiquidity: item.alpha_in ?? 0,
          }))
        : [...directItems];
    const root = selected.find(item => item.netuid === 0) ?? {
        netuid: 0,
        subnetName: 'Root',
        tokenSymbol: 'TAO',
        price: 1,
        alphaLiquidity: 0,
    };
    return [root, ...selected.filter(item => item.netuid !== 0)];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

const decodeText = (value: unknown): string => {
    if (typeof value === 'string' && !value.startsWith('0x')) return value.trim();
    const bytes =
        value instanceof Uint8Array
            ? value
            : Array.isArray(value) && value.every(item => Number.isInteger(item))
              ? new Uint8Array(value as number[])
              : typeof value === 'string' && /^0x(?:[0-9a-fA-F]{2})*$/.test(value)
                ? new Uint8Array(
                      value
                          .slice(2)
                          .match(/.{2}/g)
                          ?.map(byte => Number.parseInt(byte, 16)) ?? []
                  )
                : null;
    return bytes ? new TextDecoder('utf-8', { fatal: false }).decode(bytes).trim() : '';
};

const integer = (value: unknown): number | null => {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 0xffff ? parsed : null;
};

const raoToTao = (value: unknown): number => {
    const parsed = typeof value === 'bigint' ? value : BigInt(String(value ?? 0));
    const whole = parsed / BigInt(RAO_PER_TAO);
    if (whole > BigInt(Number.MAX_SAFE_INTEGER)) return Number.NaN;
    return Number(whole) + Number(parsed % BigInt(RAO_PER_TAO)) / RAO_PER_TAO;
};

export function decodeSubnetTradeRuntimeResults(
    metadataHex: string,
    dynamicResultHex: string,
    pricesResultHex: string
): SubnetTradeItem[] {
    const dynamic = decodeRuntimeApiResult(
        metadataHex,
        'SubnetInfoRuntimeApi',
        'get_all_dynamic_info',
        dynamicResultHex
    );
    const prices = decodeRuntimeApiResult(
        metadataHex,
        'SwapRuntimeApi',
        'current_alpha_price_all',
        pricesResultHex
    );
    return mergeSubnetTradeItems(dynamic, prices);
}

/**
 * Just the price vector, netuid → TAO per alpha.
 *
 * The swap quote needs the pool's marginal price and nothing else. Decoding the full
 * trade payload for it would drag in `get_all_dynamic_info` — every subnet's identity,
 * logo and description — on a network that already has that data from the backend.
 * Metadata-driven like every other decode here; no hand-written byte layout.
 */
/** The chain's own u64: rao of TAO per one whole alpha, exactly as it was sent. */
const raoOf = (value: unknown): bigint | null => {
    try {
        const parsed = typeof value === 'bigint' ? value : BigInt(String(value ?? ''));
        return parsed > 0n ? parsed : null;
    } catch {
        return null;
    }
};

/**
 * netuid → TAO rao per one whole alpha, as the pool quotes it — kept as the integer the
 * chain sent, never turned into a float on the way to a calculation.
 */
export function decodeSubnetAlphaPrices(
    metadataHex: string,
    pricesResultHex: string
): Record<string, bigint> {
    const prices = decodeRuntimeApiResult(
        metadataHex,
        'SwapRuntimeApi',
        'current_alpha_price_all',
        pricesResultHex
    );
    if (!Array.isArray(prices)) throw new Error('Subtensor price runtime response is not an array');
    const result: Record<string, bigint> = {};
    for (const value of prices) {
        if (!isRecord(value)) continue;
        const netuid = integer(value.netuid);
        if (netuid === null) continue;
        // Root has no pool; it converts one-for-one by definition.
        const priceRao = netuid === 0 ? BigInt(RAO_PER_TAO) : raoOf(value.price);
        if (priceRao !== null) result[String(netuid)] = priceRao;
    }
    return result;
}

export function mergeSubnetTradeItems(dynamic: unknown, prices: unknown): SubnetTradeItem[] {
    if (!Array.isArray(dynamic) || !Array.isArray(prices)) {
        throw new Error('Subtensor trade runtime response is not an array');
    }
    const priceByNetuid = new Map<number, number>();
    for (const value of prices) {
        if (!isRecord(value)) continue;
        const netuid = integer(value.netuid);
        if (netuid !== null) priceByNetuid.set(netuid, raoToTao(value.price));
    }
    const items: SubnetTradeItem[] = [];
    for (const value of dynamic) {
        if (!isRecord(value)) continue;
        const netuid = integer(value.netuid);
        if (netuid === null) continue;
        const price = netuid === 0 ? 1 : priceByNetuid.get(netuid);
        if (price === undefined || !Number.isFinite(price)) continue;
        items.push({
            netuid,
            subnetName: decodeText(value.subnetName ?? value.subnet_name) || `Subnet ${netuid}`,
            tokenSymbol:
                decodeText(value.tokenSymbol ?? value.token_symbol) ||
                (netuid === 0 ? 'TAO' : `SN${netuid}`),
            price,
            alphaLiquidity: raoToTao(value.alphaIn ?? value.alpha_in),
            isActiveDiscover:
                netuid !== 0 &&
                Number(value.tempo ?? 0) > 0 &&
                (raoToTao(value.taoIn ?? value.tao_in) > 0 ||
                    raoToTao(value.alphaIn ?? value.alpha_in) > 0),
        });
    }
    if (!items.some(item => item.netuid === 0)) {
        items.unshift({
            netuid: 0,
            subnetName: 'Root',
            tokenSymbol: 'TAO',
            price: 1,
            alphaLiquidity: 0,
            isActiveDiscover: false,
        });
    }
    return items.sort((left, right) => left.netuid - right.netuid);
}
