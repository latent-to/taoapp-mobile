/**
 * A network's proxy relations, kept as the extension keeps them (`ProxyRelationship`, its
 * `vault.ts`): read from the chain for the accounts here, a relation the chain no longer holds kept
 * with `verified: false` — "Not found" — until it is forgotten. Pure: the store that
 * holds them is `proxy-relationships-store.ts`.
 *
 * Rows come from the chain, as hex keys, and from backups, as the extension wrote them: every
 * comparison goes through one account key (`accountKeyOf`), and a row whose fields do not read is
 * kept as it is, for the backup alone — never matched, changed or shown.
 */
import { encodeAddress } from '@polkadot/util-crypto';
import { hexToU8a } from '@polkadot/util';
import { publicKeyOf } from './proxy-relations';
import { signerDescriptorOf } from './signer-descriptor';
import type { StoredWallet } from '@/src/types/wallet';

/** The extension's relation row; fields this build does not know ride along untouched. */
export interface ProxyRelationshipRow {
    readonly id: string;
    /** `proxy` (synced here), or `pure_proxy` (the extension's pure relations, kept as is). */
    readonly kind: string;
    readonly realAddress: string;
    readonly delegateAddress: string;
    readonly proxyType: string;
    readonly delay: number;
    /** ISO time, as the extension writes it. */
    readonly createdAt: string;
    readonly verified?: boolean;
    /** When it was last found on chain after not being (ms since epoch). */
    readonly verifiedAt?: number;
    readonly realPaysFee: boolean;
    readonly [field: string]: unknown;
}

/** One relation as the chain holds it for a real account: its proxy, type and delay. */
export interface ChainRelation {
    readonly delegate: string;
    readonly proxyType: string;
    readonly delay: number;
}

/** A read of one real account's relations, at the block it was read at. */
export interface RelationsRead {
    readonly real: string;
    readonly block: number;
    readonly relations: readonly ChainRelation[];
    /** The relations whose real pays its proxy's fees, by `consentKeyOf`; null when not read. */
    readonly consenting: ReadonlySet<string> | null;
}

/** The extension's spelling of a type the runtime names only by index. */
export function normalizeProxyTypeName(name: string): string {
    return name === 'Unknown(0)' ? 'Any' : name;
}

/** An account in one spelling (ss58, prefix 42) from an address or a 32-byte public key. */
export function accountKeyOf(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    try {
        const key = publicKeyOf(value);
        if (hexToU8a(key).length !== 32) return null;
        return encodeAddress(key, 42);
    } catch {
        return null;
    }
}

/** A relation by what it is: real, proxy, type and delay; null for one that does not read. */
export function tupleKey(
    real: unknown,
    delegate: unknown,
    proxyType: unknown,
    delay: unknown
): string | null {
    const realKey = accountKeyOf(real);
    const delegateKey = accountKeyOf(delegate);
    if (realKey === null || delegateKey === null || typeof proxyType !== 'string') return null;
    if (typeof delay !== 'number' || !Number.isInteger(delay) || delay < 0) return null;
    return `${realKey}:${delegateKey}:${normalizeProxyTypeName(proxyType)}:${delay}`;
}

/** Who pays a relation's fees is per real and proxy, whatever the type (`RealPaysFee`). */
export function consentKeyOf(real: string, delegate: string): string | null {
    const realKey = accountKeyOf(real);
    const delegateKey = accountKeyOf(delegate);
    return realKey === null || delegateKey === null ? null : `${realKey}:${delegateKey}`;
}

/** The id of a row this phone made from a chain read. */
export const chainRelationshipId = (tuple: string): string => `chain-proxy:${tuple}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

/** A stored row's relation; null for anything that is not a row, or does not read. */
const tupleOf = (row: unknown): string | null =>
    isRecord(row) ? tupleKey(row.realAddress, row.delegateAddress, row.proxyType, row.delay) : null;

/** A row by its kind and relation: what an import dedupes on; null for one that does not read. */
export function relationshipKey(row: unknown): string | null {
    const tuple = tupleOf(row);
    return tuple === null || !isRecord(row) || typeof row.kind !== 'string'
        ? null
        : `${row.kind}:${tuple}`;
}

/** A row that reads as one: what is shown and matched; anything else is kept for the backup. */
export const isRelationshipRow = (row: unknown): row is ProxyRelationshipRow =>
    relationshipKey(row) !== null;

/**
 * The relation of a row the sync owns: a `proxy` relation that reads, and is not an account's
 * proxy of itself (the chain never holds one: `NoSelfProxy`); null for any other row.
 */
export function syncedTuple(row: unknown): string | null {
    if (!isRecord(row) || row.kind !== 'proxy') return null;
    const tuple = tupleOf(row);
    if (tuple === null) return null;
    return accountKeyOf(row.realAddress) === accountKeyOf(row.delegateAddress) ? null : tuple;
}

/**
 * Reads applied to the rows, each for its real account alone. A read older than the one applied
 * for that real is skipped. Each relation read sets its row found (`verifiedAt` only when it was
 * not), or adds one as the extension writes it; every synced row of that real not read is kept as
 * Not found. Other kinds, rows that do not read and an account's proxies of itself are left as
 * they are. `changed` only when a relation is added, gone, back or changes who pays its fees.
 */
export function applyRelationsRead(
    rows: readonly unknown[],
    reads: readonly RelationsRead[],
    appliedAt: Readonly<Record<string, number>>,
    now: number
): {
    readonly rows: unknown[];
    readonly appliedAt: Record<string, number>;
    readonly changed: boolean;
} {
    let next = [...rows];
    const applied = { ...appliedAt };
    let changed = false;
    for (const read of reads) {
        const real = accountKeyOf(read.real);
        if (real === null) continue;
        const last = applied[real];
        if (last !== undefined && read.block < last) continue;
        const found = new Map<string, ChainRelation>();
        for (const relation of read.relations) {
            if (accountKeyOf(relation.delegate) === real) continue;
            const tuple = tupleKey(real, relation.delegate, relation.proxyType, relation.delay);
            if (tuple !== null) found.set(tuple, relation);
        }
        const pays = (delegate: string): boolean | null => {
            if (read.consenting === null) return null;
            const key = consentKeyOf(real, delegate);
            return key !== null && read.consenting.has(key);
        };
        const seen = new Set<string>();
        next = next.map(entry => {
            const tuple = syncedTuple(entry);
            if (tuple === null) return entry;
            const row = entry as ProxyRelationshipRow;
            if (accountKeyOf(row.realAddress) !== real) return row;
            const relation = found.get(tuple);
            if (!relation) {
                if (row.verified === false) return row;
                changed = true;
                return { ...row, verified: false };
            }
            seen.add(tuple);
            const fee = pays(relation.delegate);
            const back = row.verified !== true;
            const feeMoved = fee !== null && fee !== row.realPaysFee;
            if (!back && !feeMoved) return row;
            changed = true;
            return {
                ...row,
                verified: true,
                ...(back ? { verifiedAt: now } : {}),
                ...(feeMoved ? { realPaysFee: fee } : {}),
            };
        });
        for (const [tuple, relation] of found) {
            if (seen.has(tuple)) continue;
            changed = true;
            next.push({
                id: chainRelationshipId(tuple),
                kind: 'proxy',
                realAddress: real,
                delegateAddress: accountKeyOf(relation.delegate)!,
                proxyType: normalizeProxyTypeName(relation.proxyType),
                delay: relation.delay,
                createdAt: new Date(now).toISOString(),
                verified: true,
                verifiedAt: now,
                realPaysFee: pays(relation.delegate) ?? false,
            });
        }
        applied[real] = read.block;
    }
    return { rows: next, appliedAt: applied, changed };
}

/**
 * The relations a read found on chain, as kept here, that name an account on either side: the
 * records its removal takes from this phone while the chain keeps them. Its removal
 * (`forgetRelationshipsNaming`) also takes those Not found or never read; nothing is said of them.
 */
export function relationsNaming(rows: readonly unknown[], address: string): number {
    const account = accountKeyOf(address);
    if (account === null) return 0;
    return rows.filter(
        row =>
            isRelationshipRow(row) &&
            row.verified === true &&
            (accountKeyOf(row.realAddress) === account ||
                accountKeyOf(row.delegateAddress) === account)
    ).length;
}

/**
 * An account's relations kept here that the chain no longer holds ("Not found"), and that the
 * live read in hand does not hold either: each once, a row of its own kind that reads.
 */
export function notFoundRelationsOf(
    rows: readonly unknown[],
    real: string,
    live: readonly {
        readonly delegate: string;
        readonly proxyType: string;
        readonly delay: number;
    }[]
): ProxyRelationshipRow[] {
    const account = accountKeyOf(real);
    if (account === null) return [];
    const held = new Set(
        live.map(relation => tupleKey(real, relation.delegate, relation.proxyType, relation.delay))
    );
    const seen = new Set<string>();
    return rows.filter((row): row is ProxyRelationshipRow => {
        const tuple = syncedTuple(row);
        if (tuple === null || seen.has(tuple) || held.has(tuple)) return false;
        const relation = row as ProxyRelationshipRow;
        if (relation.verified !== false || accountKeyOf(relation.realAddress) !== account) {
            return false;
        }
        seen.add(tuple);
        return true;
    });
}

/** The Proxy mark: the one type an account delegates as real, or how many relations it has. */
export interface ProxyMark {
    readonly type: string;
    readonly count: number;
}

/** Every account's mark, read once: a list asks it of each of its accounts on every render. */
export interface ProxyMarks {
    /** A real's, from the relations kept here for its network. */
    readonly byReal: ReadonlyMap<string, ProxyMark>;
    /** A pure's, from its controllers the chain holds. */
    readonly byPure: ReadonlyMap<string, ProxyMark>;
}

/**
 * The Proxy mark each account wears (the extension's `PROXY: <type|n>`): a real's from the
 * relations kept here — none from a relation Not found, a row that does not read or an account's
 * proxy of itself, each counted once however many rows a backup carried of it — and a pure's
 * from its controllers the chain holds, counted in its own badge (2026-10-30).
 */
export function proxyMarksOf(
    rows: readonly unknown[],
    pures: Readonly<Record<string, readonly ChainRelation[]>>
): ProxyMarks {
    const seen = new Set<string>();
    const byReal = new Map<string, ProxyMark>();
    for (const row of rows) {
        const tuple = syncedTuple(row);
        if (tuple === null || seen.has(tuple)) continue;
        const relation = row as ProxyRelationshipRow;
        if (relation.verified === false) continue;
        seen.add(tuple);
        const real = accountKeyOf(relation.realAddress)!;
        const mark = byReal.get(real);
        byReal.set(real, {
            type: mark?.type ?? normalizeProxyTypeName(relation.proxyType),
            count: (mark?.count ?? 0) + 1,
        });
    }
    const byPure = new Map<string, ProxyMark>();
    for (const [pure, relations] of Object.entries(pures)) {
        const counted = new Set<string>();
        let type: string | null = null;
        for (const relation of relations) {
            const tuple = tupleKey(pure, relation.delegate, relation.proxyType, relation.delay);
            if (tuple === null || accountKeyOf(relation.delegate) === pure) continue;
            if (counted.has(tuple)) continue;
            counted.add(tuple);
            type ??= normalizeProxyTypeName(relation.proxyType);
        }
        if (type !== null) byPure.set(pure, { type, count: counted.size });
    }
    return { byReal, byPure };
}

/**
 * An account's mark among them: a pure's from its controllers alone — a kept row naming a pure as
 * its real is not counted, as the extension's badge does not.
 */
export function proxyMarkIn(
    marks: ProxyMarks,
    wallet: Pick<StoredWallet, 'source' | 'address' | 'signer'>
): ProxyMark | null {
    const account = accountKeyOf(wallet.address);
    if (account === null) return null;
    return signerDescriptorOf(wallet)?.kind === 'pure_proxy'
        ? (marks.byPure.get(account) ?? null)
        : (marks.byReal.get(account) ?? null);
}
