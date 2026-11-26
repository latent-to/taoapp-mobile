/**
 * The chain's own proxy filter tables, as `ProxyFilterRuntimeApi` states them.
 *
 * The runtime generates this description from the same call groups its executable filter is
 * built from, so the wallet never keeps a table of its own: what a proxy type allows is read
 * here, for the runtime in front of it. Anything in an answer this module does not understand —
 * a filter mode, a constraint, a type the two methods disagree on — makes the whole answer
 * unusable. A partly read table would let a call through that the chain refuses, or refuse one
 * it allows; neither is shown to anyone.
 *
 * Pure: the client fetches the two results on one pinned block and hands their decoded JSON in.
 */
import { hexToString, isHex } from '@polkadot/util';

export const PROXY_FILTER_RUNTIME_API = 'ProxyFilterRuntimeApi';
/** Its id in a runtime's API list: blake2-64 of the name. */
export const PROXY_FILTER_RUNTIME_API_ID = '0xc0de4984d112f3b4';

/** Whether a runtime's `apis` list (id, version) carries the filter API. */
export function runtimeHasProxyFilters(apis: readonly (readonly [string, number])[]): boolean {
    return apis.some(
        ([id, version]) => id.toLowerCase() === PROXY_FILTER_RUNTIME_API_ID && version >= 1
    );
}
export const GET_PROXY_TYPES = 'get_proxy_types';
export const GET_PROXY_FILTERS = 'get_proxy_filters';
/** `Option<Vec<u8>>` None: every proxy type. */
export const ALL_PROXY_TYPES_ARGUMENT = '0x00';

export type ProxyCallConstraint =
    /** The call's numeric parameter must be strictly below `limit` (exact, in the call's unit). */
    | { readonly kind: 'param-less-than'; readonly param: string; readonly limit: bigint }
    /** The call's call-parameter must be exactly this pallet's call. */
    | {
          readonly kind: 'nested-call-must-be';
          readonly param: string;
          readonly pallet: string;
          readonly call: string;
      };

export interface ProxyFilterCall {
    readonly pallet: string;
    readonly palletIndex: number;
    readonly call: string;
    readonly callIndex: number;
    readonly constraint: ProxyCallConstraint | null;
}

export type ProxyFilterMode =
    | { readonly kind: 'allow-all' }
    | { readonly kind: 'allow'; readonly calls: readonly ProxyFilterCall[] };

export interface ProxyTypeFilter {
    /** The `ProxyType` index — how the chain encodes the type in a call. */
    readonly index: number;
    readonly name: string;
    /** Kept for old relations only; a deprecated type allows nothing. */
    readonly deprecated: boolean;
    readonly mode: ProxyFilterMode;
}

/** One runtime's filters: valid for exactly this chain and spec, read at this block. */
export interface ProxyFilterTable {
    readonly genesisHash: string;
    readonly specVersion: number;
    readonly blockHash: string;
    /** In `ProxyType` index order. */
    readonly types: readonly ProxyTypeFilter[];
}

export class ProxyFilterTableError extends Error {
    constructor(reason: string) {
        super(`Proxy filters could not be read: ${reason}`);
        this.name = 'ProxyFilterTableError';
    }
}

function fail(reason: string): never {
    throw new ProxyFilterTableError(reason);
}

function record(value: unknown, what: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        fail(`${what} is not an object`);
    return value as Record<string, unknown>;
}

/** `Vec<u8>` names arrive as hex; the runtime writes them as UTF-8 identifiers. */
function text(value: unknown, what: string): string {
    if (typeof value !== 'string' || !isHex(value)) fail(`${what} is not hex text`);
    const decoded = hexToString(value);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(decoded)) fail(`${what} is not an identifier`);
    return decoded;
}

function index(value: unknown, what: string, max: number): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) {
        fail(`${what} is not an index`);
    }
    return value;
}

/** A u128 from JSON: a safe number below 2^53, a hex string above it. Never a float. */
function u128(value: unknown, what: string): bigint {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
        return BigInt(value);
    if (typeof value === 'string' && /^0x[0-9a-fA-F]{1,32}$/.test(value)) return BigInt(value);
    fail(`${what} is not an exact integer`);
}

function bool(value: unknown, what: string): boolean {
    if (typeof value !== 'boolean') fail(`${what} is not a boolean`);
    return value;
}

/** The enum's one case, as `{ caseName: payload }`. */
function single(value: unknown, what: string): [string, unknown] {
    const entries = Object.entries(record(value, what));
    if (entries.length !== 1) fail(`${what} is not one case`);
    return entries[0];
}

function constraintOf(value: unknown, what: string): ProxyCallConstraint | null {
    if (value === null) return null;
    const [kind, payload] = single(value, what);
    const fields = record(payload, what);
    if (kind === 'paramLessThan') {
        return {
            kind: 'param-less-than',
            param: text(fields.paramName, `${what}.paramName`),
            limit: u128(fields.limit, `${what}.limit`),
        };
    }
    if (kind === 'nestedCallMustBe') {
        return {
            kind: 'nested-call-must-be',
            param: text(fields.paramName, `${what}.paramName`),
            pallet: text(fields.palletName, `${what}.palletName`),
            call: text(fields.callName, `${what}.callName`),
        };
    }
    return fail(`${what} has an unknown constraint "${kind}"`);
}

function callOf(value: unknown, what: string): ProxyFilterCall {
    const fields = record(value, what);
    return {
        pallet: text(fields.palletName, `${what}.palletName`),
        palletIndex: index(fields.palletIndex, `${what}.palletIndex`, 255),
        call: text(fields.callName, `${what}.callName`),
        callIndex: index(fields.callIndex, `${what}.callIndex`, 255),
        constraint: constraintOf(fields.constraint, `${what}.constraint`),
    };
}

function modeOf(value: unknown, what: string): ProxyFilterMode {
    const [kind, payload] = single(value, what);
    if (kind === 'allowAll') return { kind: 'allow-all' };
    if (kind === 'allow') {
        if (!Array.isArray(payload)) fail(`${what}.allow is not a list`);
        return { kind: 'allow', calls: payload.map((call, at) => callOf(call, `${what}[${at}]`)) };
    }
    return fail(`${what} has an unknown filter mode "${kind}"`);
}

/**
 * The table from the two decoded answers, read at the same block. `getProxyTypes` names the
 * types; `getProxyFilters` says what each allows. They must describe exactly the same types.
 */
export function parseProxyFilterTable(input: {
    readonly genesisHash: string;
    readonly specVersion: number;
    readonly blockHash: string;
    readonly proxyTypes: unknown;
    readonly proxyFilters: unknown;
}): ProxyFilterTable {
    if (!Array.isArray(input.proxyTypes) || input.proxyTypes.length === 0) {
        fail('get_proxy_types returned no types');
    }
    if (!Array.isArray(input.proxyFilters)) fail('get_proxy_filters returned no list');

    const named = input.proxyTypes.map((value, at) => {
        const fields = record(value, `type[${at}]`);
        return {
            index: index(fields.index, `type[${at}].index`, 255),
            name: text(fields.name, `type[${at}].name`),
            deprecated: bool(fields.deprecated, `type[${at}].deprecated`),
        };
    });
    const types = input.proxyFilters.map((value, at): ProxyTypeFilter => {
        const what = `filter[${at}]`;
        const fields = record(value, what);
        return {
            index: index(fields.proxyType, `${what}.proxyType`, 255),
            name: text(fields.name, `${what}.name`),
            deprecated: bool(fields.deprecated, `${what}.deprecated`),
            mode: modeOf(fields.filterMode, `${what}.filterMode`),
        };
    });

    if (types.length !== named.length) fail('the two methods list different types');
    const sorted = [...types].sort((a, b) => a.index - b.index);
    sorted.forEach((type, at) => {
        const counterpart = named.find(entry => entry.index === type.index);
        if (
            !counterpart ||
            counterpart.name !== type.name ||
            counterpart.deprecated !== type.deprecated ||
            (at > 0 && sorted[at - 1].index === type.index)
        ) {
            fail(`type ${type.index} is described differently by the two methods`);
        }
        // A deprecated type keeps its relations but allows nothing; anything else would mean
        // the chain changed what deprecation means.
        if (type.deprecated && !(type.mode.kind === 'allow' && type.mode.calls.length === 0)) {
            fail(`deprecated type ${type.name} allows calls`);
        }
    });

    return {
        genesisHash: input.genesisHash.toLowerCase(),
        specVersion: input.specVersion,
        blockHash: input.blockHash.toLowerCase(),
        types: sorted,
    };
}
