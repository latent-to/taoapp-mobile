/**
 * What removing a row from this phone leaves behind, gathered from what this phone
 * already holds — its rows, its recovery package, its last Pending read, its open creations —
 * and from the reads a removal view makes: a pure's controllers, and for a key the rows no
 * other key here reaches without it. Pure; `removalPlan` says it.
 */
import type { RemovalFacts, RemovalKind } from './account-actions';
import { isSameAccount, truncateAddress } from './address-format';
import type { ChainBlock, ChainCheck } from './chain-removal';
import type { PendingView } from './pending-center';
import { publicKeyOf, type ProxyRelation, type PublicKeyHex } from './proxy-relations';
import { OPEN_PURE_STATES, type PureIntent } from './pure-creation';
import { creationPointExport, creationPointOf } from './pure-creation-point';
import { signerDescriptorOf } from './signer-descriptor';
import {
    canonicalAddress,
    type KeylessKind,
    type PureMetaRecord,
    type RecoveryPackage,
} from './wallet-recovery';
import { groupThousands } from './group-thousands';
import type { UnownedCounts } from './wallet-recovery';
import type { PreimageRef } from './wallet-recovery-store';
import { isInAppSource, type StoredWallet } from '@/src/types/wallet';
import { knownNetworkOfGenesis, type KnownTaoNetworkId } from '@/src/config/tao-network';

export interface RemovalFactsInput {
    readonly account: StoredWallet;
    readonly kind: RemovalKind;
    /** The rows the network in view shows: what the chain facts are read against. */
    readonly wallets: readonly StoredWallet[];
    /** Every row stored on this phone, on every network: the last-account check and names. */
    readonly stored: readonly StoredWallet[];
    readonly network: string;
    /** The stored file, every network's: a key's creations wherever they were made. */
    readonly pkg: RecoveryPackage | null;
    /**
     * The package as the network in view sees it (`loadScopedRecoveryPackage`) — the menu's own
     * read of it, so the two never disagree on a network kept until you leave.
     */
    readonly here: RecoveryPackage | null;
    readonly genesis: string | null;
    /** The last Pending read, by row id. */
    readonly views: ReadonlyMap<string, PendingView>;
    /** Creations open on the network in view. */
    readonly intents: readonly PureIntent[];
    /** The call data this phone wrote itself, on the network in view. */
    readonly ownCalls: readonly PreimageRef[];
    /** Proxies of the pures concerned, read on the finalized block. */
    readonly controllers: ReadonlyMap<PublicKeyHex, readonly ProxyRelation[]>;
    /** A key: the rows no other key here reaches without it. */
    readonly viewOnlyAfter?: readonly string[];
    /** A multisig: its operations whose call announces a call only this phone holds. */
    readonly announcingOperations?: readonly string[];
    /** Its proxy relations kept here that its removal takes; absent while not counted. */
    readonly relationRecords?: number;
    /**
     * Why its chain step cannot run now, by the rule its page signs by (`chain-removal`); empty
     * when it can, absent while not known.
     */
    readonly chainBlocks?: readonly ChainBlock[];
    /** The open announcement among them: where its way out leads, and who clears it. */
    readonly chainAnnouncement?: ChainCheck['announcement'];
}

const holdsKey = (wallet: StoredWallet) =>
    isInAppSource(wallet.source) || wallet.source === 'ledger';

/** The pure proxies an account spawned on this chain, as their creation points say. */
export function spawnedBy(
    pkg: RecoveryPackage | null | undefined,
    address: string,
    genesis: string | null
): PureMetaRecord[] {
    if (!genesis) return [];
    return Object.values(pkg?.networks[genesis]?.pureMetas ?? {}).filter(meta =>
        isSameAccount(meta.spawner, address)
    );
}

/** The multisig rows on this phone that list `address` among their signatories. */
export function multisigsSignedBy(
    address: string,
    wallets: readonly StoredWallet[]
): StoredWallet[] {
    return wallets.filter(wallet => {
        const signer = signerDescriptorOf(wallet);
        return (
            signer?.kind === 'multisig' &&
            signer.signatories.some(entry => isSameAccount(entry, address))
        );
    });
}

/** The rows a key's removal leaves view only, judged by what this phone holds alone. */
export function multisigsOnlyThrough(
    key: StoredWallet,
    wallets: readonly StoredWallet[]
): StoredWallet[] {
    const otherKeys = wallets.filter(
        wallet => holdsKey(wallet) && !isSameAccount(wallet.address, key.address)
    );
    return multisigsSignedBy(key.address, wallets).filter(wallet => {
        const signer = signerDescriptorOf(wallet);
        return (
            signer?.kind === 'multisig' &&
            !signer.signatories.some(entry =>
                otherKeys.some(other => isSameAccount(other.address, entry))
            )
        );
    });
}

/** The pure proxies an account spawned, as the creation points on every network say: each once. */
function spawnedAnywhere(pkg: RecoveryPackage | null, address: string): PureMetaRecord[] {
    const seen = new Set<string>();
    return Object.keys(pkg?.networks ?? {})
        .flatMap(genesis => spawnedBy(pkg, address, genesis))
        .filter(meta => {
            if (seen.has(meta.address)) return false;
            seen.add(meta.address);
            return true;
        });
}

export function removalFactsOf(input: RemovalFactsInput): RemovalFacts {
    const { account, wallets, kind } = input;
    const facts = {
        // The last account stored here; a row a session added is never the phone's last.
        isLastAccount:
            !account.ephemeral && input.stored.length === 1 && input.stored[0].id === account.id,
        network: input.network,
        ...(input.relationRecords !== undefined ? { relationRecords: input.relationRecords } : {}),
        ...(input.chainBlocks !== undefined ? { chainBlocks: input.chainBlocks } : {}),
        ...(input.chainAnnouncement ? { chainAnnouncement: input.chainAnnouncement } : {}),
    };
    const me = publicKeyOf(account.address);
    const rowOf = (address: string) =>
        wallets.find(wallet => isSameAccount(wallet.address, address));
    const view = input.views.get(account.id);
    switch (kind) {
        case 'pure': {
            const multisigs = wallets.filter(
                wallet =>
                    signerDescriptorOf(wallet)?.kind === 'multisig' &&
                    (input.controllers.get(me) ?? []).some(
                        relation => relation.delegate === publicKeyOf(wallet.address)
                    )
            );
            const slice = input.genesis ? input.here?.networks[input.genesis] : undefined;
            const unknownCalls = multisigs.reduce((total, multisig) => {
                const key = publicKeyOf(multisig.address);
                const at = canonicalAddress(multisig.address);
                return (
                    total +
                    (input.views.get(multisig.id)?.items ?? []).filter(
                        item =>
                            item.kind === 'multisig-op' &&
                            item.multisig === key &&
                            !slice?.multisigPreimages[
                                `${at}:${item.operation.callHash.toLowerCase()}`
                            ]
                    ).length
                );
            }, 0);
            const point = creationPointOf(input.here, account.address, input.genesis);
            return {
                ...facts,
                controllingMultisigs: multisigs.map(wallet => wallet.label),
                waitingThrough: view?.items.length ?? 0,
                unknownCalls,
                ...(point.kind === 'here'
                    ? { creationPoint: creationPointExport(point.meta) }
                    : {}),
            };
        }
        case 'multisig': {
            const operations = (view?.items ?? []).flatMap(item =>
                item.kind === 'multisig-op' && item.multisig === me ? [item.operation] : []
            );
            const keys = new Set(
                wallets.filter(holdsKey).map(wallet => publicKeyOf(wallet.address))
            );
            const pures = wallets.filter(
                wallet =>
                    signerDescriptorOf(wallet)?.kind === 'pure_proxy' &&
                    (input.controllers.get(publicKeyOf(wallet.address)) ?? []).some(
                        relation => relation.delegate === me
                    )
            );
            return {
                ...facts,
                depositsHeld: operations.filter(operation => keys.has(operation.depositor)).length,
                callDataOnlyHere: operations.filter(operation =>
                    input.ownCalls.some(
                        ref =>
                            ref.kind === 'multisig' &&
                            isSameAccount(ref.multisig, account.address) &&
                            ref.callHash.toLowerCase() === operation.callHash.toLowerCase()
                    )
                ).length,
                // Open ones only: an announcement already made keeps its call by its own mark.
                announcedOnlyHere: operations.filter(operation =>
                    (input.announcingOperations ?? []).some(
                        hash => hash.toLowerCase() === operation.callHash.toLowerCase()
                    )
                ).length,
                controlledPures: pures.map(wallet => wallet.label),
                creatingPure: input.intents.some(
                    intent =>
                        isSameAccount(intent.spawner, account.address) &&
                        OPEN_PURE_STATES.includes(intent.state)
                ),
            };
        }
        case 'key': {
            const nameOf = (address: string) =>
                rowOf(address)?.label ??
                input.stored.find(wallet => isSameAccount(wallet.address, address))?.label ??
                input.pkg?.accounts[address]?.label ??
                truncateAddress(address);
            return {
                ...facts,
                // On every network the file keeps its creation points for, not the one in view.
                createdPures: spawnedAnywhere(input.pkg, account.address).map(meta =>
                    nameOf(meta.address)
                ),
                signsFor: multisigsSignedBy(account.address, wallets).map(wallet => wallet.label),
                viewOnlyAfter: input.viewOnlyAfter ?? [],
            };
        }
        default:
            return facts;
    }
}

// ---------------------------------------------------------------------------------------------
// What removing a kept record reaches: said on its confirmation, never hidden.
// ---------------------------------------------------------------------------------------------

export interface KeptRecordFacts {
    /** The multisig rows on this phone that list the record among their signatories. */
    signsFor: string[];
    /** The pure rows on this phone the record controls (an Any relation names it delegate). */
    controlledPures: string[];
    /** Its creation points kept in the file, across every network. */
    creationPoints: number;
    /** The networks its creation points name: where a pure proxy was created. */
    creationNetworks: KnownTaoNetworkId[];
    /** The account that created it, as its first creation point names it; null without one. */
    creator: string | null;
    /** Call data keyed by its address that this phone did not write: it stays, as unowned data. */
    callDataImported: number;
    /** Call data keyed by its address that this phone wrote itself and will remove. */
    callDataOwn: number;
    /** Its call data written moments ago: protected for this run, it stays. */
    callDataFresh: number;
    /** The blob rows its removal reaches: announcements it runs, its setups, its open steps. */
    namedRows: number;
    /** Site permissions naming it; an origin left with no account goes. */
    sitePermissions: number;
    /** Proxy records naming it on either side, removed with it. */
    proxyRecords: number;
}

const namesRecord = (record: string, value: unknown): boolean => {
    const address = canonicalAddress(value);
    return address !== null && address === record;
};

/**
 * What removing a kept record means, by kind: the account is the chain's and stays; what goes is
 * this phone's copy of what the chain does not keep, which its next backups would have carried.
 */
export function keptRemovalLead(kind: KeylessKind, creationPoints: number): string {
    const forgets = 'This phone and your next backups forget';
    if (kind === 'multisig') {
        return `The multisig and its funds stay on the chain. ${forgets} its signatories and how many approvals it needs.`;
    }
    const stays = 'The account and its funds stay on the chain.';
    if (kind === 'ledger') return `${stays} ${forgets} its Ledger path.`;
    if (kind === 'pure_proxy' && creationPoints > 0) {
        return `${stays} ${forgets} its creation point, which is needed to remove it on chain later.`;
    }
    return `${stays} ${forgets} only its name and address.`;
}

/**
 * The facts a kept record's confirmation says, judged from what this phone already
 * holds: the package, the phone's rows, and the durable proxy records. Pure.
 */
export function keptRecordFacts(
    address: string,
    pkg: RecoveryPackage,
    wallets: readonly StoredWallet[],
    relations: Readonly<Record<string, readonly unknown[]>>,
    /** The store's freshness judge: the sheet says only what the removal will reach. */
    isFresh: (genesis: string, ownMark: string) => boolean
): KeptRecordFacts {
    const record = canonicalAddress(address) ?? address;
    let creationPoints = 0;
    const creationNetworks: KnownTaoNetworkId[] = [];
    let creator: string | null = null;
    let callDataImported = 0;
    let callDataOwn = 0;
    let callDataFresh = 0;
    let namedRows = 0;
    for (const [genesis, slice] of Object.entries(pkg.networks)) {
        const metas = Object.values(slice.pureMetas).filter(meta =>
            namesRecord(record, meta.address)
        );
        const points = metas.length;
        creationPoints += points;
        creator ??= metas[0]?.spawner ?? null;
        const network = knownNetworkOfGenesis(genesis);
        if (points > 0 && network !== null && !creationNetworks.includes(network)) {
            creationNetworks.push(network);
        }
        const marks = new Set(
            Array.isArray(slice.blob.taoappOwnPreimages)
                ? (slice.blob.taoappOwnPreimages as unknown[]).filter(
                      (mark): mark is string => typeof mark === 'string'
                  )
                : []
        );
        for (const key of Object.keys(slice.multisigPreimages)) {
            const at = key.indexOf(':');
            if (at === -1 || canonicalAddress(key.slice(0, at)) !== record) continue;
            if (!marks.has(`m:${key}`)) callDataImported += 1;
            else if (isFresh(genesis, `m:${key}`)) callDataFresh += 1;
            else callDataOwn += 1;
        }
        const rows = (value: unknown, names: (row: Record<string, unknown>) => boolean) =>
            Array.isArray(value)
                ? (value as unknown[]).filter(
                      row => typeof row === 'object' && row !== null && names(row as never)
                  ).length
                : 0;
        namedRows += rows(
            slice.blob.pendingAnnouncements,
            row => namesRecord(record, row.realAddress) || namesRecord(record, row.delegateAddress)
        );
        namedRows += rows(
            slice.blob.pendingOperations,
            row =>
                row.kind === 'pure_proxy_setup' &&
                typeof row.data === 'object' &&
                row.data !== null &&
                (namesRecord(record, (row.data as Record<string, unknown>).pureAddress) ||
                    namesRecord(record, (row.data as Record<string, unknown>).controllerAddress))
        );
        namedRows += rows(
            slice.blob.taoappIntents,
            // Exactly what the removal reaches: open create-pure steps by this spawner.
            row =>
                row.kind === 'create-pure' &&
                namesRecord(record, row.spawner) &&
                OPEN_PURE_STATES.includes(row.state as never)
        );
    }
    let sitePermissions = 0;
    const addressOf = pkg.permissionAccounts ?? {};
    const ids = new Set(
        Object.entries(addressOf)
            .filter(([, named]) => namesRecord(record, named))
            .map(([id]) => id)
    );
    if (pkg.permissions && ids.size > 0) {
        for (const permission of Object.values(pkg.permissions)) {
            if (typeof permission !== 'object' || permission === null) continue;
            const accountIds = (permission as { accountIds?: unknown }).accountIds;
            if (Array.isArray(accountIds) && accountIds.some(id => ids.has(id as never))) {
                sitePermissions += 1;
            }
        }
    }
    let proxyRecords = 0;
    for (const rows of Object.values(relations)) {
        proxyRecords += rows.filter(
            row =>
                typeof row === 'object' &&
                row !== null &&
                (namesRecord(record, (row as { realAddress?: unknown }).realAddress) ||
                    namesRecord(record, (row as { delegateAddress?: unknown }).delegateAddress))
        ).length;
    }
    const controlledPures = wallets
        .filter(wallet => {
            if (signerDescriptorOf(wallet)?.kind !== 'pure_proxy') return false;
            const pure = canonicalAddress(wallet.address) ?? wallet.address;
            return Object.values(relations).some(rows =>
                rows.some(
                    row =>
                        typeof row === 'object' &&
                        row !== null &&
                        (row as { proxyType?: unknown }).proxyType === 'Any' &&
                        namesRecord(pure, (row as { realAddress?: unknown }).realAddress) &&
                        namesRecord(record, (row as { delegateAddress?: unknown }).delegateAddress)
                )
            );
        })
        .map(wallet => wallet.label);
    return {
        signsFor: multisigsSignedBy(address, wallets).map(wallet => wallet.label),
        controlledPures,
        creationPoints,
        creationNetworks,
        creator,
        callDataImported,
        callDataOwn,
        callDataFresh,
        namedRows,
        sitePermissions,
        proxyRecords,
    };
}

/** "2 entries": what the sweep's words count. */
export const countedEntries = (count: number): string =>
    `${groupThousands(String(count))} ${count === 1 ? 'entry' : 'entries'}`;

/** What a kept record's sheet lists under its first line: what goes, what stays, who is near. */
export interface KeptSheetLines {
    readonly gone: readonly { readonly label: string; readonly count: number }[];
    readonly stays: readonly {
        readonly label: string;
        readonly count: number;
        readonly note?: string;
    }[];
    readonly related: readonly string[];
}

export function keptSheetLines(facts: KeptRecordFacts): KeptSheetLines {
    const othersStay = (names: readonly string[]) =>
        `${names.join(', ')}. ${names.length === 1 ? 'That account stays.' : 'Those accounts stay.'}`;
    return {
        gone: [
            { label: 'Creation points', count: facts.creationPoints },
            { label: 'Call data this phone wrote', count: facts.callDataOwn },
            { label: 'Unfinished steps', count: facts.namedRows },
            { label: 'Proxy records', count: facts.proxyRecords },
            { label: 'Site permissions', count: facts.sitePermissions },
        ].filter(row => row.count > 0),
        // What stays is said apart from what goes, so a line never reads as a removal.
        stays: [
            {
                label: 'Call data this phone did not write',
                count: facts.callDataImported,
                note: 'You can remove it under Unowned data.',
            },
            { label: 'Call data from the last hour', count: facts.callDataFresh },
        ].filter(row => row.count > 0),
        related: [
            ...(facts.signsFor.length > 0 ? [`Signatory of ${othersStay(facts.signsFor)}`] : []),
            ...(facts.controlledPures.length > 0
                ? [`Controls ${othersStay(facts.controlledPures)}`]
                : []),
        ],
    };
}

/** What the sweep's sheet says first. */
export function sweepLine(counts: UnownedCounts): string {
    return counts.orphaned > 0
        ? `Removes ${countedEntries(counts.orphaned)} left over from accounts not on this phone. Accounts and funds stay on the chain. Only a backup file can bring the entries back.`
        : 'Only entries this app cannot use are left. Accounts and funds stay on the chain.';
}

/** Whether confirming would remove anything: the switch off leaves the unreadable out. */
export const sweepHasTarget = (counts: UnownedCounts, includeUnreadable: boolean): boolean =>
    counts.orphaned + (includeUnreadable ? counts.unreadable : 0) > 0;

/** A switch with nothing behind it is not offered. */
export const offersUnreadableSwitch = (counts: UnownedCounts): boolean => counts.unreadable > 0;

/** Where a failure is told apart for the error report. */
export type RemovalReport = (cause: unknown, where: string) => void;

export interface KeptRecordStores {
    readonly forgetRecord: (address: string) => Promise<boolean>;
    readonly forgetRelations: (address: string) => Promise<void>;
}

/**
 * A kept record's removal: its definition, then its relations only if it had one. Resolves to
 * the failure to say on the page, or null.
 */
export async function removeKeptRecord(
    address: string,
    stores: KeptRecordStores,
    report: RemovalReport
): Promise<string | null> {
    let had: boolean;
    try {
        had = await stores.forgetRecord(address);
    } catch (cause) {
        report(cause, 'kept_records_forget');
        return 'The record could not be removed. Nothing was changed.';
    }
    // Its definition was not there to remove: its relations stay too.
    if (!had) return 'The record could not be removed.';
    try {
        await stores.forgetRelations(address);
    } catch (cause) {
        report(cause, 'kept_records_forget_relations');
        return 'The record was removed, but its proxy records could not be.';
    }
    return null;
}

export interface UnownedStores {
    readonly dropPackage: (includeUnreadable: boolean) => Promise<unknown>;
    readonly dropRelations: (includeUnreadable: boolean) => Promise<unknown>;
}

/**
 * The sweep's two writes, the package first; the relations only where their store reads (said on
 * the page otherwise). Resolves to the failure to say on the page, or null.
 */
export async function sweepUnowned(
    input: { readonly includeUnreadable: boolean; readonly relationsReadable: boolean },
    stores: UnownedStores,
    report: RemovalReport
): Promise<string | null> {
    try {
        await stores.dropPackage(input.includeUnreadable);
    } catch (cause) {
        report(cause, 'kept_records_sweep');
        return 'The data could not be removed. Nothing was changed.';
    }
    if (!input.relationsReadable) return null;
    try {
        await stores.dropRelations(input.includeUnreadable);
    } catch (cause) {
        report(cause, 'kept_records_sweep_relations');
        return 'Some proxy records could not be removed.';
    }
    return null;
}
