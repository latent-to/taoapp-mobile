/**
 * Signing for an account through a route (§7.2): everything between "the account should do
 * this" and the leaf's signature, and from the signature to the chain — the pieces that do not
 * depend on any screen.
 *
 * - `planRoutedSignature`: one finalized block, read once and pinned; the routes the phone can
 *   sign through; the chosen one's calls, fees, costs and the pending operations it would
 *   collide with. Nothing is signed, nothing is written.
 * - `confirmRoutedPlan`: the same, read again right before signing; anything that moved — the
 *   route, the bytes, the payer, a fee that rose, a cost that no longer fits — refuses.
 * - `keepRoutedPreimages`: the call bytes behind every hash the signature names, kept and read
 *   back before any signature leaves the device (§10.7); a failure signs nothing.
 * - `publishRoutedStage`: the journal entry written before the bytes go out, the submission,
 *   and an uncertain hand-off kept as such — never signed or sent again.
 * - `signRoutedStage`: all of it in order, for the first stage of a reviewed route; the leaf's
 *   nonce booked like any signature's, so nothing signs for it again until the chain settles it.
 *
 * A route without hops is the account's own key: it is signed directly, as today (R-b).
 */
import { blocksLeft, countdownWords } from './block-countdown';
import { encodeAddress } from '@polkadot/util-crypto';
import { hexToU8a } from '@polkadot/util';
import type {
    StoredWallet,
    TransactionMethod,
    TransactionPayload,
    TransactionSigningProfile,
} from '@/src/types/wallet';
import { isInAppSource, payloadSpecVersion } from '@/src/types/wallet';
import { isValidLedgerAccountDescriptor } from '@/src/lib/ledger-account';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import {
    publicKeyOf,
    readAccountBalances,
    readHotkeyOwners,
    readMultisigOperations,
    type MultisigOperation,
    type PinnedStateReader,
    type PublicKeyHex,
} from './proxy-relations';
import type { ProxyFilterTable } from './proxy-filters';
import { strictAmountLimit } from './proxy-filter-evaluator';
import { readProxyConstants } from './proxy-constants';
import { collectRouteSnapshot, type ConsentPair, type MultisigDefinition } from './route-snapshot';
import {
    announcementDepositorsIn,
    callFunding,
    fundingAccountsIn,
    proxyFeeConsentsIn,
    proxyRealsIn,
    walkDispatch,
} from './call-dispatch';
import { COLDKEY_PAYS } from './fee-payer';
import { wrappedMethodOf, type ExistingStep, type RouteLayer } from './route-calls';
import {
    leafPaysRoute,
    resolveRoutes,
    type LeafKind,
    type ResolveRefusal,
    type ResolvedRoute,
    type ResolveInput,
    type RouteBlock,
} from './route-resolver';
import { foldRoutes, type FoldNode } from './route-fold';
import type { RouteHop, RoutePreference } from './route-preferences';
import {
    executionFunding,
    routeCosts,
    sameCostSource,
    type ExecutionFunding,
    type CostBlock,
    type RouteCosts,
} from './route-costs';
import { signerDescriptorOf } from './signer-descriptor';
import { keepOwnPreimage, type PreimageRef } from './wallet-recovery-store';
import { followCreation, type CreationWait } from './pure-capture';
import type { CreationStep } from './creation-path';
import {
    AccountSettlingError,
    SignatureCheckFailedError,
    blocksUntilAccountSettles,
    isPendingRoute,
    ownEntryHolds,
    readPendingTransactions,
    reservationFromPayload,
    routedEntryHolds,
    sameKey,
    transactionValidityFromPayload,
    type NonceReservation,
    type PendingRoute,
    type PendingTransaction,
} from './pending-transactions';
import {
    ExtrinsicSubmissionUncertainError,
    type LedgerOperationOptions,
    type TransactionPublicationGuard,
} from '@/src/types/ledger';
import { nodeRefused } from './staking-executor';
import {
    coldkeySwapGuardCopy,
    FEE_PAYER_CANNOT_PAY,
    safeModeGuardCopy,
    type ChainRefusalCopy,
} from './transaction-copy';
import { isFeePaymentRefusal, type ExtrinsicOutcome } from './subtensor-ws-client';

/** The calls of the snapshot's own runtime (`SubtensorWSClient.getRouteCodec`). */
export interface RouteCodec {
    encodeHex(method: TransactionMethod): string;
    read(method: TransactionMethod): import('./subtensor-call-decoder').CallStructure;
    hashOf(method: TransactionMethod): string;
}

/** What a plan reads from the chain; the client, or a fake in tests. */
export interface RoutedSigningChain {
    getFinalizedBlockHash(): Promise<string>;
    pinnedStateReader(blockHash: string): Promise<PinnedStateReader>;
    getProxyFilterTable(): Promise<ProxyFilterTable>;
    getRouteCodec(specVersion: number): Promise<RouteCodec>;
    estimateFeeRao(
        signer: string,
        method: TransactionMethod,
        profile: TransactionSigningProfile
    ): Promise<bigint | null>;
    /** The fee of the MEV Shield wrapper `signer` sends around `innerMethod`. */
    estimateShieldWrapperFeeRao(
        signer: string,
        innerMethod: TransactionMethod,
        profile?: TransactionSigningProfile,
        innerSigner?: { address: string; profile?: TransactionSigningProfile }
    ): Promise<bigint | null>;
}

/**
 * The MEV Shield envelope a routed swap travels in: the leaf's own wrapper around its
 * `proxy(…)` (`direct`), or one its personal relay signs. The shield is never inside the route.
 */
export type RoutedEnvelopeRequest =
    { readonly kind: 'direct' } | { readonly kind: 'personal'; readonly relay: string };

/** The envelope a plan was priced with: who signs the wrapper and what it costs. */
export interface RoutedEnvelope {
    readonly kind: 'direct' | 'personal';
    readonly signer: string;
    readonly feeRao: bigint;
}

export interface RoutedRequest {
    /** The account the call is for. */
    readonly target: string;
    readonly intent: TransactionMethod;
    /** Every account on this device: its keys are the leaves, its definitions the multisigs. */
    readonly wallets: readonly StoredWallet[];
    readonly preference: RoutePreference | null;
    /** What the intent spends from the target besides deposits (a transfer's amount). */
    readonly intentSpendRao: bigint;
    /** The route the person picked; absent, the resolver's default. */
    readonly chosen?: readonly RouteHop[];
    /**
     * The shield envelope the stage would be sent in. Taken only on a route that signs at once
     * through an in-app leaf; any other goes plain, and its plan says so (`envelope: null`).
     */
    readonly envelope?: RoutedEnvelopeRequest;
    /**
     * A flow's own rule over the routes it takes (a swap that may not run late takes no
     * route that waits). The default is then the first route the chain lets sign and the flow
     * allows; a route the person picked is planned as picked.
     */
    readonly allows?: (route: ResolvedRoute) => boolean;
    /**
     * A step already on chain the route acts on — an open multisig operation approved, executed
     * or cancelled, a mature announcement executed — instead of starting one. Its state is read
     * again on the plan's own block (R-e).
     */
    readonly existing?: ExistingStep;
}

/** One preimage to keep before signing: its place in the package and the bytes. */
export interface RoutedPreimage {
    readonly ref: PreimageRef;
    readonly callHex: string;
}

export interface RoutedPlan {
    readonly genesisHash: string;
    readonly blockHash: string;
    readonly specVersion: number;
    /** Every route found, in §10.11's order, the signable and the blocked. */
    readonly routes: readonly ResolvedRoute[];
    /** The chooser's tree over `routes`: every step's honesty in one fold. */
    readonly fold: FoldNode;
    readonly defaultIndex: number | null;
    /** The search hit a budget: a route may exist that is not listed. */
    readonly truncated: boolean;
    readonly route: ResolvedRoute;
    readonly leaf: StoredWallet;
    readonly profile: TransactionSigningProfile;
    /** Each stage's fee, weighed for the leaf, in rao. */
    readonly stageFees: readonly bigint[];
    readonly costs: RouteCosts;
    /** Each stage's call bytes, as they will be signed. */
    readonly stageHex: readonly string[];
    readonly preimages: readonly RoutedPreimage[];
    /** The shield envelope it is priced with, or null when it goes plain. */
    readonly envelope: RoutedEnvelope | null;
    /**
     * The strictest amount limit a proxy type on the route puts on the intent (SmallTransfer),
     * in the call's own unit; null when none does. A transfer's MAX stays below it.
     */
    readonly amountLimitRao: bigint | null;
}

export type RoutedRefusal =
    /**
     * The account's own key: signed directly, not through a route — priced as any route is
     * (`fee`, `costs`), or blocked by what would refuse it (`block`); neither when unpriced.
     */
    | {
          readonly kind: 'direct';
          readonly block?: RouteBlock;
          readonly fee?: bigint;
          readonly costs?: RouteCosts;
      }
    | { readonly kind: 'resolve'; readonly refusal: ResolveRefusal }
    /** The route picked is no longer one of the routes found. */
    | { readonly kind: 'chosen-gone' }
    /** No route the phone can sign through. */
    | { readonly kind: 'no-signable-route' }
    | { readonly kind: 'blocked'; readonly block: RouteBlock }
    /**
     * A runtime guard stops every route through these accounts whatever they allow (§10.9): a
     * coldkey swap on one of them, or the chain paused in safe mode.
     */
    | {
          readonly kind: 'guard';
          readonly guard:
              | {
                    readonly kind: 'coldkey-swap';
                    readonly account: PublicKeyHex;
                    readonly state: 'announced' | 'locked' | 'disputed';
                }
              | {
                    readonly kind: 'safe-mode';
                    readonly untilBlock: number;
                    /** The finalized block it was read on: how long is left counts from it. */
                    readonly atBlock: number;
                };
      }
    /** The leaf's account is no longer on this device. */
    | { readonly kind: 'leaf-missing' }
    /** A stage's fee could not be weighed. */
    | { readonly kind: 'fee-unknown'; readonly stage: number }
    /** Something on the route cannot be paid: what each account would pay, with the blocks. */
    | {
          readonly kind: 'costs';
          readonly blocks: readonly CostBlock[];
          readonly costs?: RouteCosts;
      }
    /** The multisig already has this very call pending: approve that one instead. */
    | { readonly kind: 'already-pending'; readonly multisig: PublicKeyHex }
    /** Read again before signing, something had moved. */
    | { readonly kind: 'conditions-changed' }
    /** The multisig operation acted on cannot take this step now (`existingOperationRefusal`). */
    | { readonly kind: 'operation'; readonly reason: OperationRefusal }
    /**
     * The leaf signed a routed transaction the chain has not settled yet, or is signing one now:
     * nothing more is signed by it until then.
     */
    | { readonly kind: 'in-flight' };

export type RoutedPlanResult =
    | { readonly ok: true; readonly plan: RoutedPlan }
    | {
          readonly ok: false;
          readonly refusal: RoutedRefusal;
          /** The routes found, when there were any: what the person may choose from instead. */
          readonly routes?: readonly ResolvedRoute[];
          /** The chooser's tree over them, for the diagnostic face. */
          readonly fold?: FoldNode;
      };

const ss58 = (publicKey: PublicKeyHex) => encodeAddress(hexToU8a(publicKey), 42);

/**
 * The key a row holds on this device, if any: its own, or a Ledger it can reach — one whose
 * device it has connected from its own account, the only device a leaf signs on.
 */
export function leafKindOf(wallet: StoredWallet): LeafKind | null {
    if (isInAppSource(wallet.source)) return 'in-app';
    return wallet.source === 'ledger' &&
        isValidLedgerAccountDescriptor(wallet.ledger, wallet.address) &&
        !!wallet.ledger?.deviceId
        ? 'ledger'
        : null;
}

/**
 * This device's keys, as the resolver's leaves. The target's own key counts whether or not its
 * Ledger was connected here: its hop-less route is today's direct path, which connects it.
 */
function leavesOf(
    wallets: readonly StoredWallet[],
    target: PublicKeyHex
): Map<PublicKeyHex, LeafKind> {
    const leaves = new Map<PublicKeyHex, LeafKind>();
    for (const wallet of wallets) {
        const key = publicKeyOf(wallet.address);
        const own =
            key === target &&
            wallet.source === 'ledger' &&
            isValidLedgerAccountDescriptor(wallet.ledger, wallet.address);
        const kind = own ? 'ledger' : leafKindOf(wallet);
        if (kind) leaves.set(key, kind);
    }
    return leaves;
}

/** The multisig definitions this device holds, mirrored on their watched rows. */
function multisigsOf(wallets: readonly StoredWallet[]): Map<PublicKeyHex, MultisigDefinition> {
    const multisigs = new Map<PublicKeyHex, MultisigDefinition>();
    for (const wallet of wallets) {
        const signer = signerDescriptorOf(wallet);
        if (signer?.kind !== 'multisig') continue;
        multisigs.set(publicKeyOf(wallet.address), {
            signatories: signer.signatories.map(publicKeyOf),
            threshold: signer.threshold,
        });
    }
    return multisigs;
}

const sameHops = (a: readonly RouteHop[], b: readonly RouteHop[]) =>
    JSON.stringify(a) === JSON.stringify(b);

/** The first call of this name down a chain of wrapped methods (envelope included), outermost first. */
function wrapped(
    method: TransactionMethod,
    pallet: string,
    name: string
): TransactionMethod | null {
    let current: TransactionMethod | null = method;
    while (current) {
        if (current.moduleName === pallet && current.callName === name) return current;
        current = wrappedMethodOf(current);
    }
    return null;
}

const innerOf = (method: TransactionMethod) => method.args.call as TransactionMethod;

/** The call bytes every hash the route's signatures name stand for. */
function preimagesOf(route: ResolvedRoute, codec: RouteCodec): RoutedPreimage[] {
    const preimages: RoutedPreimage[] = [];
    const opening = route.stages.find(
        stage => stage.kind === 'open-multisig' || stage.kind === 'open-step'
    );
    if (opening) {
        const asMulti = wrapped(opening.method, 'Multisig', 'as_multi');
        // The operation opened is the last collecting multisig's: its signatories need
        // these bytes; the step's own operation already has its preimage with its depositor.
        const hop = route.hops[route.modes.lastIndexOf('collect')];
        if (!asMulti || hop?.kind !== 'multisig') throw new Error('An opening without its call');
        const call = innerOf(asMulti);
        preimages.push({
            ref: { kind: 'multisig', multisig: ss58(hop.multisig), callHash: codec.hashOf(call) },
            callHex: codec.encodeHex(call),
        });
    }
    const announcing = route.stages.find(stage => stage.announcement);
    const executing = route.stages.find(stage => stage.kind === 'execute-announced');
    if (announcing?.announcement && executing) {
        const call = innerOf(executing.method);
        const callHash = codec.hashOf(call);
        if (callHash !== announcing.announcement.callHash.toLowerCase()) {
            throw new Error('The announcement names another call');
        }
        preimages.push({
            ref: {
                kind: 'announcement',
                callHash,
                delegate: announcing.announcement.delegate,
                real: announcing.announcement.real,
            },
            callHex: codec.encodeHex(call),
        });
    }
    return preimages;
}

/** One finalized block read for `request`: its snapshot, codec and constants, and its routes. */
async function resolveOnFinalized(
    chain: RoutedSigningChain,
    request: Pick<RoutedRequest, 'target' | 'intent' | 'wallets' | 'preference' | 'existing'>
) {
    const target = publicKeyOf(request.target);
    const leaves = leavesOf(request.wallets, target);
    const multisigs = multisigsOf(request.wallets);
    const blockHash = await chain.getFinalizedBlockHash();
    const reader = await chain.pinnedStateReader(blockHash);
    // A coldkey-pays call signed by the target's own key is paid by the hotkey's owner: read on
    // this block, so the account's own route is judged and found direct (R-b). Every other
    // route's top call is a wrapper, which the chain never charges to an owner.
    const ownerPays =
        COLDKEY_PAYS.has(`${request.intent.moduleName}.${request.intent.callName}`) &&
        leaves.has(target);
    const codecRead = chain.getRouteCodec(reader.specVersion);
    // Every account the call acts for through a proxy inside it is judged by its own proxy
    // list: read beside the walk, with the real of an announcement executed. The walk
    // starts at once; only these lists, read after it, wait for the codec.
    // The call's own proxies also continue the route's proxy chain for its fee: each one's
    // consent for the account that dispatches it is read with the walk's (spec 482).
    const nestedOf = codecRead.then(
        codec => {
            const options = { maxSignatories: readProxyConstants(reader.storage).maxSignatories };
            try {
                const read = codec.read(request.intent);
                return {
                    reals: [
                        ...proxyRealsIn(read, target, options),
                        ...fundingAccountsIn(read, target, options),
                    ],
                    consents: proxyFeeConsentsIn(read, target, options),
                    announcers: announcementDepositorsIn(read, target, options),
                };
            } catch {
                // Unreadable: the resolver refuses it as such.
                return { reals: [], consents: [], announcers: [] };
            }
        },
        // No codec: the plan fails on it below; the walk need not wait to say so.
        () => ({
            reals: [] as PublicKeyHex[],
            consents: [] as ConsentPair[],
            announcers: [] as PublicKeyHex[],
        })
    );
    const alsoProxiesOf = nestedOf.then(nested => [
        ...(request.existing?.kind === 'announced' ? [request.existing.real] : []),
        ...nested.reals,
    ]);
    const alsoConsentsOf = nestedOf.then(nested => nested.consents);
    // An announcement made inside the call, and one a key that is neither side executes.
    const alsoAnnouncementsOf = nestedOf.then(nested => [
        ...(request.existing?.kind === 'announced' ? [request.existing.delegate] : []),
        ...nested.announcers,
    ]);
    const [table, codec, snapshot, owners] = await Promise.all([
        chain.getProxyFilterTable(),
        codecRead,
        collectRouteSnapshot(reader, {
            target,
            multisigs,
            alsoProxiesOf,
            alsoConsentsOf,
            alsoAnnouncementsOf,
        }),
        ownerPays ? readHotkeyOwners(reader, [target]) : null,
    ]);
    const constants = readProxyConstants(reader.storage);
    const resolveInput: ResolveInput = {
        target,
        intent: request.intent,
        snapshot,
        table,
        constants,
        multisigs,
        leaves,
        preference: request.preference,
        read: codec.read,
        hashOf: codec.hashOf,
        ...(owners ? { hotkeyOwner: (hotkey: PublicKeyHex) => owners.get(hotkey) } : {}),
        ...(request.existing ? { existing: request.existing } : {}),
    };
    return {
        target,
        reader,
        snapshot,
        codec,
        constants,
        resolveInput,
        resolution: resolveRoutes(resolveInput),
    };
}

/** The row holding the target's own key: its Ledger counts whether or not it connected here. */
function ownKeyRow(wallets: readonly StoredWallet[], key: PublicKeyHex): StoredWallet | undefined {
    return wallets.find(
        wallet => publicKeyOf(wallet.address) === key && leavesOf([wallet], key).has(key)
    );
}

/**
 * The account's own route, priced: the direct path shows its fee and deposits from the
 * same table as any route, and a guard or filter that blocks it says so.
 */
async function directRefusal(
    chain: RoutedSigningChain,
    request: RoutedRequest,
    route: ResolvedRoute,
    found: Awaited<ReturnType<typeof resolveOnFinalized>>,
    routes: readonly ResolvedRoute[],
    fold: FoldNode
): Promise<RoutedPlanResult> {
    if (route.block) {
        return { ok: false, refusal: { kind: 'direct', block: route.block }, routes, fold };
    }
    const own = ownKeyRow(request.wallets, route.leaf);
    if (!own) return { ok: false, refusal: { kind: 'direct' }, routes, fold };
    const profile: TransactionSigningProfile = own.source === 'ledger' ? 'ledger' : 'standard';
    const [fee, balances] = await Promise.all([
        chain.estimateFeeRao(own.address, route.stages[0].method, profile),
        readAccountBalances(found.reader, [
            ...route.accounts,
            ...fundingAccountsIn(route.intent, route.accounts[0], found.constants),
        ]),
    ]);
    if (fee === null) return { ok: false, refusal: { kind: 'direct' }, routes, fold };
    const costs = routeCosts({
        route,
        stageFees: [fee],
        constants: found.constants,
        snapshot: found.snapshot,
        balances,
        intentSpendRao: request.intentSpendRao,
    });
    return { ok: false, refusal: { kind: 'direct', fee, costs }, routes, fold };
}

/**
 * Whether `target` is reachable from this device at all, on one finalized block: some route to
 * a local key exists, whatever a particular call would be allowed through it (§7.6 "act as",
 * live-proven). The routes come back judged for a plain remark, blocked ones included.
 */
export async function proveRoutes(
    chain: RoutedSigningChain,
    request: { readonly target: string; readonly wallets: readonly StoredWallet[] }
): Promise<
    | {
          readonly proven: true;
          readonly fold: FoldNode;
          readonly routes: readonly ResolvedRoute[];
          readonly truncated: boolean;
      }
    | {
          readonly proven: false;
          /**
           * `own-key`: the account is this phone's own and no route reaches it from elsewhere;
           * `deprecated-only`: every relation reaching it is of a deprecated type, which allows
           * nothing at all.
           */
          readonly refusal: ResolveRefusal | 'own-key' | 'deprecated-only';
      }
> {
    const found = await resolveOnFinalized(chain, {
        target: request.target,
        wallets: request.wallets,
        preference: null,
        intent: { moduleName: 'System', callName: 'remark', args: { remark: '0x' } },
    });
    if (!found.resolution.ok) return { proven: false, refusal: found.resolution.refusal };
    const withHops = found.resolution.routes.filter(route => route.hops.length > 0);
    if (withHops.length === 0) return { proven: false, refusal: 'own-key' };
    // A relation of a deprecated type allows nothing at all: it reaches the account in name only.
    const routed = withHops.filter(
        route =>
            !(
                route.block?.kind === 'refused' &&
                !route.block.verdict.allowed &&
                route.block.verdict.reason === 'deprecated-type'
            )
    );
    if (routed.length === 0) return { proven: false, refusal: 'deprecated-only' };
    return {
        proven: true,
        routes: routed,
        truncated: found.resolution.truncated,
        fold: foldRoutes({
            routes: routed,
            truncated: found.resolution.truncated,
            snapshot: found.snapshot,
            multisigs: found.resolveInput.multisigs,
            leaves: found.resolveInput.leaves,
        }),
    };
}

export type OperationRefusal =
    /** No operation of this call hash is open on the multisig any more. */
    | 'gone'
    /** One is, opened at another timepoint: not the operation reviewed. */
    | 'moved'
    /** This signatory approved it already, or enough have: nothing to approve. */
    | 'already-approved'
    /** Executing needs the threshold met, this signatory's approval counted. */
    | 'not-enough-approvals'
    /** Only the signatory who opened it, holding its deposit, cancels it. */
    | 'not-depositor';

/**
 * Whether an open multisig operation can take this step from `signatory`, by the pallet's own
 * rules (frame/multisig 656-722, 818-847): the operation must be there at the timepoint named;
 * an approval needs a signatory who has not voted while approvals are short of the threshold;
 * an execution needs the threshold met counting this signatory's vote when still due; only the
 * depositor cancels. Null when it can.
 */
export function existingOperationRefusal(input: {
    readonly step: Exclude<ExistingStep, { kind: 'announced' }>;
    readonly operation: MultisigOperation | undefined;
    readonly signatory: PublicKeyHex;
    readonly threshold: number;
}): OperationRefusal | null {
    const { step, operation, signatory, threshold } = input;
    if (!operation) return 'gone';
    if (
        operation.when.height !== step.timepoint.height ||
        operation.when.index !== step.timepoint.index
    ) {
        return 'moved';
    }
    const voted = operation.approvals.includes(signatory);
    const approvals = operation.approvals.length;
    switch (step.kind) {
        case 'multisig-approve':
            return voted || approvals >= threshold ? 'already-approved' : null;
        case 'multisig-execute': {
            const counted = approvals + (!voted && approvals < threshold ? 1 : 0);
            return counted >= threshold ? null : 'not-enough-approvals';
        }
        case 'multisig-cancel':
            return operation.depositor === signatory ? null : 'not-depositor';
    }
}

/**
 * Existing multisig Execute only. Both head and finalized must fund the exact held operation;
 * a top-up can therefore need finalization before review passes. Confirmation still owns
 * changed route/bytes/payers/fees, and balances can move after this read.
 */
export async function checkMultisigExecutionFunding(
    chain: RoutedSigningChain & { getHeadBlockHash(): Promise<string> },
    input: {
        readonly plan: RoutedPlan;
        readonly request: Pick<RoutedRequest, 'intent' | 'existing'>;
    }
): Promise<ExecutionFunding> {
    const { plan, request } = input;
    const existing = request.existing;
    if (existing?.kind !== 'multisig-execute' || plan.route.stages[0]?.kind !== 'submit')
        return { kind: 'sufficient' };
    try {
        const hashes = await Promise.all([chain.getHeadBlockHash(), chain.getFinalizedBlockHash()]);
        const results = await Promise.all(
            hashes.map(async blockHash => {
                const pinned = await chain.pinnedStateReader(blockHash);
                if (
                    pinned.genesisHash.toLowerCase() !== plan.genesisHash.toLowerCase() ||
                    pinned.specVersion !== plan.specVersion
                )
                    return { kind: 'unknown' } as const;
                // Missing requested keys are unread, not an absent account with default balances.
                const reader: PinnedStateReader = {
                    ...pinned,
                    getStorageBatch: async keys => {
                        const values = await pinned.getStorageBatch(keys);
                        if (keys.some(key => !values.has(key)))
                            throw new Error('A funding snapshot is incomplete');
                        return values;
                    },
                };
                const constants = readProxyConstants(reader.storage);
                const codec = await chain.getRouteCodec(reader.specVersion);
                if (codec.hashOf(request.intent).toLowerCase() !== existing.callHash.toLowerCase())
                    return { kind: 'unknown' } as const;
                const intent = codec.read(request.intent);
                const analysis = callFunding(intent, publicKeyOf(existing.multisig), constants);
                if (!analysis.supported)
                    return { kind: 'unsupported', call: analysis.call } as const;
                // The held outer wrapper, not an arbitrary stateful multisig in its intent.
                let execution: { signatory: PublicKeyHex; threshold: number } | null = null;
                walkDispatch(
                    plan.route.stages[0].call,
                    plan.route.leaf,
                    constants,
                    (_call, origin, step) => {
                        if (
                            !execution &&
                            step.kind === 'multisig' &&
                            step.multisig === publicKeyOf(existing.multisig) &&
                            step.threshold > 1
                        ) {
                            execution = { signatory: origin, threshold: step.threshold };
                        }
                    }
                );
                const outer = execution as { signatory: PublicKeyHex; threshold: number } | null;
                if (!outer) return { kind: 'unknown' } as const;
                const [operations, snapshot] = await Promise.all([
                    readMultisigOperations(reader, existing.multisig),
                    collectRouteSnapshot(reader, {
                        target: plan.route.accounts[0],
                        multisigs: new Map(),
                        maxHops: 1,
                        alsoProxiesOf: fundingAccountsIn(
                            intent,
                            publicKeyOf(existing.multisig),
                            constants
                        ),
                        alsoAnnouncementsOf: announcementDepositorsIn(
                            intent,
                            publicKeyOf(existing.multisig),
                            constants
                        ),
                    }),
                ]);
                const operation = operations.find(
                    item => item.callHash.toLowerCase() === existing.callHash.toLowerCase()
                );
                if (!operation || existingOperationRefusal({ step: existing, operation, ...outer }))
                    return { kind: 'unknown' } as const;
                const balances = await readAccountBalances(reader, [
                    ...plan.route.accounts,
                    ...fundingAccountsIn(intent, publicKeyOf(existing.multisig), constants),
                    operation.depositor,
                    ...plan.costs.lines.map(line => line.account),
                ]);
                const costs = routeCosts({
                    route: { ...plan.route, blockHash, intent },
                    constants,
                    snapshot,
                    balances,
                    stageFees: plan.stageFees,
                    intentSpendRao: 0n,
                    extraLines: plan.costs.lines.filter(line => line.kind === 'envelope-fee'),
                });
                return executionFunding({
                    analysis,
                    costs,
                    balances,
                    operation,
                    existentialDeposit: constants.existentialDeposit,
                });
            })
        );
        // An unread snapshot is distinct from a known shortfall; neither can pass.
        return (
            results.find(result => result.kind === 'unknown' || result.kind === 'unsupported') ??
            results.find(result => result.kind === 'shortfall') ?? { kind: 'sufficient' }
        );
    } catch {
        return { kind: 'unknown' };
    }
}

/**
 * The routes this device can sign for `request.target` through, and the chosen one priced and
 * checked — all on one finalized block. Nothing is signed or written. The account's own key is
 * not a route: it answers `direct`, priced.
 */
export async function planRoutedSignature(
    chain: RoutedSigningChain,
    request: RoutedRequest
): Promise<RoutedPlanResult> {
    const found = await resolveOnFinalized(chain, request);
    const { reader, snapshot, codec, constants, resolveInput, resolution } = found;
    if (
        !resolution.ok &&
        resolution.refusal !== 'no-route' &&
        resolution.refusal !== 'search-truncated'
    )
        return { ok: false, refusal: { kind: 'resolve', refusal: resolution.refusal } };
    const routes = resolution.ok ? resolution.routes : [];
    const fold = foldRoutes({
        routes,
        truncated: resolution.ok ? resolution.truncated : resolution.refusal === 'search-truncated',
        snapshot,
        multisigs: resolveInput.multisigs,
        leaves: resolveInput.leaves,
    });
    if (!resolution.ok)
        return {
            ok: false,
            refusal: { kind: 'resolve', refusal: resolution.refusal },
            routes,
            fold,
        };
    let route: ResolvedRoute | undefined;
    if (request.chosen) {
        route = routes.find(
            candidate =>
                sameHops(candidate.hops, request.chosen!) && (request.allows?.(candidate) ?? true)
        );
        if (!route) return { ok: false, refusal: { kind: 'chosen-gone' }, routes, fold };
    } else {
        // With none signable, the first in rank says why: a guard, a filter, a composition.
        route = routes[resolution.defaultIndex ?? 0];
        if (request.allows && !request.allows(route)) {
            route =
                routes.find(candidate => candidate.block === null && request.allows!(candidate)) ??
                route;
        }
        // A step on an open operation is taken by a signatory the pallet lets take it: of the
        // signable routes, the first whose signatory can — not merely the first in rank.
        const step = request.existing?.kind === 'announced' ? null : (request.existing ?? null);
        if (step) {
            const open = (await readMultisigOperations(reader, ss58(step.multisig))).find(
                operation => operation.callHash.toLowerCase() === step.callHash.toLowerCase()
            );
            const threshold =
                resolveInput.multisigs.get(publicKeyOf(step.multisig))?.threshold ?? 0;
            const able = routes.find(candidate => {
                if (candidate.block !== null) return false;
                // The step's own rule stands over the walk: an offer that pinned whose
                // approval is cast is never signed around to an abler signatory.
                if (request.allows && !request.allows(candidate)) return false;
                const hop = candidate.hops.find(
                    entry =>
                        entry.kind === 'multisig' &&
                        publicKeyOf(entry.multisig) === publicKeyOf(step.multisig)
                );
                return (
                    hop?.kind === 'multisig' &&
                    existingOperationRefusal({
                        step,
                        operation: open,
                        signatory: publicKeyOf(hop.signatory),
                        threshold,
                    }) === null
                );
            });
            if (able) route = able;
        }
    }
    if (route.hops.length === 0) return directRefusal(chain, request, route, found, routes, fold);
    if (route.block) {
        const reason = route.block.kind === 'refused' ? route.block.verdict : null;
        if (reason && !reason.allowed && reason.reason === 'coldkey-swap') {
            // The real of an announcement executed is judged too, off the route.
            const judged = [
                ...route.accounts,
                ...(request.existing?.kind === 'announced' ? [request.existing.real] : []),
            ];
            // The account the guard refused, as the verdict names it; else the first one under a swap.
            const swapped =
                reason.origin ??
                judged.find(account => {
                    const state = snapshot.guards.coldkeySwap.get(account);
                    return state !== undefined && state !== 'none';
                });
            const state = swapped ? snapshot.guards.coldkeySwap.get(swapped) : undefined;
            if (swapped && state !== undefined && state !== 'none') {
                return {
                    ok: false,
                    refusal: {
                        kind: 'guard',
                        guard: {
                            kind: 'coldkey-swap',
                            account: swapped,
                            // A swap announced under the lock is refused as the lock is.
                            state: state === 'locked-announced' ? 'locked' : state,
                        },
                    },
                    routes,
                    fold,
                };
            }
        }
        const until = snapshot.guards.safeModeUntil;
        if (reason && !reason.allowed && reason.reason === 'safe-mode' && until !== null) {
            return {
                ok: false,
                refusal: {
                    kind: 'guard',
                    guard: { kind: 'safe-mode', untilBlock: until, atBlock: snapshot.blockNumber },
                },
                routes,
                fold,
            };
        }
        return {
            ok: false,
            refusal:
                !request.chosen && resolution.defaultIndex === null && routes.length > 1
                    ? { kind: 'no-signable-route' }
                    : { kind: 'blocked', block: route.block },
            routes,
            fold,
        };
    }

    const leaf = request.wallets.find(
        wallet => publicKeyOf(wallet.address) === route!.leaf && leafKindOf(wallet) !== null
    );
    if (!leaf) return { ok: false, refusal: { kind: 'leaf-missing' }, routes, fold };
    const profile: TransactionSigningProfile = leaf.source === 'ledger' ? 'ledger' : 'standard';

    // A collecting route opens one operation per call: the pending ones are read with the rest.
    // One acting on an operation already open reads that operation instead.
    const step = request.existing?.kind === 'announced' ? null : (request.existing ?? null);
    const stepHop = step
        ? route.hops.find(
              (hop): hop is Extract<RouteHop, { kind: 'multisig' }> =>
                  hop.kind === 'multisig' &&
                  publicKeyOf(hop.multisig) === publicKeyOf(step.multisig)
          )
        : undefined;
    if (step && !stepHop) throw new Error('A route acting on an operation without its multisig');
    // The operation this route would open is the last collecting multisig's: the step's own
    // multisig opens nothing (its operation already exists), but a signatory multisig casting
    // the step opens a second operation of its own, checked like any opening.
    const lastCollect = route.hops[route.modes.lastIndexOf('collect')];
    const collecting = step ? (lastCollect === stepHop ? undefined : lastCollect) : lastCollect;
    let openingHash: string | null = null;
    if (collecting?.kind === 'multisig') {
        const opening = route.stages.find(
            stage => stage.kind === 'open-multisig' || stage.kind === 'open-step'
        );
        const asMulti = opening ? wrapped(opening.method, 'Multisig', 'as_multi') : null;
        if (!asMulti) throw new Error('A collecting route without its opening');
        openingHash = codec.hashOf(innerOf(asMulti));
    }
    // The shield goes around the whole signed stage, never inside it: only a route that
    // signs at once, through a key on this phone, is sent in it.
    const shielded =
        request.envelope !== undefined &&
        !request.existing &&
        isInAppSource(leaf.source) &&
        route.stages.length === 1 &&
        route.stages[0].kind === 'submit';
    const envelopeRelay =
        shielded &&
        request.envelope?.kind === 'personal' &&
        publicKeyOf(request.envelope.relay) !== route.leaf
            ? publicKeyOf(request.envelope.relay)
            : null;
    const [fees, balances, pending, openedPending] = await Promise.all([
        Promise.all(
            route.stages.map(stage => chain.estimateFeeRao(leaf.address, stage.method, profile))
        ),
        readAccountBalances(reader, [
            ...new Set([
                ...route.accounts,
                ...(envelopeRelay ? [envelopeRelay] : []),
                // A delegate an operation announces through, beside the route.
                ...fundingAccountsIn(route.intent, route.accounts[0], resolveInput.constants),
            ]),
        ]),
        stepHop ? readMultisigOperations(reader, ss58(stepHop.multisig)) : null,
        // Read apart from the step's: with both they are two multisigs' lists.
        collecting?.kind === 'multisig' && openingHash !== null
            ? readMultisigOperations(reader, ss58(collecting.multisig))
            : null,
    ]);
    if (step && stepHop) {
        const definition = resolveInput.multisigs.get(publicKeyOf(stepHop.multisig));
        const reason = existingOperationRefusal({
            step,
            operation: pending?.find(
                operation => operation.callHash.toLowerCase() === step.callHash.toLowerCase()
            ),
            signatory: publicKeyOf(stepHop.signatory),
            threshold: definition?.threshold ?? 0,
        });
        if (reason) return { ok: false, refusal: { kind: 'operation', reason }, routes };
    }
    if (
        collecting?.kind === 'multisig' &&
        openedPending?.some(operation => operation.callHash.toLowerCase() === openingHash)
    ) {
        return {
            ok: false,
            refusal: { kind: 'already-pending', multisig: collecting.multisig },
            routes,
            fold,
        };
    }
    const unknown = fees.findIndex(fee => fee === null);
    if (unknown >= 0)
        return { ok: false, refusal: { kind: 'fee-unknown', stage: unknown }, routes };
    let stageFees: readonly bigint[] = fees as bigint[];

    /** The wrapper around a candidate's one stage, weighed for whoever signs it. */
    const envelopeOf = async (candidate: ResolvedRoute): Promise<RoutedEnvelope | null> => {
        if (!shielded) return null;
        const signer = envelopeRelay ? ss58(envelopeRelay) : leaf.address;
        const feeRao = await chain.estimateShieldWrapperFeeRao(
            signer,
            candidate.stages[0].method,
            'standard',
            { address: leaf.address, profile }
        );
        if (feeRao === null) throw new EnvelopeUnweighable();
        return { kind: envelopeRelay ? 'personal' : 'direct', signer, feeRao };
    };
    const priceOf = (
        candidate: ResolvedRoute,
        fees: readonly bigint[],
        envelope: RoutedEnvelope | null
    ) =>
        routeCosts({
            route: candidate,
            stageFees: fees,
            constants,
            snapshot,
            balances,
            intentSpendRao: request.intentSpendRao,
            ...(envelope
                ? {
                      extraLines: [
                          {
                              account: publicKeyOf(envelope.signer),
                              kind: 'envelope-fee' as const,
                              stage: 0,
                              rao: envelope.feeRao,
                          },
                      ],
                  }
                : {}),
        });
    let envelope: RoutedEnvelope | null;
    try {
        envelope = await envelopeOf(route);
    } catch (error) {
        if (error instanceof EnvelopeUnweighable) {
            return { ok: false, refusal: { kind: 'fee-unknown', stage: 0 }, routes };
        }
        throw error;
    }
    let costs = priceOf(route, stageFees, envelope);
    if (costs.blocks.length > 0) {
        // A consenting real that cannot pay its delegate's fee leaves the leaf one way to
        // pay it itself — the envelope, judged and weighed again. Taken only when it clears
        // every cost; otherwise the route's own refusal stands.
        const payer = route.stages[0].fee.payer;
        const realShort = costs.blocks.some(
            block => block.kind === 'shortfall' && block.account === payer
        );
        const enveloped = realShort ? leafPaysRoute(route, resolveInput) : null;
        if (enveloped && enveloped.block === null) {
            const fee = await chain.estimateFeeRao(
                leaf.address,
                enveloped.stages[0].method,
                profile
            );
            // Unweighable, it is no way out: the route's own refusal stands.
            const envelopedFees = fee === null ? null : [fee, ...stageFees.slice(1)];
            const shield = envelopedFees
                ? await envelopeOf(enveloped).catch(error => {
                      if (error instanceof EnvelopeUnweighable) return undefined;
                      throw error;
                  })
                : undefined;
            const envelopedCosts =
                envelopedFees && shield !== undefined
                    ? priceOf(enveloped, envelopedFees, shield)
                    : null;
            if (envelopedFees && envelopedCosts && envelopedCosts.blocks.length === 0) {
                route = enveloped;
                stageFees = envelopedFees;
                costs = envelopedCosts;
                envelope = shield ?? null;
            }
        }
    }
    if (costs.blocks.length > 0) {
        return { ok: false, refusal: { kind: 'costs', blocks: costs.blocks, costs }, routes, fold };
    }
    return {
        ok: true,
        plan: {
            genesisHash: reader.genesisHash,
            blockHash: reader.blockHash,
            specVersion: reader.specVersion,
            routes,
            fold,
            defaultIndex: resolution.defaultIndex,
            truncated: resolution.truncated,
            route,
            leaf,
            profile,
            stageFees,
            costs,
            stageHex: route.stages.map(stage => codec.encodeHex(stage.method)),
            preimages: preimagesOf(route, codec),
            envelope,
            amountLimitRao: resolveInput.table
                ? strictAmountLimit(
                      resolveInput.table,
                      route.hops.flatMap(hop => (hop.kind === 'proxy' ? [hop.proxyType] : [])),
                      route.intent
                  )
                : null,
        },
    };
}

/** A shield wrapper whose fee could not be weighed: the plan cannot be priced. */
class EnvelopeUnweighable extends Error {}

/**
 * The reviewed plan, read again on a fresh finalized block right before signing (§7.9.1). The
 * same route, the same bytes, the same payers and fees no higher than reviewed — or a refusal.
 */
export async function confirmRoutedPlan(
    chain: RoutedSigningChain,
    request: RoutedRequest,
    reviewed: RoutedPlan
): Promise<RoutedPlanResult> {
    const fresh = await planRoutedSignature(chain, { ...request, chosen: reviewed.route.hops });
    if (!fresh.ok) return fresh;
    const plan = fresh.plan;
    const payers = (candidate: RoutedPlan) => candidate.route.stages.map(stage => stage.fee.payer);
    if (
        plan.genesisHash !== reviewed.genesisHash ||
        plan.leaf.id !== reviewed.leaf.id ||
        // Another runtime reads the same bytes anew: what was shown is not what would be signed.
        plan.specVersion !== reviewed.specVersion ||
        JSON.stringify(plan.stageHex) !== JSON.stringify(reviewed.stageHex) ||
        JSON.stringify(payers(plan)) !== JSON.stringify(payers(reviewed)) ||
        plan.stageFees.some((fee, at) => fee > reviewed.stageFees[at]) ||
        plan.envelope?.kind !== reviewed.envelope?.kind ||
        plan.envelope?.signer !== reviewed.envelope?.signer ||
        (plan.envelope?.feeRao ?? 0n) > (reviewed.envelope?.feeRao ?? 0n) ||
        // A warning the review did not show: the person did not see it.
        plan.costs.warnings.some(
            warning =>
                !reviewed.costs.warnings.some(
                    seen =>
                        sameCostSource(seen.source, warning.source) &&
                        seen.reason === warning.reason &&
                        seen.rao >= warning.rao
                )
        )
    ) {
        return { ok: false, refusal: { kind: 'conditions-changed' }, routes: plan.routes };
    }
    return fresh;
}

/** Every preimage the plan's signatures name, kept and read back; throws, and nothing is signed. */
export async function keepRoutedPreimages(
    scope: NetworkCacheScope,
    plan: RoutedPlan
): Promise<void> {
    for (const preimage of plan.preimages) {
        await keepOwnPreimage(scope, preimage.ref, preimage.callHex);
    }
}

/** The journal's account of a routed stage. */
export function pendingRouteOf(plan: RoutedPlan, stage = 0): PendingRoute {
    return {
        v: 1,
        target: plan.route.accounts[0],
        leaf: plan.route.leaf,
        hops: plan.route.hops.length,
        stage: plan.route.stages[stage].kind,
        layers: plan.route.stages[stage].layers,
    };
}

export interface RoutedPublication {
    /** The journal entry, written before anything is sent; it carries `route`. */
    readonly entry: PendingTransaction;
    readonly signedExtrinsic: string;
    record(entry: PendingTransaction): Promise<void>;
    remove(id: string): Promise<void>;
    submit(signedExtrinsic: string, guard: TransactionPublicationGuard): Promise<unknown>;
    onHandedOff?(entry: PendingTransaction): void;
    /**
     * Asked by the client right before the bytes leave it (`TransactionPublicationGuard`): a
     * throw sends nothing. Absent, anything goes.
     */
    stillCurrent?(): boolean;
}

/**
 * The bytes go out only once the journal holds them; a failed write sends nothing and clears
 * whatever it left. An uncertain hand-off keeps the entry and answers `uncertain`: the bytes
 * may already be in a block, and only the chain may say otherwise. Any other failure before
 * the node took them removes the entry and throws.
 */
export async function publishRoutedStage(
    publication: RoutedPublication
): Promise<'accepted' | 'uncertain'> {
    if (!publication.entry.route) throw new Error('A routed entry carries its route');
    let handedOff = false;
    try {
        await publication.record(publication.entry);
        const assertCurrent = () => {
            if (publication.stillCurrent?.() === false) {
                throw new Error('The network changed before sending. Nothing was sent.');
            }
        };
        await publication.submit(publication.signedExtrinsic, {
            check: async () => assertCurrent(),
            assertCurrent,
            onHandedOff: () => {
                // Its own hook first: a throw there stops the send, and nothing has gone.
                publication.onHandedOff?.(publication.entry);
                handedOff = true;
            },
        });
        return 'accepted';
    } catch (error) {
        if (error instanceof ExtrinsicSubmissionUncertainError) return 'uncertain';
        if (!handedOff || nodeRefused(error)) {
            try {
                await publication.remove(publication.entry.id);
            } catch (cleanupError) {
                console.warn('[routed-signing] could not clear unpublished entry:', cleanupError);
            }
        }
        throw error;
    }
}

/** Why a runtime guard stops the route, in the guards' own words; `labelOf` names an account. */
export function routedGuardSentence(
    guard: Extract<RoutedRefusal, { kind: 'guard' }>['guard'],
    labelOf: (account: PublicKeyHex) => string
): string {
    return guard.kind === 'coldkey-swap'
        ? coldkeySwapGuardCopy(guard.state, labelOf(guard.account))
        : safeModeGuardCopy(countdownWords(blocksLeft(guard.untilBlock, guard.atBlock)));
}

/**
 * Words for a submission the pool turned away before any block, when they are this module's to
 * give: the account the chain picked to pay the fee cannot (§10.1 — no fallback to the signer).
 */
export function routedSubmissionRefusal(error: unknown): ChainRefusalCopy | null {
    return isFeePaymentRefusal(error) ? FEE_PAYER_CANNOT_PAY : null;
}

/**
 * What `signRoutedStage` needs besides the chain: the device, the journal and the node. `scope`
 * is the network the plan was read on; the preimages, the booking and the journal entry are all
 * written to it, and nothing is signed or sent once it is no longer the active one.
 */
export interface RoutedStageDeps {
    readonly chain: RoutedSigningChain;
    readonly scope: NetworkCacheScope;
    /** `assertAccountCanSign` for the leaf: a nonce it already booked stops the signature. */
    accountCanSign(address: string): Promise<void>;
    /** `reserveNonce`: booked once signed, before anything is written or sent. */
    reserveNonce(reservation: NonceReservation, scope: NetworkCacheScope): Promise<void>;
    /** `releaseNonce`: only for a signature that provably never left the device. */
    releaseNonce(address: string, nonce: number, scope: NetworkCacheScope): Promise<void>;
    buildPayload(
        signer: string,
        method: TransactionMethod,
        profile: TransactionSigningProfile,
        eraPeriod?: number
    ): Promise<TransactionPayload>;
    /** `WalletContext.signAsLeaf`: refuses unless the route's target is the account in view. */
    signAsLeaf(
        route: { readonly leaf: string; readonly target: string },
        payload: TransactionPayload,
        options?: LedgerOperationOptions
    ): Promise<string>;
    /**
     * Whom the signature acts for: the account in view, inside the app; the account a
     * site's request names while its session grants it, for a site.
     */
    accountInView(): string | null;
    hashExtrinsic(signedExtrinsic: string): string;
    /**
     * Awaited once the stage is signed and booked, before the journal or the node sees it: a
     * step that must be findable later records the entry's hash and era here. A throw sends
     * nothing and frees the booking.
     */
    beforePublish?(entry: PendingTransaction): Promise<void>;
    /**
     * `readPendingTransactions(scope, { strict: true })`: an unsettled routed entry of the leaf
     * or the target stops the signature, and a journal that cannot be read refuses it (throws).
     */
    pending(scope: NetworkCacheScope): Promise<readonly PendingTransaction[]>;
    /** The chain's head, against which an entry's signed era is still open or not. */
    headBlockNumber(): Promise<number>;
    record(entry: PendingTransaction, scope: NetworkCacheScope): Promise<void>;
    remove(id: string, scope: NetworkCacheScope): Promise<void>;
    /** `submitSignedExtrinsic`, with the guard the client asks right before the bytes leave. */
    submit(signedExtrinsic: string, guard: TransactionPublicationGuard): Promise<unknown>;
    onHandedOff?(entry: PendingTransaction): void;
    now?(): number;
}

/**
 * Routed signatures under way, by leaf and by target: one at a time per key, and per account it
 * acts for — whichever of its routes the second would take.
 */
const signingNow = new Set<string>();

/**
 * Whether a routed signature is under way on this phone: call data it kept may not be in its
 * journal entry yet, so none is let go meanwhile.
 */
export function routedSigningUnderWay(): boolean {
    return signingNow.size > 0;
}

/**
 * Whether a routed signature is under way that holds this target, or this key as a leaf: one
 * the next signature of either would be refused for (`holdRoutedStage`). Read-only.
 */
export function routedSigningHolds(leafKey: PublicKeyHex | null, targetKey: PublicKeyHex): boolean {
    return (
        signingNow.has(`target:${targetKey}`) ||
        signingNow.has(`leaf:${targetKey}`) ||
        (leafKey !== null && signingNow.has(`leaf:${leafKey}`))
    );
}

export interface AccountBusy {
    readonly busy: boolean;
    readonly blocks: number | null;
    /** The account found waiting: one of the targets, or the leaf. */
    readonly address: string | null;
}

/**
 * Whether an account has a transaction whose outcome is not known yet, said before its next
 * signature and checked again by it (Send, Swap): a booking that still holds, an entry it signed
 * itself or a routed one for it that can still land, or a routed signature under way for it —
 * what `holdRoutedStage` refuses a routed stage for, asked of any signature. `targets` are the
 * accounts the signature spends from (a relay among them); `leaf`, the key a route signs with,
 * pairs with the first. `blocks` counts a booking's or routed entry's wait, null for an entry
 * the account signed itself.
 *
 * The journal is read leniently, as `blocksUntilAccountSettles` reads it; a chain read that
 * fails throws, for the caller to say so.
 */
export async function accountBusy(
    input: { readonly targets: readonly string[]; readonly leaf: string | null },
    chain: { accountNonce(address: string): Promise<number>; headBlockNumber(): Promise<number> },
    scope: NetworkCacheScope = captureNetworkCacheScope()
): Promise<AccountBusy> {
    const keyOf = (address: string): PublicKeyHex | null => {
        try {
            return publicKeyOf(address);
        } catch {
            return null;
        }
    };
    const readable = input.targets.filter(address => keyOf(address) !== null);
    const targets = readable.map(address => keyOf(address)!);
    const leafKey = input.leaf ? keyOf(input.leaf) : null;
    const free = { busy: false, blocks: null, address: null } as const;
    const first = targets[0];
    if (first === undefined) return free;
    const under = targets.findIndex((target, at) =>
        routedSigningHolds(at === 0 ? leafKey : null, target)
    );
    if (under >= 0) return { busy: true, blocks: null, address: readable[under] };
    const accounts = [...input.targets, ...(input.leaf ? [input.leaf] : [])];
    const waits = await Promise.all(
        accounts.map(address => blocksUntilAccountSettles(address, chain, scope))
    );
    const wait = Math.max(0, ...waits);
    if (wait > 0) return { busy: true, blocks: wait, address: accounts[waits.indexOf(wait)] };
    const entries = await readPendingTransactions(scope);
    const keys = [...targets, ...(leafKey ? [leafKey] : [])];
    const touches = entries.some(
        entry =>
            keys.some(key => sameKey(entry.address, key)) ||
            (isPendingRoute(entry.route) && keys.some(key => sameKey(entry.route!.target, key)))
    );
    if (!touches) return free;
    const head = await chain.headBlockNumber();
    const own = targets.findIndex(target => ownEntryHolds(entries, head, target));
    if (own >= 0) return { busy: true, blocks: null, address: readable[own] };
    if (leafKey !== null && routedEntryHolds(entries, head, leafKey, first)) {
        return { busy: true, blocks: null, address: readable[0] };
    }
    return free;
}

/**
 * Stops a signature while `accountBusy` holds the account — beside `assertAccountCanSign`,
 * which keeps its own rule. A chain read that fails stops it too: nothing was signed, and
 * sliding again asks again.
 */
export async function assertAccountFree(
    input: Parameters<typeof accountBusy>[0],
    chain: Parameters<typeof accountBusy>[1]
): Promise<void> {
    const found = await accountBusy(input, chain).catch(() => {
        throw new SignatureCheckFailedError(
            'Could not check the account. Try again.',
            "Couldn't check account"
        );
    });
    if (!found.busy) return;
    const whose = found.address !== null && input.targets.indexOf(found.address) > 0;
    throw new AccountSettlingError(found.blocks, whose ? 'relay' : 'account', found.address);
}

export type RoutedStageResult =
    | {
          readonly ok: true;
          readonly status: 'accepted' | 'uncertain';
          readonly entry: PendingTransaction;
          readonly plan: RoutedPlan;
      }
    | {
          readonly ok: false;
          readonly refusal: RoutedRefusal;
          readonly routes?: readonly ResolvedRoute[];
      };

/** A reviewed route read again and held for its signature (`holdRoutedStage`). */
export type RoutedHold =
    | {
          readonly ok: true;
          readonly plan: RoutedPlan;
          /** Lets the leaf and the target sign again; called once the stage is sent or dropped. */
          release(): void;
      }
    | {
          readonly ok: false;
          readonly refusal: RoutedRefusal;
          readonly routes?: readonly ResolvedRoute[];
      };

/**
 * Everything a reviewed route's first stage needs before its leaf signs, in order: on the
 * network it was reviewed on, for the account in view; one signature at a time per leaf
 * and per target, and none while a routed entry of either is unsettled; the plan read again on
 * a fresh block (`confirmRoutedPlan`); its preimages kept; the leaf free of any booking. The
 * hold stays until `release` — through a shield's two signatures as through one.
 */
export async function holdRoutedStage(
    deps: Pick<
        RoutedStageDeps,
        'chain' | 'scope' | 'accountCanSign' | 'accountInView' | 'pending' | 'headBlockNumber'
    >,
    request: RoutedRequest,
    reviewed: RoutedPlan
): Promise<RoutedHold> {
    const scope = deps.scope;
    if (
        !isNetworkCacheScopeActive(scope) ||
        scope.genesisHash.toLowerCase() !== reviewed.genesisHash.toLowerCase()
    ) {
        return { ok: false, refusal: { kind: 'conditions-changed' } };
    }
    // The route acts for the account in view, and for no other: refused before any read.
    const inView = deps.accountInView();
    if (!inView || !sameKey(inView, publicKeyOf(request.target))) {
        return { ok: false, refusal: { kind: 'conditions-changed' } };
    }
    // One signature at a time per key and per account it acts for, and none while one is
    // unsettled: the node's next nonce counts what its pool holds, so a booking alone lets a
    // second copy through once the first is in the pool — and through another leaf, the
    // booking of the first never applies. Either way the stage would run twice.
    const leafKey = publicKeyOf(reviewed.leaf.address);
    const targetKey = publicKeyOf(request.target);
    const held = [`leaf:${leafKey}`, `target:${targetKey}`];
    if (held.some(key => signingNow.has(key))) return { ok: false, refusal: { kind: 'in-flight' } };
    held.forEach(key => signingNow.add(key));
    let released = false;
    const release = () => {
        if (released) return;
        released = true;
        held.forEach(key => signingNow.delete(key));
    };
    try {
        // Only while the entry's own era can still land: past it the chain has its answer, and
        // the nonce it moved (or did not) guards what follows. An entry this build cannot read
        // is not one it signed.
        const [unsettled, head] = await Promise.all([deps.pending(scope), deps.headBlockNumber()]);
        // A transaction the target signed itself counts too: with its own key and a
        // route both offered, the same call could otherwise go out once each way.
        // One it cannot bound is left to the resume pass.
        if (routedEntryHolds(unsettled, head, leafKey, targetKey)) {
            release();
            return { ok: false, refusal: { kind: 'in-flight' } };
        }
        const confirmed = await confirmRoutedPlan(deps.chain, request, reviewed);
        if (!confirmed.ok) {
            release();
            return confirmed;
        }
        await keepRoutedPreimages(scope, confirmed.plan);
        await deps.accountCanSign(confirmed.plan.leaf.address);
        // The target's own bookings hold it as well: an encrypted trade it signed itself keeps
        // a nonce the pool cannot see, and a routed copy beside it could land too.
        await deps.accountCanSign(request.target);
        return { ok: true, plan: confirmed.plan, release };
    } catch (error) {
        release();
        throw error;
    }
}

/**
 * The first stage of a reviewed route, signed by its leaf and sent — in the one order that
 * keeps every promise: held (`holdRoutedStage`: read again on the network it was reviewed on,
 * preimages kept, the leaf free of any booking); the payload built last (a Ledger era is short)
 * and checked to be the very bytes judged, for that chain and runtime; signed; the leaf's
 * nonce booked; the journal written; sent. A failure at any step stops every later one:
 * nothing is signed before the preimages are kept, nothing sent before the booking and the
 * journal hold it — and the booking keeps a second signature from the leaf (a retry after an
 * uncertain hand-off included) until the chain has settled the first. The later stages —
 * executing an announcement, approving — are the pending center's.
 */
export async function signRoutedStage(
    deps: RoutedStageDeps,
    request: RoutedRequest,
    reviewed: RoutedPlan,
    journal: {
        readonly kind: PendingTransaction['kind'];
        readonly summary: PendingTransaction['summary'];
        readonly accountChange?: PendingTransaction['accountChange'];
        readonly pendingItem?: PendingTransaction['pendingItem'];
    },
    /** The sheet's own lifetime and progress, handed to the leaf: a closed sheet cancels it. */
    signing?: LedgerOperationOptions
): Promise<RoutedStageResult> {
    const scope = deps.scope;
    const onReviewedNetwork = () =>
        isNetworkCacheScopeActive(scope) &&
        scope.genesisHash.toLowerCase() === reviewed.genesisHash.toLowerCase();
    const hold = await holdRoutedStage(deps, request, reviewed);
    if (!hold.ok) return hold;
    try {
        const plan = hold.plan;
        const stage = plan.route.stages[0];
        const payload = await deps.buildPayload(plan.leaf.address, stage.method, plan.profile);
        if (
            payload.method.toLowerCase() !== plan.stageHex[0].toLowerCase() ||
            payload.address !== plan.leaf.address ||
            payload.genesisHash.toLowerCase() !== plan.genesisHash.toLowerCase() ||
            payloadSpecVersion(payload) !== plan.specVersion
        ) {
            throw new Error('The transaction to sign is not the one that was checked');
        }
        // Read from the payload before it is signed: a malformed era refuses before a signature.
        const signedValidity = transactionValidityFromPayload(payload);
        const booking = reservationFromPayload(plan.leaf.address, payload);
        const signedExtrinsic = await deps.signAsLeaf(
            { leaf: plan.leaf.id, target: request.target },
            payload,
            signing
        );
        await deps.reserveNonce(booking, scope);
        const release = () =>
            deps.releaseNonce(booking.address, booking.nonce, scope).catch(() => undefined);
        if (!onReviewedNetwork()) {
            // Signed, never sent: the network it was signed for is no longer the one in use.
            await release();
            throw new Error('The network changed while signing. Nothing was sent.');
        }
        const extrinsicHash = deps.hashExtrinsic(signedExtrinsic);
        const entry: PendingTransaction = {
            id: extrinsicHash,
            kind: journal.kind,
            address: plan.leaf.address,
            extrinsicHash,
            bookedNonce: booking.nonce,
            blockNumberAtSubmit: signedValidity.firstValidBlock,
            signedValidity,
            summary: journal.summary,
            ...(journal.accountChange ? { accountChange: journal.accountChange } : {}),
            ...(journal.pendingItem ? { pendingItem: journal.pendingItem } : {}),
            submittedAt: (deps.now ?? Date.now)(),
            route: pendingRouteOf(plan),
        };
        if (deps.beforePublish) {
            try {
                await deps.beforePublish(entry);
            } catch (error) {
                await release();
                throw error;
            }
        }
        const status = await publishRoutedStage({
            entry,
            signedExtrinsic,
            record: written => deps.record(written, scope),
            remove: async id => {
                try {
                    await deps.remove(id, scope);
                } finally {
                    // The entry goes only when nothing left the device: so does the booking,
                    // even when the entry could not be cleared.
                    await release();
                }
            },
            submit: deps.submit,
            // A network switched, or the sheet closed, while the journal was written sends nothing.
            stillCurrent: () =>
                onReviewedNetwork() &&
                signing?.signal?.aborted !== true &&
                signing?.isCurrent?.() !== false,
            ...(deps.onHandedOff ? { onHandedOff: deps.onHandedOff } : {}),
        });
        return { ok: true, status, entry, plan };
    } finally {
        hold.release();
    }
}

/** A site's request that ended while it was being signed: nothing was given to it. */
export const SITE_STOPPED_WAITING = 'The site stopped waiting. Nothing was given to it.';
/** The same, before a route that waits was started for it: nothing was started. */
export const SITE_STOPPED_WAITING_START = 'The site stopped waiting. Nothing was started.';

/**
 * What signing a site's transaction through a route needs: a routed stage's checks, the
 * journal, and the leaf's own signature for a site — a fresh Face ID naming it — in place of
 * the publication. `accountInView` here answers whom the request acts for: the account it
 * names while the session still grants it on its network.
 */

export interface RoutedSiteDeps extends Pick<
    RoutedStageDeps,
    | 'chain'
    | 'scope'
    | 'accountCanSign'
    | 'accountInView'
    | 'pending'
    | 'headBlockNumber'
    | 'reserveNonce'
    | 'releaseNonce'
    | 'buildPayload'
    | 'hashExtrinsic'
    | 'record'
> {
    signForSite(
        payload: TransactionPayload
    ): Promise<{ readonly signature: string; readonly signedExtrinsic: string }>;
    /** Whether the site still waits for this answer: nothing is given to one that left. */
    stillWaiting(): Promise<boolean>;
}

export type RoutedSiteResult =
    | {
          readonly ok: true;
          readonly signature: string;
          readonly signedExtrinsic: string;
          readonly entry: PendingTransaction;
          readonly plan: RoutedPlan;
      }
    | {
          readonly ok: false;
          readonly refusal: RoutedRefusal;
          readonly routes?: readonly ResolvedRoute[];
      };

/**
 * A site's transaction signed through a route that signs at once, for the site to send:
 * held and read again like any routed stage; the payload built for the in-app leaf and
 * checked to be the bytes judged; signed; the leaf's nonce booked; the journal written — and
 * only then handed back. Nothing is sent from here. The booking stays whatever becomes of the
 * answer: once bytes are given, nothing proves them unsent until the chain settles them.
 */
export async function signRoutedForSite(
    deps: RoutedSiteDeps,
    request: RoutedRequest,
    reviewed: RoutedPlan,
    journal: {
        readonly kind: PendingTransaction['kind'];
        readonly summary: PendingTransaction['summary'];
    },
    /** The runtime the site built its call for: its bytes mean that runtime's call only. */
    siteRuntime: {
        readonly specVersion: number;
        readonly transactionVersion: number;
        /** The era the signature is built with (`siteEraPeriod`). */
        readonly eraPeriod?: number;
    }
): Promise<RoutedSiteResult> {
    const scope = deps.scope;
    const hold = await holdRoutedStage(deps, request, reviewed);
    if (!hold.ok) return hold;
    try {
        const plan = hold.plan;
        if (plan.specVersion !== siteRuntime.specVersion) {
            throw new Error('The chain runtime changed. Ask the site for a fresh transaction.');
        }
        const stage = plan.route.stages[0];
        // Only a route that signs at once answers a site — through a key in this app, or
        // on the leaf's Ledger with the app's own mode1 payload and proof.
        if (
            plan.route.stages.length !== 1 ||
            stage.kind !== 'submit' ||
            !(isInAppSource(plan.leaf.source) || plan.leaf.source === 'ledger')
        ) {
            throw new Error('This route cannot sign for a site.');
        }
        // A site that stopped waiting is asked for no Face ID: nothing would reach it.
        if (!(await deps.stillWaiting())) throw new Error(SITE_STOPPED_WAITING);
        const payload = await deps.buildPayload(
            plan.leaf.address,
            stage.method,
            plan.profile,
            siteRuntime.eraPeriod
        );
        if (
            payload.method.toLowerCase() !== plan.stageHex[0].toLowerCase() ||
            payload.address !== plan.leaf.address ||
            payload.genesisHash.toLowerCase() !== plan.genesisHash.toLowerCase() ||
            payloadSpecVersion(payload) !== plan.specVersion
        ) {
            throw new Error('The transaction to sign is not the one that was checked');
        }
        // The call's encoding is the transaction version's: one the site did not build for may
        // read its bytes as another call.
        if (Number(payload.transactionVersion) !== siteRuntime.transactionVersion) {
            throw new Error('The chain runtime changed. Ask the site for a fresh transaction.');
        }
        const signedValidity = transactionValidityFromPayload(payload);
        const booking = reservationFromPayload(plan.leaf.address, payload);
        const signed = await deps.signForSite(payload);
        if (
            !isNetworkCacheScopeActive(scope) ||
            scope.genesisHash.toLowerCase() !== plan.genesisHash.toLowerCase()
        ) {
            throw new Error('The network changed while signing. Nothing was given to the site.');
        }
        // The Face ID took time: the session must still grant the account it acts for.
        const actsFor = deps.accountInView();
        if (!actsFor || !sameKey(actsFor, publicKeyOf(request.target))) {
            throw new Error('The site no longer has this account. Nothing was given to it.');
        }
        // …and the site must still wait: a signature it cannot take is neither booked nor kept.
        if (!(await deps.stillWaiting())) throw new Error(SITE_STOPPED_WAITING);
        await deps.reserveNonce(booking, scope);
        const extrinsicHash = deps.hashExtrinsic(signed.signedExtrinsic);
        const entry: PendingTransaction = {
            id: extrinsicHash,
            kind: journal.kind,
            address: plan.leaf.address,
            extrinsicHash,
            bookedNonce: booking.nonce,
            blockNumberAtSubmit: signedValidity.firstValidBlock,
            signedValidity,
            summary: journal.summary,
            submittedAt: Date.now(),
            route: pendingRouteOf(plan),
        };
        try {
            await deps.record(entry, scope);
        } catch (error) {
            // Not written, not given: the booking goes with it.
            await deps.releaseNonce(booking.address, booking.nonce, scope).catch(() => undefined);
            throw error;
        }
        return { ok: true, ...signed, entry, plan };
    } finally {
        hold.release();
    }
}

/** Where a `create_pure` landed, and the pure it made — the 5-tuple `kill_pure` will need. */
export type CreatedPure =
    | {
          readonly status: 'created';
          readonly pure: PublicKeyHex;
          readonly spawner: PublicKeyHex;
          readonly proxyType: string;
          readonly index: number;
          readonly height: number;
          readonly extIndex: number;
      }
    /**
     * It landed and stopped at a record on its way — an operation it opened or approved, an
     * announcement it made: the pure is made when that runs, and followed from there.
     */
    | {
          readonly status: 'waiting';
          readonly wait: CreationWait;
          readonly ahead: readonly CreationStep[];
          readonly height: number;
      }
    /** It landed and the chain refused it, or it ran without the creation: no pure was made. */
    | { readonly status: 'refused'; readonly message: string }
    /** Not in any finalized block its era allowed: no pure was made, a retry is safe. */
    | { readonly status: 'absent' }
    /** Not yet known: never retried on this. */
    | { readonly status: 'unknown' };

/**
 * After a `create_pure` whose submission came back uncertain (§10.7): the signed era's blocks,
 * walked once up to the finalized head and no further, say whether it landed — so neither the
 * 5-tuple nor "absent, a retry is safe" ever rests on a block that could still be replaced. Its
 * own events then say how far it went along the waits its bytes name (`followCreation`): the
 * spawner's `PureCreated` for the very type and index signed, with the address derived again
 * from the five values; or the operation or announcement it stopped at.
 */
export async function findCreatedPure(
    chain: {
        getFinalizedBlockHash(): Promise<string>;
        getBlockNumberForHash(blockHash: string): Promise<number | null>;
        findExtrinsicInRange(
            extrinsicHash: string,
            fromBlockNumber: number,
            toBlockNumber: number,
            route?: readonly RouteLayer[]
        ): Promise<ExtrinsicOutcome>;
        getExtrinsicEvents(receipt: {
            blockHash: string;
            extrinsicIndex: number;
        }): Promise<readonly { section: string; method: string; data: readonly string[] }[]>;
    },
    input: {
        readonly extrinsicHash: string;
        readonly signedValidity: {
            readonly firstValidBlock: number;
            readonly lastValidBlock: number;
        };
        /** The route's layers when it was signed through one (`PendingRoute.layers`). */
        readonly route?: readonly RouteLayer[];
        /** What `create_pure` was asked for: the account it dispatched as, the type, the index. */
        readonly expected: {
            readonly spawner: string;
            readonly proxyType: string;
            readonly index: number;
        };
        /** The waits its bytes put before it, outermost first (`creationsIn`). */
        readonly steps: readonly CreationStep[];
        /** The index of a proxy type by name, from this runtime's filter table. */
        readonly proxyTypeIndexOf: (name: string) => number | null;
    }
): Promise<CreatedPure> {
    const finalized = await chain.getBlockNumberForHash(await chain.getFinalizedBlockHash());
    if (finalized === null) return { status: 'unknown' };
    const { firstValidBlock, lastValidBlock } = input.signedValidity;
    const last = Math.min(lastValidBlock, finalized);
    if (last < firstValidBlock) return { status: 'unknown' };
    const outcome = await chain.findExtrinsicInRange(
        input.extrinsicHash,
        firstValidBlock,
        last,
        ...(input.route ? [input.route] : [])
    );
    // Absent from the finalized blocks while its era still runs: it may yet land.
    if (outcome.status === 'absent') {
        return last === lastValidBlock ? { status: 'absent' } : { status: 'unknown' };
    }
    if (outcome.status === 'unknown') return { status: 'unknown' };
    if (!outcome.dispatchSuccess) return { status: 'refused', message: outcome.message };
    const events = await chain.getExtrinsicEvents({
        blockHash: outcome.blockHash,
        extrinsicIndex: outcome.extrinsicIndex,
    });
    const expected = {
        spawner: publicKeyOf(input.expected.spawner),
        proxyType: input.expected.proxyType,
        index: input.expected.index,
    };
    const followed = followCreation(
        events,
        input.steps,
        expected,
        { height: outcome.blockNumber, extrinsicIndex: outcome.extrinsicIndex },
        input.proxyTypeIndexOf
    );
    // Never "none made" from an event it could not read: that would invite another.
    if (followed === 'unreadable') throw new Error('The pure it created could not be read');
    switch (followed.status) {
        case 'created':
            return {
                status: 'created',
                pure: followed.pure,
                spawner: expected.spawner,
                proxyType: expected.proxyType,
                index: expected.index,
                height: followed.height,
                extIndex: followed.extIndex,
            };
        case 'waiting':
            return {
                status: 'waiting',
                wait: followed.wait,
                ahead: followed.ahead,
                height: outcome.blockNumber,
            };
        case 'absent':
            // It ran and the spawner made no pure (an item of a batch the chain cut short): a fact.
            return { status: 'refused', message: 'It ran without creating the pure.' };
    }
}
