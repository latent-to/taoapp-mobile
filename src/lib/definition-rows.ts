/**
 * Rows for definitions the package keeps and no row mirrors — a restore, a pure verified
 * later, a write cut off between the two stores. Each comes back only as this phone could have
 * added it itself: a multisig when one of its signatories is an account this wallet signs for,
 * as Create and a share require; a pure on the network in view when its creation point
 * re-derives its address there and one of its Any proxies on the finalized block is one. A key
 * or a Ledger here vouches for itself, and so do up to two multisigs on one, whose address is
 * their signatories. A proxy relation can be given up elsewhere and leave a row standing, so
 * anything resting on one proves a route first. A row made here can be what the next one stands on.
 * Anything else stays a definition, carried by every backup.
 */
import { v4 as uuidv4 } from 'uuid';
import type { StoredWallet } from '@/src/types/wallet';
import {
    DefinitionRefusedError,
    keepMultisigAccount,
    keepPureProxyAccount,
    puresKeptOn,
    rowsShownOn,
    unlistedDefinitions,
} from './account-definitions';
import { isSameAccount } from './address-format';
import { rowIdentity } from './kept-identity';
import {
    hasWalletSigner,
    PROXIES_UNREAD,
    SETUP_SIGNER_MISSING,
    SIGNATORIES_NOT_SIGNED_HERE,
    signsInWallet,
    watchedSignatories,
} from './multisig-signatories';
import { taomsigImport, type TaomsigImport } from './taomsig';
import { publicKeyOf, type ProxyRelation } from './proxy-relations';
import { holdsOwnKey, signerDescriptorOf } from './signer-descriptor';
import type { ResolvedRoute } from './route-resolver';
import { proveRoutes, type RoutedSigningChain } from './routed-signing';
import { multisigOf, type Genesis, type RecoveryPackage } from './wallet-recovery';
import type { NetworkCacheScope } from './network-cache-scope';

type SigningRow = Pick<StoredWallet, 'address' | 'source' | 'signer' | 'ledger'>;

/** Whether one of a pure's relations is an Any proxy of an account this wallet signs for. */
export function controlledHere(
    relations: readonly ProxyRelation[],
    wallets: readonly SigningRow[]
) {
    const here = new Set(wallets.filter(signsInWallet).map(wallet => publicKeyOf(wallet.address)));
    return relations.some(relation => relation.proxyType === 'Any' && here.has(relation.delegate));
}

/** The most collecting multisigs a route can approve through (`compositionBlock`). */
const MOST_COLLECTING_MULTISIGS = 2;

/**
 * The rows that need no route read: a key or a Ledger here, connected or not, and a multisig on
 * one, or on such a multisig. Nothing outside the phone can take these away: a multisig's address
 * is its signatories. Deeper, a route has to show it can still be signed.
 */
function vouchingRows<T extends SigningRow>(
    wallets: readonly T[],
    multisigs = MOST_COLLECTING_MULTISIGS
): T[] {
    let vouching = wallets.filter(holdsOwnKey);
    for (let depth = 0; depth < multisigs; depth += 1) {
        const standing = vouching;
        vouching = [
            ...standing,
            ...wallets.filter(wallet => {
                const signer = signerDescriptorOf(wallet);
                return (
                    signer?.kind === 'multisig' &&
                    !standing.includes(wallet) &&
                    signer.signatories.some(entry =>
                        standing.some(row => isSameAccount(row.address, entry))
                    )
                );
            }),
        ];
    }
    return vouching;
}

/** Whether a route can be signed at all: a block of this moment passes, one of its shape never. */
function routeCanSign(route: ResolvedRoute): boolean {
    if (route.block === null) return true;
    switch (route.block.kind) {
        case 'payer-unknown':
        case 'already-announced':
        case 'too-many-announcements':
            return true;
        // Two collect only to approve what the first holds open: it must be the first hop to hold
        // a call, reached through plain proxies (`compositionBlock`, `routeStages`).
        case 'collect-in-collect':
            return (
                route.modes.filter(mode => mode === 'collect').length ===
                    MOST_COLLECTING_MULTISIGS &&
                !route.modes.includes('announce') &&
                route.hops
                    .slice(0, route.modes.indexOf('collect'))
                    .every(hop => hop.kind === 'proxy')
            );
        default:
            return false;
    }
}

/**
 * Whether a route puts the account in this wallet's full control: one that can be signed, with no
 * proxy hop narrower than Any. `throughProxies`: only Any proxies to a key here, none announcing
 * first — how a multisig's signatory signs its approvals at once, as Pending signs them.
 */
export async function proveFullControl(
    chain: RoutedSigningChain,
    target: string,
    wallets: readonly StoredWallet[],
    options: { readonly throughProxies?: boolean } = {}
): Promise<boolean> {
    const found = await proveRoutes(chain, { target, wallets });
    return (
        found.proven &&
        found.routes.some(
            route =>
                routeCanSign(route) &&
                route.hops.every(hop => hop.kind !== 'proxy' || hop.proxyType === 'Any') &&
                !(
                    options.throughProxies &&
                    (route.modes.includes('announce') ||
                        route.hops.some(hop => hop.kind !== 'proxy'))
                )
        )
    );
}

/** A multisig as the row it would be here: watched, with its definition. */
export function multisigAsked(
    identity: Pick<StoredWallet, 'id' | 'createdAt'> & Partial<StoredWallet>,
    address: string,
    signatories: readonly string[],
    threshold: number
): StoredWallet {
    return {
        ...identity,
        label: identity.label ?? '',
        source: 'viewonly',
        address,
        signer: { v: 1, kind: 'multisig', signatories: [...signatories], threshold },
    };
}

/**
 * Whether a multisig stands here with nothing read: one of its signatories is a key or a Ledger
 * here, or a multisig on one (`vouchingRows`). Anything else rests on a relation the chain may no
 * longer hold, so it is proven first (`multisigKeptHere`).
 */
export function multisigVouchedHere(
    asked: StoredWallet,
    wallets: readonly StoredWallet[]
): boolean {
    return vouchingRows([...wallets, asked]).includes(asked);
}

/**
 * Whether a multisig may be kept here, by the one rule a restore, Create and a setup's import
 * share. It stands on a signatory that signs here by itself (a key, a Ledger, a row with its own
 * route) when it is vouched for or a route to it is proven, as a restore has always kept one.
 * Else on a watched signatory this phone signs for at once: Any proxies only, from a key here,
 * none with a delay (`throughProxies`) — what lets Pending approve as that signatory. Nothing is
 * read where neither could hold. A read that fails throws.
 */
export async function multisigKeptHere(input: {
    readonly asked: StoredWallet;
    readonly wallets: readonly StoredWallet[];
    readonly proves: DefinitionRowsChain['provesRoute'];
}): Promise<boolean> {
    const multisig = signerDescriptorOf(input.asked);
    if (multisig?.kind !== 'multisig') return false;
    if (hasWalletSigner(multisig.signatories, input.wallets)) {
        return (
            multisigVouchedHere(input.asked, input.wallets) ||
            input.proves(input.asked.address, [...input.wallets, input.asked])
        );
    }
    if (!input.wallets.some(holdsOwnKey)) return false;
    for (const signatory of watchedSignatories(multisig.signatories, input.wallets)) {
        if (await input.proves(signatory.address, input.wallets, { throughProxies: true }))
            return true;
    }
    return false;
}

/**
 * A co-signer's shared setup, taken as this phone may keep it (Import Multisig Setup). The setup
 * itself is read first (`taomsigImport`: its network, its multisig, its address). A multisig
 * already here then takes it as it is — who keeps it was decided when it was added. Anything new
 * is kept by the one rule a restore and Create keep a multisig by (`multisigKeptHere`), which
 * reads the chain only where a signatory rests on a relation. A failed read is said as such.
 */
export async function takeMultisigSetup(input: {
    readonly opened: Parameters<typeof taomsigImport>[0];
    readonly context: Parameters<typeof taomsigImport>[1];
    readonly wallets: readonly StoredWallet[];
    readonly proves: DefinitionRowsChain['provesRoute'];
    /** The multisig is already on this phone: only what the setup brings is taken. */
    readonly alreadyHere: boolean;
}): Promise<{ readonly taken: TaomsigImport } | { readonly refused: string }> {
    const { opened, wallets } = input;
    const taken = taomsigImport(opened, input.context);
    if (taken.status !== 'ok' || input.alreadyHere) return { taken };
    let kept: boolean;
    try {
        kept = await multisigKeptHere({
            asked: multisigAsked(
                { id: 'asked', createdAt: new Date(0).toISOString() },
                opened.address,
                opened.config.signatories,
                opened.config.threshold
            ),
            wallets,
            proves: input.proves,
        });
    } catch {
        return { refused: PROXIES_UNREAD };
    }
    if (kept) return { taken };
    const signatories = opened.config.signatories;
    return {
        refused:
            hasWalletSigner(signatories, wallets) ||
            watchedSignatories(signatories, wallets).length > 0
                ? SIGNATORIES_NOT_SIGNED_HERE
                : SETUP_SIGNER_MISSING,
    };
}

/** Whether a route, not only a row's kind, puts this pure in this wallet's hands. */
export async function controlProven(input: {
    readonly relations: readonly ProxyRelation[];
    readonly wallets: readonly StoredWallet[];
    readonly target: string;
    readonly proves: (target: string, wallets: readonly StoredWallet[]) => Promise<boolean>;
}): Promise<boolean> {
    if (!controlledHere(input.relations, input.wallets)) return false;
    // A delayed relation holds its call first: under it only one multisig can still collect.
    const prompt = input.relations.filter(relation => relation.delay === 0);
    if (controlledHere(prompt, vouchingRows(input.wallets))) return true;
    if (controlledHere(input.relations, vouchingRows(input.wallets, 1))) return true;
    return input.proves(input.target, input.wallets);
}

export interface DefinitionRowsChain {
    /** The pure's proxies on the finalized block. */
    readonly controllersOf: (pure: string) => Promise<readonly ProxyRelation[]>;
    /** The runtime's index of a proxy type on this network, or null when unknown. */
    readonly proxyTypeIndex: (proxyType: string) => number | null;
    /** Whether a route reaches the account from these rows, on a block read now (`proveFullControl`). */
    readonly provesRoute: (
        target: string,
        wallets: readonly StoredWallet[],
        options?: { readonly throughProxies?: boolean }
    ) => Promise<boolean>;
}

/**
 * Lists what may be listed, again while a row made here lets another stand on it: a pure under a
 * multisig whose signatory is itself a pure. Judged by what the network in view shows. Resolves
 * to the rows written; a definition refused or not proven is left as it is.
 */
export async function listDefinitionRows(input: {
    readonly pkg: RecoveryPackage;
    readonly wallets: readonly StoredWallet[];
    /** The verified genesis of the network in view. */
    readonly genesis: Genesis;
    readonly chain: DefinitionRowsChain;
    /** The network in view, where a pure's row is kept: a memory-only one keeps it for itself. */
    readonly scope?: NetworkCacheScope;
}): Promise<StoredWallet[]> {
    const { pkg, genesis, chain } = input;
    const wallets = [...input.wallets];
    const listed: StoredWallet[] = [];
    const puresHere = puresKeptOn(pkg, genesis);
    const shown = () => rowsShownOn(wallets, puresHere);
    const controllers = new Map<string, Promise<readonly ProxyRelation[]>>();
    const controllersOf = (pure: string) => {
        const read = controllers.get(pure) ?? chain.controllersOf(pure);
        controllers.set(pure, read);
        return read;
    };
    // A file's id, date and pin, as every row restored from it takes them.
    const identity = (def: ReturnType<typeof unlistedDefinitions>[number]) =>
        rowIdentity(def, wallets, uuidv4);
    // Each definition writes once: a row need not retire the entry it came from, when a stored
    // address is not the one the row is written at.
    const written = new Set<string>();
    const unlisted = () =>
        unlistedDefinitions(pkg, wallets).filter(def => !written.has(def.address));
    const keep = async (address: string, write: () => Promise<StoredWallet>) => {
        try {
            const row = await write();
            written.add(address);
            listed.push(row);
            wallets.push(row);
        } catch (error) {
            if (!(error instanceof DefinitionRefusedError)) throw error;
        }
    };
    let before: number;
    do {
        before = listed.length;
        for (const def of unlisted()) {
            const multisig = multisigOf(def);
            if (!multisig) continue;
            // Judged and proven as a row: the proof finds a multisig among rows only.
            const asked = multisigAsked(
                { ...identity(def), label: def.label },
                def.address,
                multisig.signatories,
                multisig.threshold
            );
            if (!(await multisigKeptHere({ asked, wallets: shown(), proves: chain.provesRoute })))
                continue;
            await keep(def.address, () =>
                keepMultisigAccount({
                    ...identity(def),
                    label: def.label,
                    signatories: multisig.signatories,
                    threshold: multisig.threshold,
                })
            );
        }
        for (const def of unlisted()) {
            if (def.signer.kind !== 'pure_proxy') continue;
            const meta = pkg.networks[genesis.toLowerCase()]?.pureMetas[def.address];
            if (!meta || meta.proxyType !== 'Any') continue;
            const proxyTypeIndex = chain.proxyTypeIndex(meta.proxyType);
            if (proxyTypeIndex === null) continue;
            const proven = await controlProven({
                relations: await controllersOf(def.address),
                wallets: shown(),
                target: def.address,
                proves: chain.provesRoute,
            });
            if (!proven) continue;
            await keep(def.address, () =>
                keepPureProxyAccount({
                    ...identity(def),
                    label: def.label,
                    genesis,
                    meta: {
                        address: meta.address,
                        spawner: meta.spawner,
                        proxyType: meta.proxyType,
                        index: meta.index,
                        height: meta.height,
                        extIndex: meta.extIndex,
                    },
                    proxyTypeIndex,
                    scope: input.scope,
                })
            );
        }
    } while (listed.length > before);
    return listed;
}
