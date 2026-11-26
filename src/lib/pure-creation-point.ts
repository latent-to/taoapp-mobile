/**
 * A pure proxy's creation point brought in by hand: typed, pasted as the extension's
 * "Export metadata", or found in its creation block. Whatever brings it, it is kept only through
 * `validatePureMeta`, which re-derives the address from it. Pure apart from the reads it is
 * given.
 */
import { isSameAccount } from './address-format';
import { isDiscardedStateError } from './discarded-state';
import { publicKeyOf } from './proxy-relations';
import { pureCreatedOf } from './proxy-events';
import {
    canonicalAddress,
    derivePureAddress,
    extensionPureMeta,
    validatePureMeta,
    type Genesis,
    type PureMetaRecord,
    type RecoveryPackage,
} from './wallet-recovery';

type PointFields = Pick<
    PureMetaRecord,
    'address' | 'spawner' | 'proxyType' | 'index' | 'height' | 'extIndex'
>;

/** The metadata "Copy Metadata" copies and shares: the extension's own "Export metadata" text. */
export function creationPointExport(meta: PointFields): string {
    return JSON.stringify(extensionPureMeta(meta), null, 2);
}

export type CreationPointPaste =
    | { readonly status: 'read'; readonly raw: Record<string, unknown> }
    /** Another pure's creation point. */
    | { readonly status: 'other-address'; readonly address: string }
    | { readonly status: 'unreadable' };

/**
 * Pasted text as the fields `validatePureMeta` reads, for the pure at `address`. The text names
 * its own address; a creation point of another pure is refused here, as the check would
 * otherwise judge its fields against this address and say only that they do not match.
 */
export function readCreationPointPaste(text: string, address: string): CreationPointPaste {
    let raw: unknown;
    try {
        raw = JSON.parse(text.trim());
    } catch {
        return { status: 'unreadable' };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { status: 'unreadable' };
    const fields = raw as Record<string, unknown>;
    if (fields.address !== undefined) {
        const named = canonicalAddress(fields.address);
        if (!named) return { status: 'unreadable' };
        if (named !== canonicalAddress(address)) return { status: 'other-address', address: named };
    }
    return { status: 'read', raw: fields };
}

/** The creation point as its fields stand on the page, each as typed. */
export interface CreationFields {
    readonly spawner: string;
    readonly proxyType: string;
    readonly index: string;
    readonly height: string;
    readonly extIndex: string;
}

export const EMPTY_CREATION_FIELDS: CreationFields = {
    spawner: '',
    proxyType: 'Any',
    index: '',
    height: '',
    extIndex: '',
};

const fieldText = (value: unknown) =>
    typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';

/** A pasted creation point (the extension's names, or this app's) as the page's fields. */
export function creationFieldsOf(raw: Record<string, unknown>): CreationFields {
    return {
        spawner: fieldText(raw.spawner),
        proxyType: fieldText(raw.proxyType) || EMPTY_CREATION_FIELDS.proxyType,
        index: fieldText(raw.spawnerIndex ?? raw.index),
        height: fieldText(raw.creationHeight ?? raw.height),
        extIndex: fieldText(raw.creationExtrinsicIndex ?? raw.extIndex),
    };
}

/** A creation point the chain found, as the page's fields. */
export function creationFieldsFrom(point: Omit<PointFields, 'address'>): CreationFields {
    return {
        spawner: point.spawner,
        proxyType: point.proxyType,
        index: String(point.index),
        height: String(point.height),
        extIndex: String(point.extIndex),
    };
}

const smallNumber = (text: string, max: number) =>
    /^\d+$/.test(text.trim()) && Number(text.trim()) <= max ? Number(text.trim()) : null;

export type CreationVerdict =
    | { readonly status: 'proven'; readonly meta: Omit<PureMetaRecord, 'status'> }
    /** A field missing or not a number. */
    | { readonly status: 'incomplete' }
    /** A pure of another type: only a full-control one is kept as an account. */
    | { readonly status: 'not-any' }
    /** The type's index on this runtime is not known: nothing can be derived yet. */
    | { readonly status: 'unchecked' }
    /** The fields derive another address: it is said, so a wrong field can be found. */
    | { readonly status: 'mismatch'; readonly derived: string };

/**
 * The fields judged as `validatePureMeta` judges a kept point: they must derive `address` with the
 * runtime's index of their type, and the type must be `Any`.
 */
export function creationVerdict(
    address: string,
    fields: CreationFields,
    genesis: Genesis,
    proxyTypeIndex: (proxyType: string) => number | null
): CreationVerdict {
    const spawner = canonicalAddress(fields.spawner);
    const index = smallNumber(fields.index, 0xffff);
    const height = readBlockNumber(fields.height);
    const extIndex = smallNumber(fields.extIndex, 0xffffffff);
    const proxyType = fields.proxyType.trim();
    if (!spawner || index === null || height === null || extIndex === null || !proxyType) {
        return { status: 'incomplete' };
    }
    if (proxyType !== 'Any') return { status: 'not-any' };
    const typeIndex = proxyTypeIndex(proxyType);
    if (typeIndex === null) return { status: 'unchecked' };
    const meta = validatePureMeta(
        {
            spawner,
            proxyType,
            spawnerIndex: index,
            creationHeight: height,
            creationExtrinsicIndex: extIndex,
        },
        address,
        genesis,
        { proxyTypeIndex: () => typeIndex }
    );
    if (meta === 'pure-address-mismatch') {
        return {
            status: 'mismatch',
            derived: derivePureAddress({
                spawner,
                proxyTypeIndex: typeIndex,
                index,
                height,
                extIndex,
            }),
        };
    }
    if (typeof meta === 'string' || meta.status !== 'verified') return { status: 'incomplete' };
    const { status: _status, ...point } = meta;
    return { status: 'proven', meta: point };
}

/** A block number as typed or copied from an explorer: digits, thousands grouped or not. */
export function readBlockNumber(text: string): number | null {
    const trimmed = text.trim();
    if (!/^\d+$/.test(trimmed) && !/^\d{1,3}(,\d{3})+$/.test(trimmed)) return null;
    const height = Number(trimmed.replace(/,/g, ''));
    return Number.isSafeInteger(height) && height <= 0xffffffff ? height : null;
}

/** An extrinsic id as explorers write it, `<block>-<index>`. */
export function readExtrinsicId(text: string): { height: number; extIndex: number } | null {
    const match = /^(.+)-(\d+)$/.exec(text.trim());
    if (!match) return null;
    const height = readBlockNumber(match[1]);
    const extIndex = Number(match[2]);
    if (height === null || !Number.isSafeInteger(extIndex) || extIndex > 0xffffffff) return null;
    return { height, extIndex };
}

export type CreationLookup =
    | {
          readonly status: 'found';
          readonly point: Omit<PointFields, 'address'>;
      }
    /** The block was read: no pure with this address was created in it (or in that extrinsic). */
    | { readonly status: 'not-created' }
    /** The chain has no block at that height yet. */
    | { readonly status: 'no-block' }
    /** The node no longer holds that block's state. */
    | { readonly status: 'not-held' }
    | { readonly status: 'not-read' };

/**
 * The creation point of the pure at `address`, from its creation block's `PureCreated` and the
 * extrinsic it was emitted by: the fields come from the chain, the address is matched.
 */
export async function findPureCreation(
    deps: {
        readonly blockHash: (height: number) => Promise<string | null>;
        readonly blockEvents: (blockHash: string) => Promise<
            readonly {
                readonly extrinsicIndex: number;
                readonly event: {
                    readonly section: string;
                    readonly method: string;
                    readonly data: readonly string[];
                };
            }[]
        >;
    },
    input: { readonly address: string; readonly height: number; readonly extIndex?: number }
): Promise<CreationLookup> {
    let hash: string | null;
    try {
        hash = await deps.blockHash(input.height);
    } catch {
        return { status: 'not-read' };
    }
    if (!hash) return { status: 'no-block' };
    let events: Awaited<ReturnType<typeof deps.blockEvents>>;
    try {
        events = await deps.blockEvents(hash);
    } catch (error) {
        return { status: isDiscardedStateError(error) ? 'not-held' : 'not-read' };
    }
    const pure = publicKeyOf(input.address);
    let unreadable = false;
    for (const { extrinsicIndex, event } of events) {
        if (input.extIndex !== undefined && extrinsicIndex !== input.extIndex) continue;
        const created = pureCreatedOf(event);
        if (created === 'unreadable') unreadable = true;
        if (!created || created === 'unreadable' || created.pure !== pure) continue;
        const spawner = canonicalAddress(created.spawner);
        if (!spawner) return { status: 'not-read' };
        return {
            status: 'found',
            point: {
                spawner,
                proxyType: created.proxyType,
                index: created.index,
                height: input.height,
                extIndex: extrinsicIndex,
            },
        };
    }
    // A creation it could not read may be this one: never "not created" on it.
    return { status: unreadable ? 'not-read' : 'not-created' };
}

/**
 * A pure proxy's creation point on this network: kept and verified, or not — a pure is shown only
 * on the network its point is kept for (`rowsShownOn`), so there is no other network's to name.
 */
export type CreationPoint =
    { readonly kind: 'here'; readonly meta: PureMetaRecord } | { readonly kind: 'none' };

/**
 * A pure proxy's creation point on this chain, verified — an unverified one counts as none: it
 * may not kill it.
 */
export function creationPointOf(
    pkg: RecoveryPackage | null,
    address: string,
    genesis: string | null
): CreationPoint {
    const here = genesis
        ? Object.values(pkg?.networks[genesis]?.pureMetas ?? {}).find(meta =>
              isSameAccount(meta.address, address)
          )
        : undefined;
    return here?.status === 'verified' ? { kind: 'here', meta: here } : { kind: 'none' };
}
