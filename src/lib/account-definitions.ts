/**
 * A multisig or a pure proxy, kept as an account: its definition in the recovery package — the
 * truth, backed up, the one copy the chain cannot give back — and a watched row mirroring it.
 *
 * The package is written first, and the row only once the package is seen to hold exactly this
 * definition: a disagreement the package quarantines instead stops here, with nothing written to
 * the list. A failure between the two writes leaves a definition without a row, which a restore
 * offers again (`unlistedDefinitions`); never a row without a definition, which a backup would
 * silently lose. An address already watched gains its definition in place. A definition is
 * removed only when the person removes its account (`forgetAccountRecords`).
 */
import { isSameAccount } from '@/src/lib/address-format';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { keepInRecoveryPackage } from '@/src/lib/wallet-recovery-store';
import { addWallet, attachSignerToWatched, getWallets } from '@/src/lib/wallet-store';
import {
    deriveMultisigAddress,
    emptyRecoveryPackage,
    normalizeGenesis,
    sameSigner,
    validatePureMeta,
    validateUntrustedDefinitions,
    type Genesis,
    type PureMetaRecord,
    type RecoveryAccountDef,
    type RecoveryPackage,
} from '@/src/lib/wallet-recovery';
import type { NetworkCacheScope } from '@/src/lib/network-cache-scope';
import type { StoredSignerDescriptor, StoredWallet } from '@/src/types/wallet';

/**
 * The pure proxies a network has a creation point kept for: a pure exists only on the chain it
 * was created on, so these are the only ones that network shows.
 */
export function puresKeptOn(pkg: RecoveryPackage, genesis: string): readonly string[] {
    const key = normalizeGenesis(genesis.toLowerCase());
    return key ? Object.values(pkg.networks[key]?.pureMetas ?? {}).map(meta => meta.address) : [];
}

/**
 * The rows a network shows, as the extension lists a pure only with its network's metadata: a
 * pure proxy where it is kept (`puresKeptOn`), every other row everywhere. The store keeps them
 * all — a pure of another network is not gone, only not on this chain.
 */
export function rowsShownOn(
    stored: readonly StoredWallet[],
    puresHere: readonly string[]
): StoredWallet[] {
    return stored.filter(
        wallet =>
            signerDescriptorOf(wallet)?.kind !== 'pure_proxy' ||
            puresHere.some(address => isSameAccount(address, wallet.address))
    );
}

export class DefinitionRefusedError extends Error {
    constructor(readonly reason: string) {
        super(`This account could not be kept: ${reason}.`);
        this.name = 'DefinitionRefusedError';
    }
}

/** The address is kept already with another definition: other signatories, another point. */
export const ANOTHER_DEFINITION_KEPT = 'another definition of this address is kept';

interface RowFields {
    readonly id: string;
    readonly label: string;
    readonly createdAt: string;
    /** A file's account unpinned there stays so; a row made here is pinned. */
    readonly pinned?: false;
}

/** The row for a kept definition: the watched row it already has, or a new one. */
/** A row that becomes the account its address proves, in place: watched, or reached by a route. */
export function takesDefinitionInPlace(
    row: Pick<StoredWallet, 'source' | 'address' | 'signer'>
): boolean {
    if (row.source !== 'viewonly') return false;
    const kept = signerDescriptorOf(row);
    return kept === null || kept.kind === 'delegated';
}

/**
 * The row for a kept definition. `scope` is a pure's network: on a memory-only one the row, or the
 * descriptor a stored row gains, is that session's alone.
 */
async function mirrorRow(
    row: RowFields,
    address: string,
    signer: StoredSignerDescriptor,
    scope?: NetworkCacheScope
): Promise<StoredWallet> {
    const where = scope ? { scope } : {};
    const existing = (await getWallets()).find(wallet => isSameAccount(wallet.address, address));
    if (existing) {
        const kept = signerDescriptorOf(existing);
        // Kept already with this very definition: a second settle of the same pure, say.
        if (kept !== null && JSON.stringify(kept) === JSON.stringify(signer)) return existing;
        // A row reached by a route takes the definition the address proves; any other is kept.
        if (kept !== null && kept.kind !== 'delegated') {
            throw new DefinitionRefusedError('this account is already kept');
        }
        const attached = await attachSignerToWatched(address, signer, where);
        if (!attached) throw new DefinitionRefusedError('this account is already added');
        return attached;
    }
    const wallet: StoredWallet = {
        id: row.id,
        label: row.label,
        source: 'viewonly',
        address,
        createdAt: row.createdAt,
        ...(row.pinned === false ? { pinned: false as const } : {}),
        signer,
    };
    await addWallet(wallet, where);
    return scope?.persistence === 'memory-only' ? { ...wallet, ephemeral: true } : wallet;
}

/**
 * A multisig, checked by the package's own validator (signatory count, threshold, the address
 * its signatories derive), then kept: definition first, row second. One this phone made is
 * `local`; one taken from a share is `taomsig`, with the call data the share carried, which the
 * package's blake2 gate checks against its hash.
 */
export async function keepMultisigAccount(
    input: RowFields & {
        readonly signatories: readonly string[];
        readonly threshold: number;
        readonly source?: 'local' | 'taomsig';
        readonly callData?: {
            readonly genesis: string;
            readonly byHash: Readonly<Record<string, string>>;
        };
        /** The network its call data belongs to; the definition and row are kept for good. */
        readonly scope?: NetworkCacheScope;
    }
): Promise<StoredWallet> {
    const source = input.source ?? 'local';
    let address: string;
    try {
        address = deriveMultisigAddress(input.signatories, input.threshold);
    } catch {
        throw new DefinitionRefusedError('the signatories are not addresses');
    }
    const validated = validateUntrustedDefinitions({
        source,
        accounts: [
            {
                address,
                id: input.id,
                label: input.label,
                createdAt: input.createdAt,
                signer: {
                    kind: 'multisig',
                    signatories: [...input.signatories],
                    threshold: input.threshold,
                },
            },
        ],
        networks: {},
    });
    const def = validated.accounts[address];
    if (!def || def.signer.kind !== 'multisig' || validated.quarantine.length > 0) {
        throw new DefinitionRefusedError(validated.quarantine[0]?.issue ?? 'malformed');
    }
    const genesis = input.callData ? normalizeGenesis(input.callData.genesis.toLowerCase()) : null;
    // Its calls belong to the network they were opened on: kept only while that one is asked.
    if (genesis && input.scope && input.scope.genesisHash.toLowerCase() !== genesis) {
        throw new DefinitionRefusedError('its network is not the one in view');
    }
    const preimages = Object.fromEntries(
        Object.entries(input.callData?.byHash ?? {}).map(([hash, hex]) => [
            `${address}:${hash.toLowerCase()}`,
            hex.toLowerCase(),
        ])
    );
    // The definition is not a network's: kept for good, whatever the network in view.
    const kept = await keepInRecoveryPackage(
        { ...emptyRecoveryPackage(), accounts: { [address]: def } },
        source
    );
    const stored = kept.accounts[address];
    if (!stored || !sameSigner(stored.signer, def.signer)) {
        throw new DefinitionRefusedError(ANOTHER_DEFINITION_KEPT);
    }
    const wallet = await mirrorRow(input, address, {
        v: 1,
        kind: 'multisig',
        signatories: def.signer.signatories,
        threshold: def.signer.threshold,
    });
    // Its operations' calls are the network's, kept where it keeps its data, after the account:
    // calls not kept never cost the account; a share opened again brings them.
    if (genesis && Object.keys(preimages).length > 0) {
        try {
            await keepInRecoveryPackage(
                {
                    ...emptyRecoveryPackage(),
                    networks: {
                        [genesis]: {
                            pureMetas: {},
                            multisigPreimages: preimages,
                            announcementPreimages: {},
                            blob: {},
                        },
                    },
                },
                source,
                input.scope
            );
        } catch (cause) {
            throw new CallDataNotKeptError(wallet, cause);
        }
    }
    return wallet;
}

/** The multisig is kept; the calls its share carried are not (the network changed, or no room). */
export class CallDataNotKeptError extends Error {
    constructor(
        readonly wallet: StoredWallet,
        readonly reason: unknown
    ) {
        super('The calls the share carried could not be kept on this phone.');
        this.name = 'CallDataNotKeptError';
    }
}

/**
 * A pure proxy and its creation point on one network, checked by the package's validator: the
 * address must re-derive with the runtime's index for its proxy type (`verified`). Without that
 * index nothing is written — a pure gets a row only once its point is proven on that network;
 * a backup's unverified point is kept by the restore and gets its row when proven. One this
 * phone made or found is `local`; one a share brought is `taomsig`, with that trust (it promotes
 * no watched row).
 */
export async function keepPureProxyAccount(
    input: RowFields & {
        readonly genesis: Genesis;
        readonly meta: Omit<PureMetaRecord, 'status'>;
        readonly proxyTypeIndex: number | null;
        readonly source?: 'local' | 'taomsig';
        /**
         * The network it is kept on: written only while that network may be, and on a memory-only
         * one into its session alone — definition, creation point and row.
         */
        readonly scope?: NetworkCacheScope;
    }
): Promise<StoredWallet> {
    const genesis = normalizeGenesis(input.genesis.toLowerCase());
    if (!genesis) throw new DefinitionRefusedError('bad-genesis');
    // A creation point belongs to its own network: kept only while that network is the one asked.
    if (input.scope && input.scope.genesisHash.toLowerCase() !== genesis) {
        throw new DefinitionRefusedError('its network is not the one in view');
    }
    const meta = validatePureMeta(
        {
            spawner: input.meta.spawner,
            proxyType: input.meta.proxyType,
            spawnerIndex: input.meta.index,
            creationHeight: input.meta.height,
            creationExtrinsicIndex: input.meta.extIndex,
        },
        input.meta.address,
        genesis,
        { proxyTypeIndex: () => input.proxyTypeIndex }
    );
    if (typeof meta === 'string') throw new DefinitionRefusedError(meta);
    if (meta.status !== 'verified') {
        throw new DefinitionRefusedError('its creation point could not be checked yet');
    }
    const def: RecoveryAccountDef = {
        address: meta.address,
        id: input.id,
        label: input.label,
        createdAt: input.createdAt,
        signer: { kind: 'pure_proxy' },
    };
    const pkg: RecoveryPackage = {
        ...emptyRecoveryPackage(),
        accounts: { [meta.address]: def },
        networks: {
            [genesis]: {
                pureMetas: { [meta.address]: meta },
                multisigPreimages: {},
                announcementPreimages: {},
                blob: {},
            },
        },
    };
    const kept = await keepInRecoveryPackage(pkg, input.source ?? 'local', input.scope);
    const storedDef = kept.accounts[meta.address];
    const storedMeta = kept.networks[genesis]?.pureMetas[meta.address];
    if (
        !storedDef ||
        storedDef.signer.kind !== 'pure_proxy' ||
        !storedMeta ||
        storedMeta.spawner !== meta.spawner ||
        storedMeta.proxyType !== meta.proxyType ||
        storedMeta.index !== meta.index ||
        storedMeta.height !== meta.height ||
        storedMeta.extIndex !== meta.extIndex
    ) {
        throw new DefinitionRefusedError(ANOTHER_DEFINITION_KEPT);
    }
    return mirrorRow(input, meta.address, { v: 1, kind: 'pure_proxy' }, input.scope);
}

/**
 * Why an address is not added as a proxy: its multisig or pure proxy definition is already on
 * this phone, a row or not. It comes back through its own door, never as a plain proxy.
 */
export function definitionRefusal(pkg: RecoveryPackage, address: string): string | null {
    const def = Object.values(pkg.accounts).find(entry => isSameAccount(entry.address, address));
    switch (def?.signer.kind) {
        case 'multisig':
            return `${def.label} is already kept here as a multisig.`;
        case 'pure_proxy':
            return `${def.label} is already kept here as a pure proxy.`;
        default:
            return null;
    }
}

/**
 * Definitions the package keeps that no row mirrors — a restore, a write cut off between the two
 * stores, or an address only watched or reached by a route, which takes its definition in place.
 * The caller offers them; nothing here writes a row.
 */
export function unlistedDefinitions(
    pkg: RecoveryPackage,
    wallets: readonly Pick<StoredWallet, 'address' | 'source' | 'signer'>[]
): RecoveryAccountDef[] {
    return Object.values(pkg.accounts).filter(
        def =>
            (def.signer.kind === 'multisig' || def.signer.kind === 'pure_proxy') &&
            !wallets.some(
                wallet =>
                    isSameAccount(wallet.address, def.address) && !takesDefinitionInPlace(wallet)
            )
    );
}
