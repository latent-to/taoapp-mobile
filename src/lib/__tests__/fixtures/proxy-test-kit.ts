import type { ColdkeySwapState } from '../../chain-guards';
import { u8aToHex } from '@polkadot/util';
import { blake2AsHex, encodeAddress } from '@polkadot/util-crypto';
import { getLookupFn } from '@polkadot-api/metadata-builders';
import { decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import type { TransactionMethod } from '@/src/types/wallet';
import {
    parseProxyFilterTable,
    type ProxyFilterTable,
    type ProxyTypeFilter,
} from '../../proxy-filters';
import type { AccountProxies, ProxyRelation, PublicKeyHex } from '../../proxy-relations';
import type { RouteSnapshot } from '../../route-snapshot';
import type { EvaluationContext } from '../../proxy-filter-evaluator';
import { decodeRuntimeApiResult } from '../../runtime-api-v15';
import { createSubtensorCallDecoder, type CallStructure } from '../../subtensor-call-decoder';
import { createSubtensorCallEncoder } from '../../subtensor-call-encoder';
import dump from './proxy-filter-api-478-479.json';
import { subtensorMetadata479, subtensorMetadataV15Hex479 } from './subtensor-metadata';

export const GENESIS = `0x${'2f'.repeat(32)}`;

const metadata = subtensorMetadata479();
const encoder = createSubtensorCallEncoder(metadata);
const decoder = createSubtensorCallDecoder(metadata);
const metadataV15Hex = subtensorMetadataV15Hex479();

/** One live runtime's filter table, decoded by the 479 runtime's own types. */
export function filterTable(spec: '478' | '479'): ProxyFilterTable {
    return parseProxyFilterTable({
        genesisHash: GENESIS,
        specVersion: Number(spec),
        blockHash: dump[spec].blockHash,
        proxyTypes: decodeRuntimeApiResult(
            metadataV15Hex,
            'ProxyFilterRuntimeApi',
            'get_proxy_types',
            dump[spec].getProxyTypes
        ),
        proxyFilters: decodeRuntimeApiResult(
            metadataV15Hex,
            'ProxyFilterRuntimeApi',
            'get_proxy_filters',
            dump[spec].getProxyFilters,
            1
        ),
    });
}

/** A type of this table by its name, or null. */
export function proxyTypeByName(table: ProxyFilterTable, name: string): ProxyTypeFilter | null {
    return table.types.find(type => type.name === name) ?? null;
}

/** A method as the chain reads it: encoded by the wallet's encoder, read back by type. */
export function read(method: TransactionMethod): CallStructure {
    const result = decoder.readCall(encoder.encodeCall(method));
    if (result.status !== 'read') throw new Error(`unreadable: ${result.reason}`);
    return result.call;
}

export const hashOf = (method: TransactionMethod) => blake2AsHex(encoder.encodeCall(method), 256);

export const encode = (method: TransactionMethod) => u8aToHex(encoder.encodeCall(method));

/** Every call of the 479 runtime, as pallet/call names and indexes. */
export function allCalls(): {
    pallet: string;
    palletIndex: number;
    call: string;
    callIndex: number;
}[] {
    const unified = unifyMetadata(decAnyMetadata(metadata));
    const lookup = getLookupFn(unified);
    const calls: { pallet: string; palletIndex: number; call: string; callIndex: number }[] = [];
    for (const pallet of unified.pallets) {
        if (pallet.calls === undefined) continue;
        const entry = lookup(pallet.calls.type);
        if (entry.type !== 'enum') throw new Error(`${pallet.name} calls are not an enum`);
        for (const [call, variant] of Object.entries(entry.value)) {
            calls.push({
                pallet: pallet.name,
                palletIndex: pallet.index,
                call,
                callIndex: (variant as { idx: number }).idx,
            });
        }
    }
    return calls;
}

/** A distinct, valid account for a test: the public key of a name. */
export function key(name: string): PublicKeyHex {
    return blake2AsHex(name, 256);
}

export const ss58 = (publicKey: PublicKeyHex) => encodeAddress(publicKey, 42);

export const relation = (delegate: PublicKeyHex, proxyType: string, delay = 0): ProxyRelation => ({
    delegate,
    proxyType,
    delay,
});

/** Each real's relations, in the order given — tests give them in storage order. */
export function proxiesOf(
    entries: Record<PublicKeyHex, ProxyRelation[]>
): Map<PublicKeyHex, AccountProxies> {
    return new Map(
        Object.entries(entries).map(([real, relations]) => [
            real,
            {
                relations,
                depositRao:
                    relations.length === 0
                        ? 0n
                        : 60_000_000n + 33_000_000n * BigInt(relations.length),
            },
        ])
    );
}

/**
 * A snapshot as `collectRouteSnapshot` leaves it: every account named (the target, the reals,
 * their delegates and `known`) read — an empty relation list, no announcements, no consent, no
 * swap — unless said otherwise.
 */
export function snapshotOf(input: {
    target?: PublicKeyHex;
    genesisHash?: string;
    /** Multisigs whose definition the walk used; every account read, unless said. */
    walked?: PublicKeyHex[];
    known?: PublicKeyHex[];
    proxies?: Record<PublicKeyHex, ProxyRelation[]>;
    consents?: string[];
    coldkeySwap?: Record<PublicKeyHex, ColdkeySwapState>;
    unread?: PublicKeyHex[];
    safeModeUntil?: number | null;
    truncated?: boolean;
    /** Accounts the walk listed but never read (the depth cap): in `reached`, not `proxies`. */
    reachedOnly?: PublicKeyHex[];
    maxHops?: number;
    specVersion?: number;
    announcements?: RouteSnapshot['announcements'];
    blockNumber?: number;
}): RouteSnapshot {
    const target = input.target ?? key('target');
    const proxies = input.proxies ?? {};
    const accounts = new Set<PublicKeyHex>([target, ...(input.known ?? [])]);
    for (const [real, relations] of Object.entries(proxies)) {
        accounts.add(real);
        for (const relation of relations) accounts.add(relation.delegate);
    }
    const unread = new Set(input.unread ?? []);
    const read = [...accounts].filter(account => !unread.has(account));
    const consenting = new Set(input.consents ?? []);
    const consents = new Map<string, boolean>();
    for (const [real, relations] of Object.entries(proxies)) {
        for (const relation of relations) {
            const id = `${real}:${relation.delegate}`;
            consents.set(id, consenting.has(id));
        }
    }
    const announcements = new Map(input.announcements ?? []);
    for (const account of read) {
        if (!announcements.has(account)) {
            announcements.set(account, { announcements: [], depositRao: 0n });
        }
    }
    return {
        target,
        genesisHash: input.genesisHash ?? GENESIS,
        blockHash: `0x${'ab'.repeat(32)}`,
        blockNumber: input.blockNumber ?? 9_000_000,
        specVersion: input.specVersion ?? 479,
        maxHops: input.maxHops ?? 4,
        multisigs: new Set(input.walked ?? read),
        proxies: proxiesOf({
            ...Object.fromEntries(read.map(account => [account, []])),
            ...proxies,
        }),
        announcements,
        consents,
        guards: {
            coldkeySwap: new Map(
                read.map(account => [account, input.coldkeySwap?.[account] ?? 'none'] as const)
            ),
            safeModeUntil: input.safeModeUntil ?? null,
        },
        truncated: input.truncated ?? false,
        reached: new Set([...read, ...(input.reachedOnly ?? [])]),
    };
}

/** An evaluation context over these relations: every account read, none under a swap. */
export function contextOf(
    proxies: Record<PublicKeyHex, ProxyRelation[]>,
    extra: Partial<EvaluationContext> = {}
): EvaluationContext {
    return {
        table: filterTable('479'),
        proxies: proxiesOf(proxies),
        safeMode: false,
        maxSignatories: 100,
        maxProxies: 20,
        coldkeySwap: () => 'none',
        ...extra,
    };
}
