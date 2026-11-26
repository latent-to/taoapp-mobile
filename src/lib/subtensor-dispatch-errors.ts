import type { DispatchError } from '@polkadot/types/interfaces/system';

import type { SubtensorErrorEntry } from '@/src/types';
import { offers } from '@/src/backendless/features';
import { chainRefusalCopy } from './transaction-copy';

export const STAKING_DISABLED_MESSAGE = 'Staking disabled';

export interface DispatchErrorNetworkScope {
    readonly generation: number;
    readonly genesisHash: string;
    readonly backendIdentity: string;
}

/** In-memory map value: same fields as API row, without `index` (key is string index). */
type SubtensorErrorLookup = Pick<SubtensorErrorEntry, 'error' | 'description'>;

interface ScopedSubtensorErrors {
    readonly byIndex: Record<string, SubtensorErrorLookup>;
    readonly byNameLength: SubtensorErrorLookup[];
}

const scopedErrors = new Map<string, ScopedSubtensorErrors>();
const prefetchPromises = new Map<string, Promise<void>>();
let activeScope: DispatchErrorNetworkScope | null = null;
const tableKey = (scope: DispatchErrorNetworkScope) =>
    [scope.genesisHash, scope.backendIdentity, 'dispatch-errors', 'v1'].join(':');
const pendingKey = (scope: DispatchErrorNetworkScope) =>
    [tableKey(scope), 'generation', scope.generation].join(':');
const isActiveScope = (scope: DispatchErrorNetworkScope) =>
    activeScope?.generation === scope.generation &&
    activeScope.genesisHash === scope.genesisHash &&
    activeScope.backendIdentity === scope.backendIdentity;
const activeErrors = () => (activeScope ? scopedErrors.get(tableKey(activeScope)) : undefined);

export function setActiveSubtensorErrorScope(scope: DispatchErrorNetworkScope | null): void {
    activeScope = scope;
}

/**
 * Replace in-memory lookups (e.g. after `fetchSubtensorErrors()`).
 */
export function loadSubtensorErrorsFromApiResponse(
    rows: SubtensorErrorEntry[],
    scope = activeScope
): void {
    if (!scope) return;
    const next: Record<string, SubtensorErrorLookup> = {};
    for (const r of rows) {
        next[String(r.index)] = { error: r.error, description: r.description };
    }
    scopedErrors.set(tableKey(scope), {
        byIndex: next,
        byNameLength: Object.values(next).sort((a, b) => b.error.length - a.error.length),
    });
}

/**
 * Loads subtensor error names/descriptions from the API once; safe to call multiple times.
 */
export async function prefetchSubtensorErrors(
    capabilities: { api: boolean },
    scope = activeScope
): Promise<void> {
    if (!offers(capabilities, 'dispatchErrorNames')) return;
    if (!scope) return;
    if (scopedErrors.has(tableKey(scope))) return;
    const requestKey = pendingKey(scope);
    const existing = prefetchPromises.get(requestKey);
    if (existing) return existing;
    const pending = (async () => {
        try {
            const { fetchSubtensorErrors } = await import('./tao-api-service');
            const rows = await fetchSubtensorErrors();
            if (isActiveScope(scope)) {
                loadSubtensorErrorsFromApiResponse(rows, scope);
            }
        } catch {
            // The next call may retry this scope.
        } finally {
            prefetchPromises.delete(requestKey);
        }
    })();
    prefetchPromises.set(requestKey, pending);
    return pending;
}

/**
 * Decode pallet error index from ModuleError.error bytes (Substrate frame).
 */
export function decodePalletErrorIndex(errorBytes: Uint8Array): number {
    if (errorBytes.length === 0) return 0;
    if (errorBytes.length >= 4) {
        const u32 = new DataView(errorBytes.buffer, errorBytes.byteOffset, 4).getUint32(0, true);
        if (activeErrors()?.byIndex[String(u32)]) return u32;
    }
    return errorBytes[0];
}

export function lookupSubtensorErrorDescription(errorIndex: number): string | null {
    const entry = activeErrors()?.byIndex[String(errorIndex)];
    return entry?.description ?? null;
}

export function lookupSubtensorErrorName(errorIndex: number): string | null {
    const entry = activeErrors()?.byIndex[String(errorIndex)];
    return entry?.error ?? null;
}

/**
 * A Proxy, Multisig or call-filter refusal named by the chain's own metadata — no backend, so it
 * reads the same on every network — in the words `transaction-copy` gives it. Null for any other
 * error, or one the metadata cannot name.
 */
function proxyMultisigRefusalOf(
    dispatchError: DispatchError
): { message: string; errorName: string } | null {
    try {
        const { section, name } = dispatchError.registry.findMetaError(dispatchError.asModule);
        const pallet = section.charAt(0).toUpperCase() + section.slice(1);
        const copy = chainRefusalCopy(pallet, name);
        return copy ? { message: copy.sentence, errorName: `${pallet}.${name}` } : null;
    } catch {
        return null;
    }
}

/**
 * The runtime's own words for a module error — the name and doc sentence the chain's
 * metadata carries — so every network reads words without a backend. Null when the
 * metadata cannot name it.
 */
function metadataErrorOf(
    dispatchError: DispatchError
): { message: string; errorName: string } | null {
    try {
        const { section, name, docs } = dispatchError.registry.findMetaError(
            dispatchError.asModule
        );
        const pallet = section.charAt(0).toUpperCase() + section.slice(1);
        const doc = (docs ?? [])
            .map(line => String(line).trim())
            .filter(Boolean)
            .join(' ');
        const sentence = doc.length > 0 ? (doc.endsWith('.') ? doc : `${doc}.`) : null;
        return {
            message: sentence ?? `The chain refused this transaction (${pallet}.${name}).`,
            errorName: `${pallet}.${name}`,
        };
    } catch {
        return null;
    }
}

/**
 * Human-readable message for a Substrate DispatchError: curated copy first, then the
 * runtime metadata's own words, never a bare index — numbers go to the log only.
 */
export function formatDispatchErrorForUser(
    dispatchError: DispatchError,
    subtensorPalletIndex: number
): { message: string; errorName?: string } {
    try {
        if (dispatchError.isModule) {
            const { index, error } = dispatchError.asModule;
            const errBytes = new Uint8Array(error.toU8a());
            const errIdx = decodePalletErrorIndex(errBytes);
            if (Number(index) === subtensorPalletIndex) {
                const desc = lookupSubtensorErrorDescription(errIdx);
                const name = lookupSubtensorErrorName(errIdx);
                if (desc) return { message: desc, errorName: name ?? undefined };
            }
            const refusal = proxyMultisigRefusalOf(dispatchError);
            if (refusal) return refusal;
            const named = metadataErrorOf(dispatchError);
            if (named) return named;
            console.warn(`[DispatchError] unnamed module error: module ${index}, error ${errIdx}`);
            return {
                message: 'The chain refused this transaction.',
            };
        }
        if (dispatchError.isToken) {
            return { message: `Transaction failed: ${dispatchError.toString()}` };
        }
        if (dispatchError.isArithmetic) {
            return { message: `Transaction failed: ${dispatchError.toString()}` };
        }
        return { message: dispatchError.toString() };
    } catch {
        return { message: dispatchError.toString() };
    }
}

/**
 * Match a Subtensor error name in a thrown error string (e.g. from wallet / RPC).
 */
export function parseSubtensorErrorFromMessage(errorMessage: string): string | null {
    for (const entry of activeErrors()?.byNameLength ?? []) {
        if (errorMessage.includes(entry.error)) return entry.description;
    }
    return null;
}
