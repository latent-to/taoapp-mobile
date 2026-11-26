/**
 * Where the recovery package lives on this device. Not secure storage: it holds no secret, and
 * call data can run to kilobytes per operation. Not a cache either — nothing here is ever
 * refetched, so nothing is ever evicted to make room: a write that would not fit is refused.
 *
 * Bytes leave it four ways only: "Delete wallet data" clears it with the rest of AsyncStorage;
 * `forgetOwnPreimages` removes call data this phone itself wrote, once its caller has proved
 * the operation is off the chain and settled; `forgetAccountRecords` removes what an account
 * the person removed left here; and `dropUnownedPackage` removes, behind the person's explicit
 * word, what no account here and no kept record owns. That word is the only way call data
 * imported or shared ever leaves: a removed record's own stays, unowned, until then.
 *
 * Every write runs in one queue, so none is lost to another. A memory-only network (a node kept on
 * this phone until you leave) writes nothing here: its call data, intents and the pures made on it
 * live in a package of its session, gone when the session ends.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    isDurableToken,
    registerCustomSessionCache,
    storageKeyOf,
    WRITE_REFUSALS,
    writeRefusalOf,
    type NetworkCacheScope,
    type StorageTarget,
    type WriteRefusal,
} from '@/src/lib/network-cache-scope';
import {
    callHashOf,
    canonicalAddress,
    emptyRecoveryPackage,
    MAX_PACKAGE_BYTES,
    mergeRecoveryPackages,
    preimageFits,
    unownedData,
    type FreshOwnMarkJudge,
    type Genesis,
    type RecoveryNetworkSlice,
    type RecoveryPackage,
    type RecoverySource,
    type UnownedCounts,
} from '@/src/lib/wallet-recovery';
import { assertWalletListReads, getWallets } from '@/src/lib/wallet-store';
import { switchedOnDevAddresses } from '@/src/lib/dev-accounts';

export const WALLET_RECOVERY_KEY = '@taoapp:wallet_recovery_v1';

/** The stored package exists but does not read as one. */
export class UnreadablePackageError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'UnreadablePackageError';
    }
}

function parse(json: string | null): RecoveryPackage {
    if (!json) return emptyRecoveryPackage();
    let parsed: RecoveryPackage;
    try {
        parsed = JSON.parse(json) as RecoveryPackage;
    } catch {
        throw new UnreadablePackageError('The recovery package does not parse');
    }
    if (parsed?.schema !== 1) throw new UnreadablePackageError('Unknown recovery package schema');
    return parsed;
}

/**
 * The stored package. A file that exists but does not parse is an error, not an empty package:
 * treating it as empty would let the next write replace the only copy of it.
 */
export async function loadRecoveryPackage(): Promise<RecoveryPackage> {
    return parse(await AsyncStorage.getItem(WALLET_RECOVERY_KEY));
}

/**
 * What each memory-only session keeps, by `storageKeyOf` its scope: never on disk, dropped with
 * the session.
 */
const sessionPackages = new Map<string, RecoveryPackage>();

/**
 * The package as a network sees it. A durable network's is the file. A memory-only network's is
 * its session's call data, intents and pures over the file's accounts — a file that does not read
 * never stops a session.
 */
export async function loadScopedRecoveryPackage(target: StorageTarget): Promise<RecoveryPackage> {
    if (isDurableToken(target) || target.persistence !== 'memory-only') {
        return loadRecoveryPackage();
    }
    const session = sessionPackages.get(storageKeyOf(target)) ?? emptyRecoveryPackage();
    const fileAccounts = await loadRecoveryPackage().then(
        pkg => pkg.accounts,
        () => ({})
    );
    return {
        ...emptyRecoveryPackage(),
        accounts: { ...fileAccounts, ...session.accounts },
        networks: session.networks,
    };
}

const packageListeners = new Set<() => void>();

/** Told when the accounts kept or any network's pures change, in the file or a session. */
export function subscribeRecoveryPackage(listener: () => void): () => void {
    packageListeners.add(listener);
    return () => {
        packageListeners.delete(listener);
    };
}

/** What the wallet lists are drawn from: the accounts, and the pures kept per network. */
const listedOf = (pkg: RecoveryPackage): string =>
    JSON.stringify([
        pkg.accounts,
        Object.entries(pkg.networks).map(([genesis, slice]) => [genesis, slice.pureMetas]),
    ]);

function noteChange(before: RecoveryPackage, after: RecoveryPackage): void {
    if (listedOf(before) !== listedOf(after)) packageListeners.forEach(listener => listener());
}

/**
 * A write that would take the package past its budget (`MAX_PACKAGE_BYTES`). `outcome` says what
 * that means where it happened: a write a signature waits on says nothing was signed or sent.
 */
export class RecoveryPackageFullError extends Error {
    constructor(outcome = 'Nothing was saved.') {
        super(`There is no room left to keep this on the phone. ${outcome}`);
        this.name = 'RecoveryPackageFullError';
    }
}

/** `write`, its refusals — no room, not kept — saying `outcome` after their own sentence. */
export async function withFullOutcome<T>(outcome: string, write: () => Promise<T>): Promise<T> {
    try {
        return await write();
    } catch (error) {
        if (error instanceof RecoveryPackageFullError) throw new RecoveryPackageFullError(outcome);
        if (error instanceof NotKeptError)
            throw new NotKeptError(error.what, error.refusal, outcome);
        throw error;
    }
}

/**
 * A write that was not kept, or not read back: by the network it was for (`refusal`), else as
 * not kept. `outcome` is what it means where a signature waits on it (`withFullOutcome`).
 */
export class NotKeptError extends Error {
    constructor(
        readonly what: string,
        readonly refusal: WriteRefusal | null = null,
        outcome?: string
    ) {
        super(
            `${refusal ? WRITE_REFUSALS[refusal] : `Could not keep ${what} on this phone.`}${
                outcome ? ` ${outcome}` : ''
            }`
        );
        this.name = 'NotKeptError';
    }
}

let queue: Promise<unknown> = Promise.resolve();

/** The budget is bytes on disk, not UTF-16 code units. */
const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

/**
 * What a write does to a network's data: adds to it — refused unless the network may be written
 * (`writeRefusalOf`) — or updates or removes what is there, which needs only that the
 * network is still the one in view: a socket drop clears the verified genesis without leaving it.
 */
type WriteKind = 'adds' | 'changes';

/**
 * One change at a time: read, change, write — refused, unwritten, if it would not fit. With a
 * scope, the network is checked again right before the write, and a memory-only one writes its
 * session's package only. Without one, or for a durable genesis, it is the file, as it is.
 */
function change(
    next: (current: RecoveryPackage) => RecoveryPackage,
    where: { readonly target?: StorageTarget; readonly write?: WriteKind } = {}
): Promise<RecoveryPackage> {
    const run = queue.then(async () => {
        const { target, write = 'changes' } = where;
        if (target && !isDurableToken(target)) {
            const refusal = writeRefusalOf(target, write);
            if (refusal) throw new NotKeptError('this', refusal);
            if (target.persistence === 'memory-only') {
                const key = storageKeyOf(target);
                const current = sessionPackages.get(key) ?? emptyRecoveryPackage();
                const updated = next(current);
                sessionPackages.set(key, updated);
                noteChange(current, updated);
                return updated;
            }
        }
        const current = await loadRecoveryPackage();
        const updated = next(current);
        const json = JSON.stringify(updated);
        const size = utf8Length(json);
        if (size > MAX_PACKAGE_BYTES && size > utf8Length(JSON.stringify(current))) {
            throw new RecoveryPackageFullError();
        }
        await AsyncStorage.setItem(WALLET_RECOVERY_KEY, json);
        noteChange(current, updated);
        return updated;
    });
    queue = run.catch(() => undefined);
    return run;
}

/**
 * Merges `incoming` into the stored package. With a scope it is that network's data, written
 * only while the network may be — on a memory-only one, into its session.
 */
export function keepInRecoveryPackage(
    incoming: RecoveryPackage,
    source: RecoverySource = 'backup',
    scope?: NetworkCacheScope
): Promise<RecoveryPackage> {
    return change(
        current => mergeRecoveryPackages(current, incoming, source),
        scope ? { target: scope, write: 'adds' } : {}
    );
}

// -------------------------------------------------------------------------------------------
// This phone's own writes: preimages and creation intents
// -------------------------------------------------------------------------------------------

export type PreimageRef =
    | { readonly kind: 'multisig'; readonly multisig: string; readonly callHash: string }
    | {
          readonly kind: 'announcement';
          readonly callHash: string;
          /**
           * The delegate that announces it (a public key): where a collection looks for it on
           * chain. Kept in this phone's own mark; an announcement of ours without one is never
           * collected.
           */
          readonly delegate?: string;
          /**
           * The account it is announced against (a public key), kept in the mark beside the
           * delegate: an announcement is this phone's own only for that very delegate, real and
           * call — the same bytes announced by another delegate, or against another
           * real, are not.
           */
          readonly real?: string;
      };

/** The genesis a write is filed under: only a network that may be written now. */
function writableGenesis(scope: NetworkCacheScope): Genesis {
    const refusal = writeRefusalOf(scope, 'adds');
    if (refusal) throw new NotKeptError('this', refusal);
    return scope.genesisHash.toLowerCase();
}

function sliceOf(pkg: RecoveryPackage, genesis: Genesis): RecoveryNetworkSlice {
    return (
        pkg.networks[genesis] ?? {
            pureMetas: {},
            multisigPreimages: {},
            announcementPreimages: {},
            blob: {},
        }
    );
}

/**
 * When this run of the app kept each of its own preimages, by storage (`storageKeyOf`) and mark. Kept before a
 * signature, a preimage has no journal entry until that signature is written down a moment
 * later; a collection deciding meanwhile would let go a call about to be put on chain. The
 * journal is written before anything is sent, so after a restart only what was journalled can
 * be on its way.
 */
const keptThisRun = new Map<string, number>();
/** How long a preimage kept in this run is never collected: longer than any signing takes. */
export const PREIMAGE_FRESH_MS = 60 * 60 * 1000;

// A session's package and its marks go with it.
registerCustomSessionCache(sessionId => {
    const prefix = `custom:${sessionId}:`.toLowerCase();
    for (const key of [...sessionPackages.keys()]) {
        if (!key.startsWith(prefix)) continue;
        const dropped = sessionPackages.get(key)!;
        sessionPackages.delete(key);
        noteChange(dropped, emptyRecoveryPackage());
    }
    for (const key of [...keptThisRun.keys()]) {
        if (key.startsWith(prefix)) keptThisRun.delete(key);
    }
});

/** The key a preimage is filed under in its map, and its provenance mark. */
function keysOf(ref: PreimageRef): { mapKey: string; own: string } | null {
    const callHash = ref.callHash.toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(callHash)) return null;
    if (ref.kind === 'announcement') {
        if (ref.delegate === undefined) return { mapKey: callHash, own: `a:${callHash}` };
        const delegate = ref.delegate.toLowerCase();
        if (!/^0x[0-9a-f]{64}$/.test(delegate)) return null;
        if (ref.real === undefined) return { mapKey: callHash, own: `a:${delegate}:${callHash}` };
        const real = ref.real.toLowerCase();
        if (!/^0x[0-9a-f]{64}$/.test(real)) return null;
        return { mapKey: callHash, own: `a:${delegate}:${real}:${callHash}` };
    }
    const multisig = canonicalAddress(ref.multisig);
    if (!multisig) return null;
    const mapKey = `${multisig}:${callHash}`;
    return { mapKey, own: `m:${mapKey}` };
}

function storedPreimage(pkg: RecoveryPackage, genesis: Genesis, ref: PreimageRef, mapKey: string) {
    const slice = pkg.networks[genesis];
    if (!slice) return undefined;
    return ref.kind === 'multisig'
        ? slice.multisigPreimages[mapKey]
        : slice.announcementPreimages[mapKey];
}

/**
 * Keeps the call bytes behind a hash before anything naming that hash is signed (§10.7). The
 * bytes must hash to it; they go through the same gate as everything else, are read back after
 * the write, and only a preimage found intact resolves. Any failure throws: the caller signs
 * nothing. Marked as this phone's own, the only kind `forgetOwnPreimages` may ever remove. An
 * announcement's mark also says it was announced from here: bytes that came from a
 * share or a backup take the mark too, filed as foreign, so they are never removed.
 */
export function keepOwnPreimage(
    scope: NetworkCacheScope,
    ref: PreimageRef,
    callHex: string
): Promise<void> {
    // A signature waits on it: every refusal says nothing was signed.
    return withFullOutcome('Nothing was signed.', () => keepOwnPreimageNow(scope, ref, callHex));
}

async function keepOwnPreimageNow(
    scope: NetworkCacheScope,
    ref: PreimageRef,
    callHex: string
): Promise<void> {
    const genesis = writableGenesis(scope);
    const keys = keysOf(ref);
    const bytes = callHex.toLowerCase();
    if (
        !keys ||
        !/^0x([0-9a-f]{2})+$/.test(bytes) ||
        !preimageFits(bytes) ||
        callHashOf(bytes) !== ref.callHash.toLowerCase()
    ) {
        throw new NotKeptError('the call');
    }
    // Marked fresh before the write: a collection deciding meanwhile never lets it go. A keep
    // that fails throws, and nothing is signed; its mark only holds an older one a while longer.
    keptThisRun.set(`${storageKeyOf(scope)}|${keys.own}`, Date.now());
    // Decided inside the one write, so no collection runs between the reading and it.
    await change(
        current => {
            // The same bytes already kept from a backup or a share: they stay theirs — never
            // collected. A multisig's are left unmarked; an announcement's are marked
            // as announced from here and filed as foreign. They are what the signature names.
            const ownBefore = current.networks[genesis]?.blob.taoappOwnPreimages;
            const ownMarks = Array.isArray(ownBefore) ? (ownBefore as unknown[]) : [];
            const markedForBytes = ownMarks.some(
                mark =>
                    typeof mark === 'string' &&
                    (ref.kind === 'announcement'
                        ? mark.startsWith('a:') && mark.endsWith(keys.mapKey)
                        : mark === keys.own)
            );
            const foreign =
                storedPreimage(current, genesis, ref, keys.mapKey) === bytes && !markedForBytes;
            if (foreign && ref.kind !== 'announcement') return current;
            const slice: RecoveryNetworkSlice = {
                pureMetas: {},
                multisigPreimages: ref.kind === 'multisig' ? { [keys.mapKey]: bytes } : {},
                announcementPreimages: ref.kind === 'announcement' ? { [keys.mapKey]: bytes } : {},
                blob: {
                    taoappOwnPreimages: [keys.own],
                    ...(foreign ? { taoappForeignPreimages: [keys.mapKey] } : {}),
                },
            };
            return mergeRecoveryPackages(
                current,
                { ...emptyRecoveryPackage(), networks: { [genesis]: slice } },
                'local'
            );
        },
        { target: scope, write: 'adds' }
    );
    if (
        storedPreimage(await loadScopedRecoveryPackage(scope), genesis, ref, keys.mapKey) !== bytes
    ) {
        throw new NotKeptError('the call');
    }
}

/**
 * Keeps call bytes someone else gave — pasted, or from a share — behind the hash a pending
 * item names, through the same gate as every write: they must hash to it. Not marked as this
 * phone's own, so no collection ever removes them. Throws when not kept.
 */
export async function keepSharedCall(
    scope: NetworkCacheScope,
    ref: PreimageRef,
    callHex: string
): Promise<void> {
    const genesis = writableGenesis(scope);
    const keys = keysOf(ref);
    const bytes = callHex.trim().toLowerCase();
    if (
        !keys ||
        !/^0x([0-9a-f]{2})+$/.test(bytes) ||
        !preimageFits(bytes) ||
        callHashOf(bytes) !== ref.callHash.toLowerCase()
    ) {
        throw new NotKeptError('the call');
    }
    await keepInRecoveryPackage(
        {
            ...emptyRecoveryPackage(),
            networks: {
                [genesis]: {
                    pureMetas: {},
                    multisigPreimages: ref.kind === 'multisig' ? { [keys.mapKey]: bytes } : {},
                    announcementPreimages:
                        ref.kind === 'announcement' ? { [keys.mapKey]: bytes } : {},
                    blob: {},
                },
            },
        },
        'local',
        scope
    );
    if (
        storedPreimage(await loadScopedRecoveryPackage(scope), genesis, ref, keys.mapKey) !== bytes
    ) {
        throw new NotKeptError('the call');
    }
}

/**
 * Every preimage kept for this network, read from one load of the package: a page that looks
 * for many calls at once does not parse it again for each.
 */
export async function preimageReader(
    target: StorageTarget
): Promise<(ref: PreimageRef) => string | null> {
    const recovery = await loadScopedRecoveryPackage(target);
    const network = target.genesisHash.toLowerCase();
    return ref => {
        const keys = keysOf(ref);
        if (!keys) return null;
        const bytes = storedPreimage(recovery, network, ref, keys.mapKey);
        return typeof bytes === 'string' &&
            /^0x([0-9a-f]{2})+$/.test(bytes) &&
            callHashOf(bytes) === ref.callHash.toLowerCase()
            ? bytes
            : null;
    };
}

/**
 * The preimages this phone wrote on this network, by their provenance marks: what an
 * announcement of ours is told apart by (an outgoing one without a mark is not ours), and the
 * only ones a later collection may consider.
 */
export async function ownPreimageRefs(target: StorageTarget): Promise<PreimageRef[]> {
    const marks = (await loadScopedRecoveryPackage(target)).networks[
        target.genesisHash.toLowerCase()
    ]?.blob.taoappOwnPreimages;
    if (!Array.isArray(marks)) return [];
    const refs: PreimageRef[] = [];
    for (const mark of marks as unknown[]) {
        if (typeof mark !== 'string') continue;
        // `a:<hash>`, `a:<delegate>:<hash>` (older marks) and `a:<delegate>:<real>:<hash>`.
        const announced = /^a:(?:(0x[0-9a-f]{64}):(?:(0x[0-9a-f]{64}):)?)?(0x[0-9a-f]{64})$/.exec(
            mark
        );
        if (announced) {
            refs.push({
                kind: 'announcement',
                callHash: announced[3],
                ...(announced[1] ? { delegate: announced[1] } : {}),
                ...(announced[2] ? { real: announced[2] } : {}),
            });
            continue;
        }
        const operation = /^m:(.+):(0x[0-9a-f]{64})$/.exec(mark);
        if (operation)
            refs.push({ kind: 'multisig', multisig: operation[1], callHash: operation[2] });
    }
    return refs;
}

/**
 * Removes call data this phone wrote, for operations its caller has proved are gone from the
 * chain and whose journal entries are settled. A preimage this phone did not write — from
 * a backup, a shared setup, another device — is never removed, whatever the caller asks; nor
 * one this run kept within `PREIMAGE_FRESH_MS`. An announced call's bytes go with the last
 * delegate's mark. Resolves to how many were removed.
 */
export async function forgetOwnPreimages(
    target: NetworkCacheScope,
    refs: readonly PreimageRef[]
): Promise<number> {
    let removed = 0;
    await change(
        current => {
            const key = target.genesisHash.toLowerCase();
            const slice = current.networks[key];
            if (!slice) return current;
            const forgotten = withoutOwnPreimages(slice, storageKeyOf(target), refs);
            removed = forgotten.removed;
            return { ...current, networks: { ...current.networks, [key]: forgotten.slice } };
        },
        { target }
    );
    return removed;
}

/**
 * `forgetOwnPreimages`' rule on one slice, inside a write already running; `storage` is the
 * slice's `storageKeyOf`, which this run's marks are kept under.
 */
function withoutOwnPreimages(
    slice: RecoveryNetworkSlice,
    storage: string,
    refs: readonly PreimageRef[]
): { slice: RecoveryNetworkSlice; removed: number } {
    let removed = 0;
    const own = new Set(
        Array.isArray(slice.blob.taoappOwnPreimages)
            ? (slice.blob.taoappOwnPreimages as unknown[]).filter(
                  (mark): mark is string => typeof mark === 'string'
              )
            : []
    );
    const foreign = new Set(
        Array.isArray(slice.blob.taoappForeignPreimages)
            ? (slice.blob.taoappForeignPreimages as unknown[]).filter(
                  (entry): entry is string => typeof entry === 'string'
              )
            : []
    );
    const multisigPreimages = { ...slice.multisigPreimages };
    const announcementPreimages = { ...slice.announcementPreimages };
    const announced = new Set<string>();
    for (const ref of refs) {
        const keys = keysOf(ref);
        if (!keys || !own.has(keys.own)) continue;
        const kept = keptThisRun.get(`${storage}|${keys.own}`);
        if (kept !== undefined && Date.now() - kept < PREIMAGE_FRESH_MS) continue;
        own.delete(keys.own);
        if (ref.kind === 'announcement') {
            announced.add(keys.mapKey);
            continue;
        }
        if (multisigPreimages[keys.mapKey] !== undefined) {
            delete multisigPreimages[keys.mapKey];
            removed += 1;
        }
    }
    // One call's bytes serve every delegate that announced it: they go with the last mark —
    // unless they came from elsewhere, which stay, no longer marked as announced from here.
    for (const callHash of announced) {
        const marked = [...own].some(mark => mark.startsWith('a:') && mark.endsWith(callHash));
        if (marked) continue;
        if (foreign.delete(callHash)) continue;
        if (announcementPreimages[callHash] !== undefined) {
            delete announcementPreimages[callHash];
            removed += 1;
        }
    }
    return {
        removed,
        slice: {
            ...slice,
            multisigPreimages,
            announcementPreimages,
            blob: {
                ...slice.blob,
                taoappOwnPreimages: [...own],
                ...(foreign.size > 0 || slice.blob.taoappForeignPreimages !== undefined
                    ? { taoappForeignPreimages: [...foreign] }
                    : {}),
            },
        },
    };
}

// -------------------------------------------------------------------------------------------
// An account the person removes
// -------------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

const namesAddress = (value: unknown, address: string): boolean =>
    typeof value === 'string' && canonicalAddress(value) === address;

/**
 * What the extension's own removal clears from a network's data (vault.ts
 * `removeAccountFromVault`), so a backup sent there carries no orphans: announcements naming
 * the address on either side, its pure-proxy setups, and, beyond the
 * extension, its sync stamps. Anything else is kept as it is.
 */
function blobWithout(blob: Record<string, unknown>, address: string): Record<string, unknown> {
    const out: Record<string, unknown> = { ...blob };
    const neitherSide = (entry: unknown) =>
        !isRecord(entry) ||
        (!namesAddress(entry.realAddress, address) &&
            !namesAddress(entry.delegateAddress, address));
    // Its relations are the relations store's (`forgetRelationshipsNaming`).
    if (Array.isArray(blob.pendingAnnouncements)) {
        out.pendingAnnouncements = (blob.pendingAnnouncements as unknown[]).filter(neitherSide);
    }
    if (Array.isArray(blob.pendingOperations)) {
        out.pendingOperations = (blob.pendingOperations as unknown[]).filter(
            op =>
                !isRecord(op) ||
                op.kind !== 'pure_proxy_setup' ||
                !isRecord(op.data) ||
                (!namesAddress(op.data.pureAddress, address) &&
                    !namesAddress(op.data.controllerAddress, address))
        );
    }
    for (const [field, value] of Object.entries(blob)) {
        if (!field.endsWith('SyncCheckedAt') || !isRecord(value)) continue;
        out[field] = Object.fromEntries(
            Object.entries(value).filter(([stamped]) => !namesAddress(stamped, address))
        );
    }
    // This phone's open pure creations by it: nobody here can finish them now.
    if (Array.isArray(blob.taoappIntents)) {
        out.taoappIntents = (blob.taoappIntents as unknown[]).filter(
            intent =>
                !isRecord(intent) ||
                intent.kind !== 'create-pure' ||
                !namesAddress(intent.spawner, address) ||
                (intent.state !== 'signing' &&
                    intent.state !== 'submitted' &&
                    intent.state !== 'opened')
        );
    }
    return out;
}

/**
 * The person removed an account from this phone: its definition, if it has one, goes in one
 * write with what only it gave meaning to — its creation point on every network, the call data
 * this phone wrote for it (by `forgetOwnPreimages`' rule; call data it was given stays, and comes
 * back with it), what the extension's removal clears, and its site permissions (the extension's
 * `prunePermissionsForAccountIds`: an origin left with no account goes). What the extension's
 * removal clears goes for an account with no definition too. `'durable'` is the file; a
 * memory-only scope is that session's package only. Never automatic. Resolves to whether a
 * definition was there; false, writing nothing, while the file does not read.
 */
export async function forgetAccountRecords(
    address: string,
    where: 'durable' | NetworkCacheScope
): Promise<boolean> {
    const canonical = canonicalAddress(address);
    if (!canonical) return false;
    const target = where !== 'durable' && where.persistence === 'memory-only' ? where : undefined;
    let had = false;
    try {
        await change(current => forgetIn(current, canonical, target, defined => (had = defined)), {
            target,
        });
    } catch (error) {
        if (error instanceof UnreadablePackageError) return false;
        throw error;
    }
    return had;
}

/** `forgetAccountRecords`'s one write. */
function forgetIn(
    current: RecoveryPackage,
    canonical: string,
    target: NetworkCacheScope | undefined,
    defined: (had: boolean) => void
): RecoveryPackage {
    defined(current.accounts[canonical] !== undefined);
    // No early return without a definition, on purpose: a watched or keyed account has none, and
    // what names it — its announcements, its creations, its site permissions — goes all the same,
    // as the extension's removal clears it (`removeAccountFromVault`). Only entries naming this
    // address are touched (`blobWithout`); the test pins it.
    const { [canonical]: _forgotten, ...accounts } = current.accounts;
    const networks: Record<Genesis, RecoveryNetworkSlice> = {};
    for (const [genesis, slice] of Object.entries(current.networks)) {
        const own = Array.isArray(slice.blob.taoappOwnPreimages)
            ? (slice.blob.taoappOwnPreimages as unknown[])
            : [];
        const refs: PreimageRef[] = own.flatMap(mark => {
            const operation =
                typeof mark === 'string' ? /^m:(.+):(0x[0-9a-f]{64})$/.exec(mark) : null;
            return operation && operation[1] === canonical
                ? [{ kind: 'multisig' as const, multisig: canonical, callHash: operation[2] }]
                : [];
        });
        const { [canonical]: _meta, ...pureMetas } = slice.pureMetas;
        const storage = target ? storageKeyOf(target) : genesis;
        // Call data of its own on this network only: a slice it wrote none in is left as it is.
        const kept = refs.length > 0 ? withoutOwnPreimages(slice, storage, refs).slice : slice;
        networks[genesis] = { ...kept, pureMetas, blob: blobWithout(kept.blob, canonical) };
    }
    const next: RecoveryPackage = { ...current, accounts, networks };
    const addressOf = current.permissionAccounts;
    if (current.permissions !== undefined && addressOf !== undefined) {
        const gone = new Set(
            Object.entries(addressOf)
                .filter(([, named]) => namesAddress(named, canonical))
                .map(([id]) => id)
        );
        if (gone.size > 0) {
            const permissions: Record<string, unknown> = {};
            for (const [origin, permission] of Object.entries(current.permissions)) {
                if (!isRecord(permission) || !Array.isArray(permission.accountIds)) {
                    permissions[origin] = permission;
                    continue;
                }
                const accountIds = [...new Set(permission.accountIds)].filter(
                    id => typeof id !== 'string' || !gone.has(id)
                );
                if (accountIds.length > 0) permissions[origin] = { ...permission, accountIds };
            }
            next.permissions = permissions;
            next.permissionAccounts = Object.fromEntries(
                Object.entries(addressOf).filter(([id]) => !gone.has(id))
            );
        }
    }
    return next;
}

/**
 * The name an account is shown by, written into its definition so a backup carries it — and into
 * a memory-only session's own definition of it, when `scope` is one.
 */
export async function renameDefinition(
    address: string,
    label: string,
    scope?: NetworkCacheScope
): Promise<boolean> {
    const canonical = canonicalAddress(address);
    const name = label.trim();
    if (!canonical || !name) return false;
    let had = false;
    const rename = (current: RecoveryPackage): RecoveryPackage => {
        const def = current.accounts[canonical];
        if (def !== undefined) had = true;
        if (!def || def.label === name) return current;
        return {
            ...current,
            accounts: { ...current.accounts, [canonical]: { ...def, label: name } },
        };
    };
    await change(rename);
    if (scope?.persistence === 'memory-only') await change(rename, { target: scope });
    return had;
}

/**
 * A step this phone starts that leaves something only it can finish recording — a pure proxy
 * whose creation point must be caught (§10.7). Kept until settled, whatever the transaction's
 * era; an intent of a kind this build does not know is kept as it is.
 */
export interface CreationIntent {
    /** `int_` and 24 hex characters, as the extension spells its ids. */
    readonly id: string;
    readonly kind: string;
    /** `opened`: a multisig holds the step for its approvals; it settles when that runs. */
    readonly state: 'signing' | 'submitted' | 'opened' | 'settled' | 'absent';
    readonly createdAt: string;
    readonly [field: string]: unknown;
}

const INTENT_ID = /^int_[0-9a-f]{24}$/;

const intentListeners = new Set<() => void>();

/** Told after every intent kept or moved on, so whoever settles them reads them again. */
export function subscribeIntents(listener: () => void): () => void {
    intentListeners.add(listener);
    return () => {
        intentListeners.delete(listener);
    };
}

const intentsChanged = () => intentListeners.forEach(listener => listener());

function intentsOf(slice: RecoveryNetworkSlice): CreationIntent[] {
    const raw = slice.blob.taoappIntents;
    return Array.isArray(raw)
        ? raw.filter(
              (entry): entry is CreationIntent =>
                  !!entry &&
                  typeof entry === 'object' &&
                  typeof (entry as { id?: unknown }).id === 'string'
          )
        : [];
}

/** Records an intent before its transaction is signed; read back, or it throws. */
export function recordIntent(scope: NetworkCacheScope, intent: CreationIntent): Promise<void> {
    // A signature waits on it: every refusal says nothing was signed.
    return withFullOutcome('Nothing was signed.', () => recordIntentNow(scope, intent));
}

async function recordIntentNow(scope: NetworkCacheScope, intent: CreationIntent): Promise<void> {
    const genesis = writableGenesis(scope);
    if (!INTENT_ID.test(intent.id)) throw new NotKeptError('the step');
    await change(
        current => {
            const slice = sliceOf(current, genesis);
            if (intentsOf(slice).some(entry => entry.id === intent.id)) return current;
            return {
                ...current,
                networks: {
                    ...current.networks,
                    [genesis]: {
                        ...slice,
                        blob: { ...slice.blob, taoappIntents: [...intentsOf(slice), intent] },
                    },
                },
            };
        },
        { target: scope, write: 'adds' }
    );
    const kept = intentsOf(sliceOf(await loadScopedRecoveryPackage(scope), genesis));
    if (!kept.some(entry => entry.id === intent.id)) throw new NotKeptError('the step');
    intentsChanged();
}

/** Moves a kept intent on (its state, what was learned); an unknown id changes nothing. */
export async function updateIntent(
    target: NetworkCacheScope,
    id: string,
    patch: Partial<Omit<CreationIntent, 'id' | 'kind' | 'createdAt'>>,
    /** Applied only while the kept intent still reads so, checked inside the same write. */
    onlyIf?: (intent: CreationIntent) => boolean,
    /** Quiet: a bound kept for the one settling it, which nobody reads the intents again for. */
    options: { readonly quiet?: boolean } = {}
): Promise<void> {
    const key = target.genesisHash.toLowerCase();
    let moved = false;
    await change(
        current => {
            moved = false;
            const slice = current.networks[key];
            if (!slice) return current;
            const intents = intentsOf(slice);
            const kept = intents.find(entry => entry.id === id);
            if (!kept || (onlyIf && !onlyIf(kept))) return current;
            moved = true;
            return {
                ...current,
                networks: {
                    ...current.networks,
                    [key]: {
                        ...slice,
                        blob: {
                            ...slice.blob,
                            taoappIntents: intents.map(entry =>
                                entry.id === id ? { ...entry, ...patch } : entry
                            ),
                        },
                    },
                },
            };
        },
        { target }
    );
    if (moved && !options.quiet) intentsChanged();
}

/** Every intent kept for this network, settled ones included. */
export async function readIntents(target: StorageTarget): Promise<CreationIntent[]> {
    return intentsOf(
        sliceOf(await loadScopedRecoveryPackage(target), target.genesisHash.toLowerCase())
    );
}

// ---------------------------------------------------------------------------------------------
// The unowned sweep: what no account here and no kept record owns
// ---------------------------------------------------------------------------------------------

/**
 * Whether this run kept the own mark within the hour (`keptThisRun`): the judge the unowned
 * model takes as input — the map is this store's private, per-run memory, so the count and the
 * sweep share one reading of it. A durable slice's storage key is its genesis, a node proven on
 * that chain's too (`customSessionIdOf`).
 */
export const isFreshOwnMark: FreshOwnMarkJudge = (genesis, ownMark) => {
    const kept = keptThisRun.get(`${genesis.toLowerCase()}|${ownMark}`);
    return kept !== undefined && Date.now() - kept < PREIMAGE_FRESH_MS;
};

/** An awaiting entry in the store's one queue, for a write that must read other stores first. */
function inPackageQueue<T>(write: () => Promise<T>): Promise<T> {
    const run = queue.then(write);
    queue = run.catch(() => undefined);
    return run;
}

/** The one owner list every unowned judgement uses: the stores', never a screen's view. */
async function unownedOwners(): Promise<string[]> {
    await assertWalletListReads();
    const wallets = await getWallets();
    return [...wallets.map(wallet => wallet.address), ...(await switchedOnDevAddresses())];
}

/** The page's counts, judged exactly as the sweep will judge: same owners, same judge. */
export async function countUnownedPackage(): Promise<UnownedCounts> {
    const stored = await unownedOwners();
    const sweep = unownedData(await loadRecoveryPackage(), stored, isFreshOwnMark);
    return { orphaned: sweep.orphaned, unreadable: sweep.unreadable };
}

/**
 * The sweep's package half: removes what `unownedData` judges at write time — the orphaned
 * always, the unreadable only when asked — re-reading the wallet list inside the queue, so
 * nothing added between look and tap is over-deleted. Durable file only. Refuses, writing
 * nothing, while the file does not read.
 */
export function dropUnownedPackage(includeUnreadable: boolean): Promise<UnownedCounts> {
    return inPackageQueue(async () => {
        const stored = await unownedOwners();
        const current = await loadRecoveryPackage();
        const sweep = unownedData(current, stored, isFreshOwnMark);
        const removed = {
            orphaned: sweep.orphaned,
            unreadable: includeUnreadable ? sweep.unreadable : 0,
        };
        if (removed.orphaned + removed.unreadable === 0) return removed;
        const updated = sweep.swept(includeUnreadable);
        await AsyncStorage.setItem(WALLET_RECOVERY_KEY, JSON.stringify(updated));
        // The change lives outside `listedOf`'s view, so the subscribers are told here —
        // and only when something actually left.
        packageListeners.forEach(listener => listener());
        return removed;
    });
}
