import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import { Binary, decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import { hexToU8a } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import { LEDGER_APP_NAME, type StoredWallet, type TransactionMethod } from '@/src/types/wallet';
import {
    ExtrinsicSubmissionUncertainError,
    type TransactionPublicationGuard,
} from '@/src/types/ledger';
import { refusalSentence } from '../account-operation';
import {
    publicKeyOf,
    type DelegateAnnouncements,
    type PinnedStateReader,
    type PublicKeyHex,
} from '../proxy-relations';
import type { ResolvedRoute } from '../route-resolver';
import {
    parsePendingTransactions,
    verdictLayersOfEntry,
    type PendingTransaction,
} from '../pending-transactions';
import {
    confirmRoutedPlan,
    findCreatedPure,
    holdRoutedStage,
    keepRoutedPreimages,
    pendingRouteOf,
    planRoutedSignature,
    existingOperationRefusal,
    proveRoutes,
    publishRoutedStage,
    routedGuardSentence,
    routedSubmissionRefusal,
    signRoutedForSite,
    signRoutedStage,
    type RoutedRequest,
    type RoutedSigningChain,
} from '../routed-signing';
import { coldkeySwapKeys } from '../chain-guards';
import { readProxyConstants } from '../proxy-constants';
import { buildLedgerDerivationPath } from '../ledger-account';
import { createSubtensorStorageCodec } from '../subtensor-storage-codec';
import { CANNOT_PAY, poolRefusal } from './fixtures/pool-refusal';
import { FEE_PAYER_CANNOT_PAY } from '../transaction-copy';
import { callHashOf, deriveMultisigAddress } from '../wallet-recovery';
import { encode, filterTable, hashOf, key, read } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';
import { devAccountAddress } from '../dev-accounts';

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined) },
}));

jest.mock('../wallet-recovery-store', () => ({
    keepOwnPreimage: jest.fn(async () => undefined),
}));
// The network the plan was reviewed on is the active one unless a test says otherwise.
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    isNetworkCacheScopeActive: jest.fn(() => true),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { isNetworkCacheScopeActive } = require('@/src/lib/network-cache-scope') as {
    isNetworkCacheScopeActive: jest.Mock;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { keepOwnPreimage } = require('../wallet-recovery-store') as {
    keepOwnPreimage: jest.Mock;
};

const metadata = subtensorMetadata479();
const storage = createSubtensorStorageCodec(metadata);
const builder = getDynamicBuilder(getLookupFn(unifyMetadata(decAnyMetadata(metadata))));
const ss58 = (publicKey: PublicKeyHex) => encodeAddress(hexToU8a(publicKey), 42);
import { checkMultisigExecutionFunding } from '../routed-signing';
const GENESIS = `0x${'2f'.repeat(32)}`;
const BLOCK = `0x${'ab'.repeat(32)}`;

const TARGET = key('routed target');
const PHONE = key('routed phone');
const COSIGNER = key('routed cosigner');
const STRANGER = key('routed stranger');
const MIDDLE = key('routed middle');

const addStake: TransactionMethod = {
    moduleName: 'SubtensorModule',
    callName: 'add_stake',
    args: { hotkey: STRANGER, netuid: '1', amount_staked: '1000' },
};

const row = (
    publicKey: PublicKeyHex,
    source: StoredWallet['source'],
    extra = {}
): StoredWallet => ({
    id: `id-${publicKey.slice(2, 10)}`,
    source,
    address: ss58(publicKey),
    label: publicKey.slice(0, 6),
    createdAt: '2026-10-15T00:00:00.000Z',
    ...extra,
});

/** A chain of storage values, the pinned reader over them, and the client's other answers. */
function chainOf(input: {
    proxies?: Record<PublicKeyHex, { delegate: PublicKeyHex; type: string; delay?: number }[]>;
    balances?: Record<PublicKeyHex, bigint>;
    announcements?: Record<PublicKeyHex, DelegateAnnouncements>;
    announcementConstants?: { base: bigint; factor: bigint };
    pendingCall?:
        | { multisig: PublicKeyHex; callHash: string; approvals?: PublicKeyHex[] }
        | { multisig: PublicKeyHex; callHash: string; approvals?: PublicKeyHex[] }[];
    /** `real:delegate` pairs whose real consented to pay. */
    consents?: [PublicKeyHex, PublicKeyHex][];
    owners?: Record<PublicKeyHex, PublicKeyHex>;
    fee?: (method: TransactionMethod) => bigint | null;
    wrapperFee?: (signer: string, method: TransactionMethod) => bigint | null;
}): RoutedSigningChain {
    const values = new Map<string, string>();
    for (const [real, delegate] of input.consents ?? []) {
        values.set(
            storage.key('Proxy', 'RealPaysFeeConsentV1', ss58(real), ss58(delegate)),
            '0x' // Only its presence is read: the real consented.
        );
    }
    for (const [hotkey, owner] of Object.entries(input.owners ?? {})) {
        values.set(
            storage.key('SubtensorModule', 'Owner', ss58(hotkey)),
            builder
                .buildStorage('SubtensorModule', 'Owner')
                .value.enc(ss58(owner)) as unknown as string
        );
    }
    for (const [real, relations] of Object.entries(input.proxies ?? {})) {
        values.set(
            storage.key('Proxy', 'Proxies', ss58(real)),
            builder.buildStorage('Proxy', 'Proxies').value.enc([
                relations.map(relation => ({
                    delegate: ss58(relation.delegate),
                    proxy_type: { type: relation.type, value: undefined },
                    delay: relation.delay ?? 0,
                })),
                60_000_000n + 33_000_000n * BigInt(relations.length),
            ]) as unknown as string
        );
    }
    for (const [account, free] of Object.entries(input.balances ?? {})) {
        values.set(
            storage.key('System', 'Account', ss58(account)),
            builder.buildStorage('System', 'Account').value.enc({
                nonce: 0,
                consumers: 0,
                providers: 1,
                sufficients: 0,
                data: { free, reserved: 0n, frozen: 0n, flags: 0n },
            }) as unknown as string
        );
    }
    for (const [delegate, pending] of Object.entries(input.announcements ?? {})) {
        values.set(
            storage.key('Proxy', 'Announcements', ss58(delegate)),
            builder.buildStorage('Proxy', 'Announcements').value.enc([
                pending.announcements.map(entry => ({
                    real: ss58(entry.real),
                    call_hash: Binary.fromHex(entry.callHash),
                    height: entry.height,
                })),
                pending.depositRao,
            ]) as unknown as string
        );
    }
    for (const pending of [input.pendingCall ?? []].flat()) {
        values.set(
            storage.key(
                'Multisig',
                'Multisigs',
                ss58(pending.multisig),
                Binary.fromHex(pending.callHash)
            ),
            builder.buildStorage('Multisig', 'Multisigs').value.enc({
                when: { height: 1, index: 1 },
                deposit: 196_000_000n,
                depositor: ss58(COSIGNER),
                approvals: (pending.approvals ?? [COSIGNER]).map(ss58),
            }) as unknown as string
        );
    }
    const reader: PinnedStateReader = {
        genesisHash: GENESIS,
        blockHash: BLOCK,
        specVersion: 479,
        blockNumber: 9_000_000,
        storage: input.announcementConstants
            ? {
                  ...storage,
                  constant: (pallet, name) =>
                      pallet === 'Proxy' && name === 'AnnouncementDepositBase'
                          ? input.announcementConstants!.base
                          : pallet === 'Proxy' && name === 'AnnouncementDepositFactor'
                            ? input.announcementConstants!.factor
                            : storage.constant(pallet, name),
              }
            : storage,
        getStorageBatch: async keys =>
            new Map(keys.map(entry => [entry, values.get(entry) ?? null])),
        getKeysPaged: async (prefix, count, start) =>
            [...values.keys()]
                .filter(entry => entry.startsWith(prefix) && entry > start)
                .sort()
                .slice(0, count),
    };
    return {
        getFinalizedBlockHash: async () => BLOCK,
        pinnedStateReader: async () => reader,
        getProxyFilterTable: async () => ({ ...filterTable('479'), genesisHash: GENESIS }),
        getRouteCodec: async () => ({ encodeHex: encode, read, hashOf }),
        estimateFeeRao: async (_signer, method) => (input.fee ? input.fee(method) : 1_000_000n),
        estimateShieldWrapperFeeRao: async (signer, method) =>
            input.wrapperFee ? input.wrapperFee(signer, method) : 400_000n,
    };
}

describe('removal deposits through the production callers', () => {
    const transfer: TransactionMethod = {
        moduleName: 'Balances',
        callName: 'transfer_keep_alive',
        args: { dest: STRANGER, value: '1000' },
    };
    const other: TransactionMethod = {
        moduleName: 'System',
        callName: 'remark',
        args: { remark: '0x01' },
    };
    const list = (hash: string = hashOf(transfer), height = 1): DelegateAnnouncements => ({
        announcements: [
            { real: TARGET, callHash: hash, height },
            { real: TARGET, callHash: hashOf(other), height: 1 },
        ],
        depositRao: 100n,
    });
    it('direct rejection reads its delegate on the plan snapshot: exact reserve and one rao short', async () => {
        const intent: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'reject_announcement',
            args: { delegate: MIDDLE, call_hash: hashOf(transfer) },
        };
        for (const delegateFree of [510n, 509n]) {
            const chain = chainOf({
                balances: { [TARGET]: rich, [MIDDLE]: delegateFree },
                announcements: { [MIDDLE]: list() },
                announcementConstants: { base: 100n, factor: 10n },
            });
            const result = await planRoutedSignature(
                chain,
                request({ intent, target: ss58(TARGET), wallets: [row(TARGET, 'created')] })
            );
            expect(result.ok).toBe(false);
            if (result.ok || result.refusal.kind !== 'direct' || !result.refusal.costs)
                throw new Error('Expected a priced direct route');
            expect(result.refusal.costs.lines).toContainEqual(
                expect.objectContaining({
                    kind: 'announcement-deposit',
                    account: MIDDLE,
                    stage: 0,
                    rao: 10n,
                })
            );
            expect(result.refusal.costs.blocks).toEqual(
                delegateFree === 510n ? [] : [{ kind: 'shortfall', account: MIDDLE, rao: 1n }]
            );
        }
    });
    it.each(['root', 'batch'] as const)(
        'multisig Execute prices the %s announced identity and checks delegate reserve plus real debit',
        async nesting => {
            const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
            const announced: TransactionMethod = {
                moduleName: 'Proxy',
                callName: 'proxy_announced',
                args: { delegate: MIDDLE, real: TARGET, force_proxy_type: 'Any', call: transfer },
            };
            const intent: TransactionMethod =
                nesting === 'root'
                    ? announced
                    : {
                          moduleName: 'Utility',
                          callName: 'batch_all',
                          args: { calls: [other, announced] },
                      };
            const wallets = [
                row(multisig, 'viewonly', {
                    signer: {
                        v: 1,
                        kind: 'multisig',
                        signatories: [ss58(PHONE), ss58(COSIGNER)],
                        threshold: 2,
                    },
                }),
                row(PHONE, 'created'),
            ];
            const req = request({
                target: ss58(multisig),
                wallets,
                intent,
                existing: {
                    kind: 'multisig-execute',
                    multisig,
                    callHash: hashOf(intent),
                    timepoint: { height: 1, index: 1 },
                    maxWeight: { ref_time: '1000', proof_size: '10' },
                },
            });
            const makeChain = (delegate = 510n, real = 1500n, pending = list()) =>
                chainOf({
                    balances: { [PHONE]: rich, [MIDDLE]: delegate, [TARGET]: real },
                    proxies: { [TARGET]: [{ delegate: MIDDLE, type: 'Any', delay: 5 }] },
                    announcements: { [MIDDLE]: pending },
                    announcementConstants: { base: 100n, factor: 10n },
                    pendingCall: {
                        multisig,
                        callHash: hashOf(intent),
                        approvals: [COSIGNER, PHONE],
                    },
                });
            const planned = await planRoutedSignature(makeChain(), req);
            expect(planned.ok).toBe(true);
            if (!planned.ok)
                throw new Error('Expected the verified mature announcement to resolve');
            expect(planned.plan.route.stages[0].kind).toBe('submit');
            expect(planned.plan.costs.lines).toContainEqual(
                expect.objectContaining({
                    kind: 'announcement-deposit',
                    account: MIDDLE,
                    stage: 0,
                    rao: 10n,
                })
            );
            expect(planned.plan.costs.blocks).toEqual([]);
            const check = (chain: RoutedSigningChain) =>
                checkMultisigExecutionFunding(
                    { ...chain, getHeadBlockHash: async () => BLOCK },
                    { plan: planned.plan, request: req }
                );
            expect(await check(makeChain())).toEqual({ kind: 'sufficient' });
            expect(await check(makeChain(509n))).toEqual({
                kind: 'shortfall',
                account: MIDDLE,
                rao: 1n,
            });
            expect(await check(makeChain(510n, 1499n))).toEqual({
                kind: 'shortfall',
                account: TARGET,
                rao: 1n,
            });
            // Matching the real/delegate is insufficient: the exact inner-call hash and maturity
            // must match the announcement on the same snapshot. Neither can be inferred from the outer hash.
            expect(
                (
                    await planRoutedSignature(
                        makeChain(510n, 1500n, list('0x' + 'ff'.repeat(32))),
                        req
                    )
                ).ok
            ).toBe(false);
            expect(
                (
                    await planRoutedSignature(
                        makeChain(510n, 1500n, list(hashOf(transfer), 8_999_996)),
                        req
                    )
                ).ok
            ).toBe(false);
            expect(await check(makeChain(510n, 1500n, list('0x' + 'ff'.repeat(32))))).toMatchObject(
                { kind: 'unsupported' }
            );
        }
    );
});

describe('existing multisig funding reads the exact operation on head and finalized', () => {
    const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
    const wallets = [
        row(multisig, 'viewonly', {
            signer: {
                v: 1,
                kind: 'multisig',
                signatories: [ss58(PHONE), ss58(COSIGNER)],
                threshold: 2,
            },
        }),
        row(PHONE, 'created'),
    ];
    const head = '0x' + 'a1'.repeat(32);
    const finalized = '0x' + 'b2'.repeat(32);
    const transfer: TransactionMethod = {
        moduleName: 'Balances',
        callName: 'transfer_keep_alive',
        args: { dest: STRANGER, value: '1000' },
    };
    const prepare = async (
        intent = transfer,
        proxies: Parameters<typeof chainOf>[0]['proxies'] = {}
    ) => {
        const existing = {
            kind: 'multisig-execute' as const,
            multisig,
            callHash: hashOf(intent),
            timepoint: { height: 1, index: 1 },
            maxWeight: { ref_time: '1000', proof_size: '10' },
        };
        const req = request({ target: ss58(multisig), wallets, intent, existing });
        const base = chainOf({
            proxies,
            balances: { [PHONE]: rich, [multisig]: 0n, [TARGET]: 0n },
            pendingCall: { multisig, callHash: existing.callHash },
        });
        const result = await planRoutedSignature(base, req);
        if (!result.ok) throw new Error(JSON.stringify(result.refusal));
        const reads: string[] = [];
        let freeAtHead = 1500n;
        let freeAtFinalized = 1500n;
        let phoneFree = rich;
        let pureHead = 1500n;
        let pureFinalized = 1500n;
        let refundHead = 0n;
        let refundFinalized = 0n;
        let missingBalance = false;
        let missing = false;
        let approvals = [COSIGNER];
        let height = 1;
        let unread = false;
        let wrongGenesis = false;
        const chain = {
            ...base,
            getHeadBlockHash: async () => head,
            getFinalizedBlockHash: async () => finalized,
            pinnedStateReader: async (hash: string) => {
                reads.push(hash);
                if (unread && hash === finalized) throw new Error('offline');
                const current = chainOf({
                    proxies,
                    balances: {
                        [PHONE]: phoneFree,
                        [multisig]: hash === head ? freeAtHead : freeAtFinalized,
                        [TARGET]: hash === head ? pureHead : pureFinalized,
                    },
                    pendingCall: missing
                        ? []
                        : { multisig, callHash: existing.callHash, approvals },
                });
                const pinned = await current.pinnedStateReader(hash);
                return {
                    ...pinned,
                    blockHash: hash,
                    genesisHash: wrongGenesis ? '0x' + 'ff'.repeat(32) : GENESIS,
                    getStorageBatch: async (keys: readonly string[]) => {
                        const values = await pinned.getStorageBatch(keys);
                        const operationKey = storage.key(
                            'Multisig',
                            'Multisigs',
                            ss58(multisig),
                            Binary.fromHex(existing.callHash)
                        );
                        const refund = hash === head ? refundHead : refundFinalized;
                        if (values.get(operationKey) && (height !== 1 || refund > 0n))
                            values.set(
                                operationKey,
                                builder.buildStorage('Multisig', 'Multisigs').value.enc({
                                    when: { height, index: 1 },
                                    deposit: refund > 0n ? refund : 196_000_000n,
                                    depositor: ss58(refund > 0n ? multisig : COSIGNER),
                                    approvals: approvals.map(ss58),
                                }) as unknown as string
                            );
                        const balanceKey = storage.key('System', 'Account', ss58(multisig));
                        if (values.has(balanceKey) && refund > 0n)
                            values.set(
                                balanceKey,
                                builder.buildStorage('System', 'Account').value.enc({
                                    nonce: 0,
                                    consumers: 0,
                                    providers: 1,
                                    sufficients: 0,
                                    data: {
                                        free: hash === head ? freeAtHead : freeAtFinalized,
                                        reserved: 1000n,
                                        frozen: 0n,
                                        flags: 0n,
                                    },
                                }) as unknown as string
                            );
                        if (missingBalance && values.has(balanceKey)) values.delete(balanceKey);
                        return values;
                    },
                };
            },
        };
        return {
            check: () => checkMultisigExecutionFunding(chain, { plan: result.plan, request: req }),
            chain,
            plan: result.plan,
            req,
            reads,
            change: (values: {
                head?: bigint;
                finalized?: bigint;
                feePayer?: bigint;
                pureHead?: bigint;
                pureFinalized?: bigint;
                refundHead?: bigint;
                refundFinalized?: bigint;
                missingBalance?: boolean;
                missing?: boolean;
                approvals?: PublicKeyHex[];
                height?: number;
                unread?: boolean;
                wrongGenesis?: boolean;
            }) => {
                freeAtHead = values.head ?? freeAtHead;
                freeAtFinalized = values.finalized ?? freeAtFinalized;
                phoneFree = values.feePayer ?? phoneFree;
                pureHead = values.pureHead ?? pureHead;
                pureFinalized = values.pureFinalized ?? pureFinalized;
                refundHead = values.refundHead ?? refundHead;
                refundFinalized = values.refundFinalized ?? refundFinalized;
                missingBalance = values.missingBalance ?? missingBalance;
                missing = values.missing ?? missing;
                approvals = values.approvals ?? approvals;
                height = values.height ?? height;
                unread = values.unread ?? unread;
                wrongGenesis = values.wrongGenesis ?? wrongGenesis;
            },
        };
    };
    it('empty multisig is short despite a rich signer, and a top-up must also be finalized', async () => {
        const f = await prepare();
        f.change({ head: 0n, finalized: 0n, approvals: [COSIGNER, PHONE] });
        // The same fully approved operation stays blocked until funded; no re-collection.
        expect(await f.check()).toMatchObject({ kind: 'shortfall', account: multisig, rao: 1000n });
        f.change({ head: 1500n, finalized: 1499n });
        expect(await f.check()).toMatchObject({ kind: 'shortfall', account: multisig, rao: 1n });
        f.change({ finalized: 1500n });
        expect(await f.check()).toEqual({ kind: 'sufficient' });
        expect(new Set(f.reads)).toEqual(new Set([head, finalized]));
        f.change({ head: 0n });
        expect(await f.check()).toMatchObject({ kind: 'shortfall', account: multisig });
    });
    it('names the pure origin of a transfer, and does not substitute the signer', async () => {
        const proxy: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy',
            args: { real: TARGET, force_proxy_type: 'Any', call: transfer },
        };
        const f = await prepare(proxy, { [TARGET]: [{ delegate: multisig, type: 'Any' }] });
        f.change({ head: rich, finalized: rich, pureHead: 1499n, pureFinalized: 1499n });
        expect(await f.check()).toMatchObject({ kind: 'shortfall', account: TARGET, rao: 1n });
        f.change({ head: 0n, finalized: 0n, pureHead: 1500n, pureFinalized: 1500n });
        expect(await f.check()).toEqual({ kind: 'sufficient' });
    });
    it('refuses missing/moved/under-approved operations, changed genesis and either unread snapshot', async () => {
        for (const change of [
            { missing: true },
            { height: 2 },
            { approvals: [] },
            { unread: true },
            { wrongGenesis: true },
        ]) {
            const f = await prepare();
            f.change(change);
            expect(await f.check()).toEqual({ kind: 'unknown' });
        }
        const f = await prepare();
        expect(
            await checkMultisigExecutionFunding(f.chain, {
                plan: f.plan,
                request: { ...f.req, intent: addStake },
            })
        ).toEqual({ kind: 'unknown' });
    });
    it('does not let a depositor refund finance the current admission fee', async () => {
        const f = await prepare();
        f.change({ feePayer: 1_000_499n });
        expect(await f.check()).toMatchObject({ kind: 'shortfall', account: PHONE, rao: 1n });
    });

    it('uses each block’s own matching deposit and actual reserved balance, and refuses an omitted balance', async () => {
        const f = await prepare();
        f.change({ head: 500n, finalized: 500n, refundHead: 2000n, refundFinalized: 999n });
        expect(await f.check()).toEqual({ kind: 'shortfall', account: multisig, rao: 1n });
        f.change({ refundFinalized: 1000n });
        expect(await f.check()).toEqual({ kind: 'sufficient' });
        f.change({ missingBalance: true });
        expect(await f.check()).toEqual({ kind: 'unknown' });
    });
    it('nonexecuting Approve and open-step perform no funding reads', async () => {
        const f = await prepare();
        const noRead = {
            ...f.chain,
            getHeadBlockHash: jest.fn(() => {
                throw new Error('must not read');
            }),
        };
        expect(
            await checkMultisigExecutionFunding(noRead, {
                plan: f.plan,
                request: {
                    ...f.req,
                    existing: {
                        ...f.req.existing!,
                        kind: 'multisig-approve',
                        callKnown: true,
                    } as NonNullable<RoutedRequest['existing']>,
                },
            })
        ).toEqual({ kind: 'sufficient' });
        expect(
            await checkMultisigExecutionFunding(noRead, {
                plan: {
                    ...f.plan,
                    route: {
                        ...f.plan.route,
                        stages: [{ ...f.plan.route.stages[0], kind: 'open-step' }],
                    },
                },
                request: f.req,
            })
        ).toEqual({ kind: 'sufficient' });
        expect(noRead.getHeadBlockHash).not.toHaveBeenCalled();
    });
});

const rich = 10_000_000_000n;
const request = (extra: Partial<RoutedRequest> = {}): RoutedRequest => ({
    target: ss58(TARGET),
    intent: addStake,
    wallets: [row(TARGET, 'viewonly'), row(PHONE, 'created')],
    preference: null,
    intentSpendRao: 0n,
    ...extra,
});

describe('planRoutedSignature: one block, the routes, the chosen one priced', () => {
    it('plans a proxy route: the leaf, the exact bytes, its fee and costs', async () => {
        const chain = chainOf({
            proxies: { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] },
            balances: { [PHONE]: rich },
        });
        const result = await planRoutedSignature(chain, request());
        if (!result.ok) throw new Error(JSON.stringify(result.refusal));
        const { plan } = result;
        expect(plan.leaf.address).toBe(ss58(PHONE));
        expect(plan.profile).toBe('standard');
        expect(plan.blockHash).toBe(BLOCK);
        expect(plan.stageHex).toEqual([
            encode({
                moduleName: 'Proxy',
                callName: 'proxy',
                args: { real: TARGET, force_proxy_type: 'Staking', call: addStake },
            }),
        ]);
        expect(plan.stageFees).toEqual([1_000_000n]);
        expect(plan.preimages).toEqual([]);
        expect(pendingRouteOf(plan)).toEqual({
            v: 1,
            target: TARGET,
            leaf: PHONE,
            hops: 1,
            stage: 'submit',
            layers: ['proxy'],
        });
    });

    it('the account’s own key is not a route: it signs directly', async () => {
        const result = await planRoutedSignature(
            chainOf({ balances: { [PHONE]: rich } }),
            request({ target: ss58(PHONE) })
        );
        expect(result).toMatchObject({ ok: false, refusal: { kind: 'direct' } });
    });

    it('the account’s own route is priced from the same table, or says what blocks it', async () => {
        const priced = await planRoutedSignature(
            chainOf({ balances: { [PHONE]: rich } }),
            request({ target: ss58(PHONE) })
        );
        if (priced.ok || priced.refusal.kind !== 'direct') throw new Error('not direct');
        expect(priced.refusal.fee).toBe(1_000_000n);
        expect(priced.refusal.costs?.lines).toMatchObject([
            { account: PHONE, kind: 'fee', stage: 0, rao: 1_000_000n },
        ]);
        expect(priced.refusal.costs?.blocks).toEqual([]);
        const poor = await planRoutedSignature(
            chainOf({ balances: { [PHONE]: 10n } }),
            request({ target: ss58(PHONE) })
        );
        expect(poor).toMatchObject({
            ok: false,
            refusal: { kind: 'direct', costs: { blocks: [{ kind: 'shortfall', account: PHONE }] } },
        });
        const chain = chainOf({ balances: { [PHONE]: rich } });
        const reader = await chain.pinnedStateReader(BLOCK);
        const original = reader.getStorageBatch;
        const announcementKey = coldkeySwapKeys.announcement(hexToU8a(PHONE));
        (reader as { getStorageBatch: PinnedStateReader['getStorageBatch'] }).getStorageBatch =
            async keys => {
                const values = await original(keys);
                if (values.has(announcementKey)) values.set(announcementKey, '0x01');
                return values;
            };
        expect(await planRoutedSignature(chain, request({ target: ss58(PHONE) }))).toMatchObject({
            ok: false,
            refusal: { kind: 'direct', block: { kind: 'refused' } },
        });
    });

    it('proves a route to the account exists, whatever a call would be allowed through it', async () => {
        const chain = chainOf({ proxies: { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] } });
        const proof = await proveRoutes(chain, {
            target: ss58(TARGET),
            wallets: request().wallets,
        });
        expect(proof).toMatchObject({ proven: true, truncated: false });
        if (!proof.proven) throw new Error('not proven');
        // A remark is not a Staking call: the route is listed, blocked, and still proves reach.
        expect(proof.routes.map(route => [route.leaf, route.block?.kind])).toEqual([
            [PHONE, 'refused'],
        ]);
        expect(
            await proveRoutes(chainOf({}), { target: ss58(TARGET), wallets: request().wallets })
        ).toEqual({ proven: false, refusal: 'no-route' });
        expect(
            await proveRoutes(chain, { target: ss58(PHONE), wallets: request().wallets })
        ).toEqual({ proven: false, refusal: 'own-key' });
    });

    it('a relation of a deprecated type proves no reach: it allows nothing at all', async () => {
        const chain = chainOf({ proxies: { [TARGET]: [{ delegate: PHONE, type: 'Senate' }] } });
        // Said as what it is — a retired type — never as an account already the phone's own.
        expect(
            await proveRoutes(chain, { target: ss58(TARGET), wallets: request().wallets })
        ).toEqual({ proven: false, refusal: 'deprecated-only' });
        // Beside a live one, only the live one is listed.
        const both = chainOf({
            proxies: {
                [TARGET]: [
                    { delegate: PHONE, type: 'Senate' },
                    { delegate: PHONE, type: 'Staking' },
                ],
            },
        });
        const proof = await proveRoutes(both, {
            target: ss58(TARGET),
            wallets: request().wallets,
        });
        if (!proof.proven) throw new Error('not proven');
        expect(
            proof.routes.map(route => route.hops.map(hop => hop.kind === 'proxy' && hop.proxyType))
        ).toEqual([['Staking']]);
    });

    it('a multisig opening keeps the call behind its hash, and refuses a call already pending', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
        const wallets = [
            row(multisig, 'viewonly', {
                signer: {
                    v: 1,
                    kind: 'multisig',
                    signatories: [ss58(PHONE), ss58(COSIGNER)],
                    threshold: 2,
                },
            }),
            row(PHONE, 'created'),
        ];
        const opened = await planRoutedSignature(
            chainOf({ balances: { [PHONE]: rich } }),
            request({ target: ss58(multisig), wallets })
        );
        if (!opened.ok) throw new Error(JSON.stringify(opened.refusal));
        expect(opened.plan.preimages).toEqual([
            {
                ref: { kind: 'multisig', multisig: ss58(multisig), callHash: hashOf(addStake) },
                callHex: encode(addStake),
            },
        ]);
        expect(callHashOf(opened.plan.preimages[0].callHex)).toBe(hashOf(addStake));

        const pending = await planRoutedSignature(
            chainOf({
                balances: { [PHONE]: rich },
                pendingCall: { multisig, callHash: hashOf(addStake) },
            }),
            request({ target: ss58(multisig), wallets })
        );
        expect(pending).toMatchObject({
            ok: false,
            refusal: { kind: 'already-pending', multisig },
        });
    });

    it('a signatory multisig casts a step through its own operation: the inner preimage kept, its pending read', async () => {
        const inner = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
        const outer = publicKeyOf(deriveMultisigAddress([inner, STRANGER], 2));
        const wallets = [
            row(outer, 'viewonly', {
                signer: {
                    v: 1,
                    kind: 'multisig',
                    signatories: [ss58(inner), ss58(STRANGER)],
                    threshold: 2,
                },
            }),
            row(inner, 'viewonly', {
                signer: {
                    v: 1,
                    kind: 'multisig',
                    signatories: [ss58(PHONE), ss58(COSIGNER)],
                    threshold: 2,
                },
            }),
            row(PHONE, 'created'),
        ];
        const existing = {
            kind: 'multisig-approve' as const,
            multisig: outer,
            callHash: hashOf(addStake),
            timepoint: { height: 1, index: 1 },
            callKnown: true,
        };
        const planned = await planRoutedSignature(
            chainOf({
                balances: { [PHONE]: rich },
                pendingCall: { multisig: outer, callHash: hashOf(addStake) },
            }),
            request({ target: ss58(outer), wallets, existing })
        );
        if (!planned.ok) throw new Error(JSON.stringify(planned.refusal));
        expect(planned.plan.route.stages.map(stage => stage.kind)).toEqual(['open-step']);
        // The preimage kept is the inner operation's own call, for its signatories to read.
        expect(planned.plan.preimages).toHaveLength(1);
        expect(planned.plan.preimages[0].ref).toMatchObject({
            kind: 'multisig',
            multisig: ss58(inner),
        });
        const innerHash = callHashOf(planned.plan.preimages[0].callHex);
        expect(planned.plan.costs.lines.map(line => line.kind)).toContain('multisig-deposit');
        // The inner operation already open: the same step is not opened twice.
        const second = await planRoutedSignature(
            chainOf({
                balances: { [PHONE]: rich },
                pendingCall: [
                    { multisig: outer, callHash: hashOf(addStake) },
                    { multisig: inner, callHash: innerHash },
                ],
            }),
            request({ target: ss58(outer), wallets, existing })
        );
        expect(second).toMatchObject({
            ok: false,
            refusal: { kind: 'already-pending', multisig: inner },
        });
    });

    it('a delayed route keeps the announced call, the one its execution will carry', async () => {
        const result = await planRoutedSignature(
            chainOf({
                proxies: { [TARGET]: [{ delegate: PHONE, type: 'Staking', delay: 5 }] },
                balances: { [PHONE]: rich },
            }),
            request()
        );
        if (!result.ok) throw new Error(JSON.stringify(result.refusal));
        expect(result.plan.route.stages.map(stage => stage.kind)).toEqual([
            'announce',
            'execute-announced',
        ]);
        expect(result.plan.stageFees).toHaveLength(2);
        expect(result.plan.preimages).toEqual([
            {
                // Filed under the delegate that announces it — where a collection looks for it —
                // and the real it is against: this phone's own only for that very pair.
                ref: {
                    kind: 'announcement',
                    callHash: hashOf(addStake),
                    delegate: PHONE,
                    real: TARGET,
                },
                callHex: encode(addStake),
            },
        ]);
    });

    it('refuses on a shortfall, an unweighable fee, or a route that is gone', async () => {
        const proxies = { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] };
        expect(
            await planRoutedSignature(
                chainOf({ proxies, balances: { [PHONE]: 1_000n } }),
                request()
            )
        ).toMatchObject({ ok: false, refusal: { kind: 'costs' } });
        expect(
            await planRoutedSignature(
                chainOf({ proxies, balances: { [PHONE]: rich }, fee: () => null }),
                request()
            )
        ).toMatchObject({ ok: false, refusal: { kind: 'fee-unknown', stage: 0 } });
        expect(
            await planRoutedSignature(
                chainOf({ proxies, balances: { [PHONE]: rich } }),
                request({
                    chosen: [
                        {
                            kind: 'proxy',
                            real: TARGET,
                            delegate: PHONE,
                            proxyType: 'Any',
                            delay: 0,
                        },
                    ],
                })
            )
        ).toMatchObject({ ok: false, refusal: { kind: 'chosen-gone' } });
    });

    it('a route whose leaf is not a key on this device is never signable', async () => {
        const result = await planRoutedSignature(
            chainOf({
                proxies: { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] },
                balances: { [PHONE]: rich },
            }),
            request({ wallets: [row(TARGET, 'viewonly'), row(PHONE, 'viewonly')] })
        );
        expect(result).toMatchObject({
            ok: false,
            refusal: { kind: 'resolve', refusal: 'no-route' },
        });
    });

    it('a Ledger leaf is offered once its device is known, and signs with the Ledger profile', async () => {
        const ledgerRow = (deviceId?: string) =>
            row(PHONE, 'ledger', {
                ledger: {
                    version: 1,
                    protocol: 'generic',
                    app: LEDGER_APP_NAME,
                    cryptoType: 'ed25519',
                    ss58Prefix: 42,
                    accountIndex: 0,
                    addressOffset: 0,
                    derivationPath: buildLedgerDerivationPath(0, 0),
                    publicKey: PHONE,
                    ...(deviceId ? { deviceId } : {}),
                },
            });
        const plan = (wallet: StoredWallet) =>
            planRoutedSignature(
                chainOf({
                    proxies: { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] },
                    balances: { [PHONE]: rich },
                }),
                request({ wallets: [row(TARGET, 'viewonly'), wallet] })
            );
        // Never connected here: no device it could sign on, so no route through it.
        await expect(plan(ledgerRow())).resolves.toMatchObject({
            ok: false,
            refusal: { kind: 'resolve', refusal: 'no-route' },
        });
        // The account's own Ledger, never connected here, is still its own key: signed directly.
        await expect(
            planRoutedSignature(
                chainOf({
                    proxies: { [PHONE]: [{ delegate: TARGET, type: 'Staking' }] },
                    balances: { [PHONE]: rich, [TARGET]: rich },
                }),
                request({ target: ss58(PHONE), wallets: [ledgerRow(), row(TARGET, 'created')] })
            )
        ).resolves.toMatchObject({ ok: false, refusal: { kind: 'direct' } });
        const connected = await plan(ledgerRow('device-1'));
        if (!connected.ok) throw new Error(JSON.stringify(connected.refusal));
        expect(connected.plan.profile).toBe('ledger');
    });

    it('the leaf is the row that holds the key, never a watched row of the same address', async () => {
        const result = await planRoutedSignature(
            chainOf({
                proxies: { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] },
                balances: { [PHONE]: rich },
            }),
            request({
                wallets: [
                    row(TARGET, 'viewonly'),
                    { ...row(PHONE, 'viewonly'), id: 'watched-phone' },
                    row(PHONE, 'created'),
                ],
            })
        );
        if (!result.ok) throw new Error(JSON.stringify(result.refusal));
        expect(result.plan.leaf.source).toBe('created');
    });

    it('a consenting real too drained to pay is sent inside the envelope its leaf pays', async () => {
        const proxies = { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] };
        const consents: [PublicKeyHex, PublicKeyHex][] = [[TARGET, PHONE]];
        const proxyCall: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy',
            args: { real: TARGET, force_proxy_type: 'Staking', call: addStake },
        };
        // The real can pay: the plain proxy, its fee on the real.
        const paid = await planRoutedSignature(
            chainOf({ proxies, consents, balances: { [TARGET]: rich, [PHONE]: rich } }),
            request()
        );
        if (!paid.ok) throw new Error(JSON.stringify(paid.refusal));
        expect(paid.plan.stageHex).toEqual([encode(proxyCall)]);
        expect(paid.plan.route.stages[0].fee).toMatchObject({ payer: TARGET });

        // Drained: the same proxy call inside a one-item batch, judged and weighed again.
        const fees: string[] = [];
        const drained = await planRoutedSignature(
            chainOf({
                proxies,
                consents,
                balances: { [TARGET]: 0n, [PHONE]: rich },
                fee: method => {
                    fees.push(`${method.moduleName}.${method.callName}`);
                    return method.moduleName === 'Utility' ? 1_100_000n : 1_000_000n;
                },
            }),
            request()
        );
        if (!drained.ok) throw new Error(JSON.stringify(drained.refusal));
        const envelope: TransactionMethod = {
            moduleName: 'Utility',
            callName: 'batch',
            args: { calls: [proxyCall] },
        };
        expect(drained.plan.stageHex).toEqual([encode(envelope)]);
        expect(drained.plan.route.stages[0]).toMatchObject({
            layers: ['envelope', 'proxy'],
            fee: { payer: PHONE, rule: 'signer', tipDropped: false },
        });
        expect(drained.plan.route.block).toBeNull();
        expect(drained.plan.stageFees).toEqual([1_100_000n]);
        expect(fees).toEqual(['Proxy.proxy', 'Utility.batch']);
        expect(drained.plan.costs.byAccount.get(TARGET)).toBeUndefined();

        // A leaf that cannot pay either: the route's own refusal stands, and says so of the real.
        const bricked = await planRoutedSignature(
            chainOf({ proxies, consents, balances: { [TARGET]: 0n, [PHONE]: 1_000n } }),
            request()
        );
        expect(bricked).toMatchObject({
            ok: false,
            refusal: { kind: 'costs', blocks: [{ kind: 'shortfall', account: TARGET }] },
        });
        if (bricked.ok) throw new Error('signed a drained real');
        expect(
            refusalSentence(bricked.refusal, account => (account === TARGET ? 'Main' : 'Phone'))
        ).toBe('Not enough TAO on Main to pay for this.');
    });

    it('the leaf-pays envelope around a multisig opening: the deposit stays on the signatory, the fee moves to the leaf', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([MIDDLE, COSIGNER], 2));
        const wallets = [
            row(multisig, 'viewonly', {
                signer: {
                    v: 1,
                    kind: 'multisig',
                    signatories: [ss58(MIDDLE), ss58(COSIGNER)],
                    threshold: 2,
                },
            }),
            row(PHONE, 'created'),
        ];
        const constants = readProxyConstants(storage);
        const deposit = constants.multisigDepositBase + constants.multisigDepositFactor * 2n;
        // Enough to reserve the deposit, not the deposit and the fee.
        const result = await planRoutedSignature(
            chainOf({
                proxies: { [MIDDLE]: [{ delegate: PHONE, type: 'Any' }] },
                consents: [[MIDDLE, PHONE]],
                balances: { [MIDDLE]: constants.existentialDeposit + deposit, [PHONE]: rich },
            }),
            request({ target: ss58(multisig), wallets })
        );
        if (!result.ok) throw new Error(JSON.stringify(result.refusal));
        const stage = result.plan.route.stages[0];
        expect(stage).toMatchObject({
            kind: 'open-multisig',
            layers: ['envelope', 'proxy', 'multisig-open'],
            fee: { payer: PHONE },
        });
        expect(stage.method).toMatchObject({ moduleName: 'Utility', callName: 'batch' });
        expect(result.plan.costs.lines).toMatchObject(
            expect.arrayContaining([
                expect.objectContaining({
                    account: MIDDLE,
                    kind: 'multisig-deposit',
                    rao: deposit,
                }),
                expect.objectContaining({ account: PHONE, kind: 'fee' }),
            ])
        );
        // The call behind the hash is found through the envelope and kept like any opening's.
        expect(result.plan.preimages).toEqual([
            {
                ref: { kind: 'multisig', multisig: ss58(multisig), callHash: hashOf(addStake) },
                callHex: encode(addStake),
            },
        ]);
    });

    it('a coldkey-pays call from the account’s own key reads the hotkey’s owner, and signs directly', async () => {
        const setWeights: TransactionMethod = {
            moduleName: 'SubtensorModule',
            callName: 'set_weights',
            args: { netuid: '1', dests: ['0'], weights: ['1'], version_key: '0' },
        };
        const wallets = [row(PHONE, 'created'), row(TARGET, 'created')];
        for (const owners of [{}, { [PHONE]: STRANGER }]) {
            expect(
                await planRoutedSignature(
                    chainOf({
                        proxies: { [PHONE]: [{ delegate: TARGET, type: 'Any' }] },
                        balances: { [PHONE]: rich, [TARGET]: rich },
                        owners,
                    }),
                    request({ target: ss58(PHONE), intent: setWeights, wallets })
                )
            ).toMatchObject({ ok: false, refusal: { kind: 'direct' } });
        }
    });
});

describe('confirmRoutedPlan: read again before signing', () => {
    it('matches reviewed warnings by exact source, not another equal debt on the same account', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
        const req = request({
            target: ss58(multisig),
            wallets: [
                row(multisig, 'viewonly', {
                    signer: {
                        v: 1,
                        kind: 'multisig',
                        signatories: [ss58(PHONE), ss58(COSIGNER)],
                        threshold: 2,
                    },
                }),
                row(PHONE, 'created'),
            ],
            intentSpendRao: 42n,
        });
        const chain = chainOf({ balances: { [PHONE]: rich, [multisig]: 0n } });
        const reviewed = await planRoutedSignature(chain, req);
        if (!reviewed.ok) throw new Error('Expected preparation to be priced');
        const warning = reviewed.plan.costs.warnings[0];
        expect(warning).toMatchObject({ account: multisig, rao: 42n, reason: 'future' });
        expect(await confirmRoutedPlan(chain, req, reviewed.plan)).toMatchObject({ ok: true });
        const alternatives = [
            { ...warning.source, kind: 'fee' as const },
            { ...warning.source, stage: warning.source.stage + 1 },
            { ...warning.source, id: warning.source.id + ':other' },
            { ...warning.source, phase: 'current' as const },
        ];
        for (const source of alternatives) {
            expect(
                await confirmRoutedPlan(chain, req, {
                    ...reviewed.plan,
                    costs: { ...reviewed.plan.costs, warnings: [{ ...warning, source }] },
                })
            ).toMatchObject({ ok: false, refusal: { kind: 'conditions-changed' } });
        }
        expect(
            await confirmRoutedPlan(chain, req, {
                ...reviewed.plan,
                costs: {
                    ...reviewed.plan.costs,
                    warnings: [{ ...warning, rao: warning.rao + 1n }],
                },
            })
        ).toMatchObject({ ok: true });
    });

    const proxies = { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] };

    it('holds when nothing moved', async () => {
        const chain = chainOf({ proxies, balances: { [PHONE]: rich } });
        const reviewed = await planRoutedSignature(chain, request());
        if (!reviewed.ok) throw new Error('no plan');
        expect(await confirmRoutedPlan(chain, request(), reviewed.plan)).toMatchObject({
            ok: true,
        });
    });

    it('refuses a plan reviewed on another runtime (§10.8)', async () => {
        const chain = chainOf({ proxies, balances: { [PHONE]: rich } });
        const reviewed = await planRoutedSignature(chain, request());
        if (!reviewed.ok) throw new Error('no plan');
        const upgraded: typeof chain = {
            ...chain,
            pinnedStateReader: async hash => ({
                ...(await chain.pinnedStateReader(hash)),
                specVersion: 480,
            }),
            getProxyFilterTable: async () => ({
                ...(await chain.getProxyFilterTable()),
                specVersion: 480,
            }),
        };
        expect(await confirmRoutedPlan(upgraded, request(), reviewed.plan)).toMatchObject({
            ok: false,
            refusal: { kind: 'conditions-changed' },
        });
    });

    it('refuses a fee that rose, a relation that left, a balance that no longer covers', async () => {
        const reviewed = await planRoutedSignature(
            chainOf({ proxies, balances: { [PHONE]: rich } }),
            request()
        );
        if (!reviewed.ok) throw new Error('no plan');
        expect(
            await confirmRoutedPlan(
                chainOf({ proxies, balances: { [PHONE]: rich }, fee: () => 1_000_001n }),
                request(),
                reviewed.plan
            )
        ).toMatchObject({ ok: false, refusal: { kind: 'conditions-changed' } });
        expect(
            await confirmRoutedPlan(
                chainOf({ proxies: {}, balances: { [PHONE]: rich } }),
                request(),
                reviewed.plan
            )
        ).toMatchObject({ ok: false });
        expect(
            await confirmRoutedPlan(
                chainOf({ proxies, balances: { [PHONE]: 1_000n } }),
                request(),
                reviewed.plan
            )
        ).toMatchObject({ ok: false, refusal: { kind: 'costs' } });
        // A cheaper fee is not a change worth stopping for.
        expect(
            await confirmRoutedPlan(
                chainOf({ proxies, balances: { [PHONE]: rich }, fee: () => 999_999n }),
                request(),
                reviewed.plan
            )
        ).toMatchObject({ ok: true });
    });
});

describe('keepRoutedPreimages: before any signature leaves the device', () => {
    it('keeps every preimage, and a failure stops there', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
        const plan = {
            preimages: [
                {
                    ref: {
                        kind: 'multisig' as const,
                        multisig: ss58(multisig),
                        callHash: hashOf(addStake),
                    },
                    callHex: encode(addStake),
                },
            ],
        } as unknown as Parameters<typeof keepRoutedPreimages>[1];
        const scope = { genesisHash: GENESIS } as unknown as Parameters<
            typeof keepRoutedPreimages
        >[0];
        keepOwnPreimage.mockClear();
        await keepRoutedPreimages(scope, plan);
        expect(keepOwnPreimage).toHaveBeenCalledWith(
            scope,
            plan.preimages[0].ref,
            encode(addStake)
        );
        keepOwnPreimage.mockRejectedValueOnce(new Error('not kept'));
        await expect(keepRoutedPreimages(scope, plan)).rejects.toThrow('not kept');
    });
});

describe('publishRoutedStage: journal first, then the bytes', () => {
    const entry = {
        id: '0xrouted',
        kind: 'send',
        address: ss58(PHONE),
        extrinsicHash: '0xrouted',
        blockNumberAtSubmit: 1,
        submittedAt: 1,
        summary: {
            operation: 'transfer',
            sourceLabel: 'a',
            destLabel: 'b',
            amountRao: '1',
            outputRao: null,
        },
        route: { v: 1, target: TARGET, leaf: PHONE, hops: 1, stage: 'submit', layers: ['proxy'] },
    } as PendingTransaction;

    const harness = (
        submit: (guard: TransactionPublicationGuard) => Promise<unknown>,
        recordFails = false
    ) => {
        const order: string[] = [];
        return {
            order,
            publication: {
                entry,
                signedExtrinsic: '0xsigned',
                record: jest.fn(async () => {
                    order.push('record');
                    if (recordFails) throw new Error('disk full');
                }),
                remove: jest.fn(async () => {
                    order.push('remove');
                }),
                submit: jest.fn(async (_bytes: string, guard: TransactionPublicationGuard) => {
                    order.push('submit');
                    return submit(guard);
                }),
            },
        };
    };

    it('writes the entry before sending, and sends nothing when the write fails', async () => {
        const ok = harness(async guard => guard.onHandedOff?.());
        await expect(publishRoutedStage(ok.publication)).resolves.toBe('accepted');
        expect(ok.order).toEqual(['record', 'submit']);
        const failed = harness(async () => undefined, true);
        await expect(publishRoutedStage(failed.publication)).rejects.toThrow('disk full');
        expect(failed.publication.submit).not.toHaveBeenCalled();
    });

    it('an uncertain hand-off keeps the entry and never sends again', async () => {
        const uncertain = harness(async () => {
            throw new ExtrinsicSubmissionUncertainError('lost the answer');
        });
        await expect(publishRoutedStage(uncertain.publication)).resolves.toBe('uncertain');
        expect(uncertain.order).toEqual(['record', 'submit']);
    });

    it('a refusal before the node took it removes the entry; after hand-off it stays', async () => {
        const refused = harness(async () => {
            throw new Error('RPC Error: 1010: Invalid Transaction (1010)');
        });
        await expect(publishRoutedStage(refused.publication)).rejects.toThrow();
        expect(refused.order).toEqual(['record', 'submit', 'remove']);
        const afterHandOff = harness(async guard => {
            guard.onHandedOff?.();
            throw new Error('socket closed');
        });
        await expect(publishRoutedStage(afterHandOff.publication)).rejects.toThrow('socket closed');
        expect(afterHandOff.order).toEqual(['record', 'submit']);
    });

    it('the client asks the guard last: no longer current, nothing is sent and the entry goes', async () => {
        const client = async (guard: TransactionPublicationGuard) => {
            await guard.check();
            guard.assertCurrent();
            guard.onHandedOff?.();
        };
        const stale = harness(client);
        await expect(
            publishRoutedStage({ ...stale.publication, stillCurrent: () => false })
        ).rejects.toThrow('Nothing was sent');
        expect(stale.order).toEqual(['record', 'submit', 'remove']);
        // A hand-off hook that throws stops the send before anything has gone.
        const hooked = harness(client);
        await expect(
            publishRoutedStage({
                ...hooked.publication,
                onHandedOff: () => {
                    throw new Error('hook failed');
                },
            })
        ).rejects.toThrow('hook failed');
        expect(hooked.order).toEqual(['record', 'submit', 'remove']);
    });

    it('an entry without its route is never published as a routed one', async () => {
        const bare = harness(async () => undefined);
        await expect(
            publishRoutedStage({ ...bare.publication, entry: { ...entry, route: undefined } })
        ).rejects.toThrow('carries its route');
        expect(bare.publication.record).not.toHaveBeenCalled();
    });
});

describe('routedSubmissionRefusal: the pool turned it away', () => {
    it('names the fee payer when it cannot pay, and nothing else', () => {
        expect(routedSubmissionRefusal(poolRefusal(CANNOT_PAY))).toBe(FEE_PAYER_CANNOT_PAY);
        expect(routedSubmissionRefusal(poolRefusal('Transaction is outdated'))).toBeNull();
        expect(routedSubmissionRefusal(new Error('socket closed'))).toBeNull();
    });
});

describe('signRoutedStage: every promise in its order (kill drills)', () => {
    const proxies = { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] };
    const journal = {
        kind: 'send' as const,
        summary: {
            operation: 'stake',
            sourceLabel: 'target',
            destLabel: 'validator',
            amountRao: '1000',
            outputRao: null,
        },
    };
    const SCOPE = { genesisHash: GENESIS } as never;
    /** Era period 64 signed at block 100: valid from block 100 to 163. */
    const payloadFor = (method: string, extra: object = {}) =>
        ({
            address: ss58(PHONE),
            blockHash: BLOCK,
            blockNumber: '0x64',
            era: '0x4502',
            genesisHash: GENESIS,
            method,
            nonce: '0x05',
            specVersion: '0x01df',
            tip: '0x00',
            transactionVersion: '0x01',
            signedExtensions: [],
            version: 4,
            withSignedTransaction: false,
            ...extra,
        }) as never;

    afterEach(() => isNetworkCacheScopeActive.mockReset().mockReturnValue(true));

    it('keeps derived existing-execution layers through confirmation, signing and journal readback', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
        const intent: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy',
            args: { real: TARGET, force_proxy_type: 'Any', call: addStake },
        };
        const routed = request({
            target: ss58(multisig),
            intent,
            wallets: [
                row(multisig, 'viewonly', {
                    signer: {
                        v: 1,
                        kind: 'multisig',
                        signatories: [ss58(PHONE), ss58(COSIGNER)],
                        threshold: 2,
                    },
                }),
                row(PHONE, 'created'),
            ],
            existing: {
                kind: 'multisig-execute',
                multisig,
                callHash: hashOf(intent),
                timepoint: { height: 1, index: 1 },
                maxWeight: { ref_time: '1000', proof_size: '10' },
            },
        });
        const chain = chainOf({
            proxies: { [TARGET]: [{ delegate: multisig, type: 'Any' }] },
            balances: { [PHONE]: rich },
            pendingCall: { multisig, callHash: hashOf(intent) },
        });
        const reviewed = await planRoutedSignature(chain, routed);
        if (!reviewed.ok) throw new Error(JSON.stringify(reviewed.refusal));
        expect(reviewed.plan.route.stages[0].layers).toEqual(['multisig', 'proxy']);
        const confirmed = await confirmRoutedPlan(chain, routed, reviewed.plan);
        if (!confirmed.ok) throw new Error(JSON.stringify(confirmed.refusal));
        expect(pendingRouteOf(confirmed.plan).layers).toEqual(['multisig', 'proxy']);
        const record = jest.fn(async (_entry: PendingTransaction) => undefined);
        const result = await signRoutedStage(
            {
                chain,
                scope: SCOPE,
                accountCanSign: async () => undefined,
                reserveNonce: async () => undefined,
                releaseNonce: async () => undefined,
                buildPayload: async (signer, method) =>
                    payloadFor(encode(method), { address: signer }),
                signAsLeaf: async () => '0xsigned',
                hashExtrinsic: () => '0xexecution',
                pending: async () => [],
                headBlockNumber: async () => 120,
                accountInView: () => ss58(multisig),
                record,
                remove: async () => undefined,
                submit: async () => undefined,
            },
            routed,
            confirmed.plan,
            journal
        );
        expect(result).toMatchObject({ ok: true, status: 'accepted' });
        expect(record).toHaveBeenCalledTimes(1);
        const [restored] = parsePendingTransactions(
            JSON.parse(JSON.stringify([record.mock.calls[0][0]]))
        );
        expect(restored.route?.layers).toEqual(['multisig', 'proxy']);
        // Resumed monitoring gets its required layers from the saved-entry accessor.
        expect(verdictLayersOfEntry(restored)).toEqual(['multisig', 'proxy']);
    });

    it('plans and signs a proxy route through a dev leaf as an in-app key', async () => {
        const alice = publicKeyOf(devAccountAddress('alice'));
        const leaf = row(alice, 'dev', { id: 'dev-alice', label: 'Alice' });
        const routed = request({ wallets: [row(TARGET, 'viewonly'), leaf] });
        const chain = chainOf({
            proxies: { [TARGET]: [{ delegate: alice, type: 'Any' }] },
            balances: { [alice]: rich },
        });
        const reviewed = await planRoutedSignature(chain, routed);
        if (!reviewed.ok) throw new Error(`refused: ${JSON.stringify(reviewed.refusal)}`);
        expect(reviewed.plan.leaf).toBe(leaf);
        expect(reviewed.plan.profile).toBe('standard');
        expect(reviewed.plan.route).toMatchObject({
            leaf: alice,
            leafKind: 'in-app',
            hops: [{ kind: 'proxy', real: TARGET, delegate: alice, proxyType: 'Any', delay: 0 }],
            block: null,
        });
        const sign = jest.fn(async () => '0xsigned');
        const record = jest.fn(async () => undefined);
        const result = await signRoutedStage(
            {
                chain,
                scope: SCOPE,
                accountCanSign: async () => undefined,
                reserveNonce: async () => undefined,
                releaseNonce: async () => undefined,
                buildPayload: async (signer, method) =>
                    payloadFor(encode(method), { address: signer }),
                signAsLeaf: sign,
                hashExtrinsic: () => '0xhash',
                pending: async () => [],
                headBlockNumber: async () => 120,
                accountInView: () => ss58(TARGET),
                record,
                remove: async () => undefined,
                submit: async () => undefined,
            },
            routed,
            reviewed.plan,
            journal
        );
        expect(sign).toHaveBeenCalledTimes(1);
        expect(sign).toHaveBeenCalledWith(
            { leaf: 'dev-alice', target: ss58(TARGET) },
            expect.objectContaining({ address: leaf.address, method: reviewed.plan.stageHex[0] }),
            undefined
        );
        expect(result).toMatchObject({ ok: true, status: 'accepted' });
        expect(record).toHaveBeenCalledWith(
            expect.objectContaining({
                address: leaf.address,
                route: pendingRouteOf(reviewed.plan),
            }),
            SCOPE
        );
    });

    async function drill(
        options: {
            failAt?: string;
            tamper?: object;
            submit?: (guard: TransactionPublicationGuard) => Promise<void>;
            onSign?: () => void;
            onRecord?: () => void;
            pending?: PendingTransaction[] | Error;
            head?: number;
            signing?: { isCurrent?: () => boolean; signal?: AbortSignal };
            inView?: string | null;
        } = {}
    ) {
        const chain = chainOf({ proxies, balances: { [PHONE]: rich } });
        const reviewed = await planRoutedSignature(chain, request());
        if (!reviewed.ok) throw new Error('no plan');
        const order: string[] = [];
        const scopes: unknown[] = [];
        const step = (name: string) => {
            order.push(name);
            if (options.failAt === name) throw new Error(`${name} failed`);
        };
        keepOwnPreimage.mockReset().mockImplementation(async () => step('keep'));
        const deps = {
            chain,
            scope: SCOPE,
            // The leaf's bookings, then the target's own.
            accountCanSign: async (address: string) =>
                step(address === ss58(PHONE) ? 'can-sign' : 'target-can-sign'),
            reserveNonce: async (booking: { address: string; nonce: number }, scope: unknown) => {
                scopes.push(scope);
                step(`book ${booking.nonce}`);
            },
            releaseNonce: async (_address: string, nonce: number, scope: unknown) => {
                scopes.push(scope);
                step(`release ${nonce}`);
            },
            buildPayload: async (_signer: string, method: TransactionMethod) => {
                step('build');
                return options.tamper && 'method' in options.tamper
                    ? payloadFor(encode(addStake))
                    : payloadFor(encode(method), options.tamper);
            },
            signAsLeaf: async () => {
                step('sign');
                options.onSign?.();
                return '0xsigned';
            },
            hashExtrinsic: () => '0xhash',
            pending: async () => {
                if (options.pending instanceof Error) throw options.pending;
                return options.pending ?? [];
            },
            headBlockNumber: async () => options.head ?? 120,
            accountInView: () => (options.inView === undefined ? ss58(TARGET) : options.inView),
            record: async (_entry: PendingTransaction, scope: unknown) => {
                scopes.push(scope);
                step('record');
                options.onRecord?.();
            },
            remove: async (_id: string, scope: unknown) => {
                scopes.push(scope);
                step('remove');
            },
            submit: async (_bytes: string, guard: TransactionPublicationGuard) => {
                step('submit');
                if (options.submit) return options.submit(guard);
                // As the client: the guard is asked right before the bytes leave.
                await guard.check();
                guard.assertCurrent();
                guard.onHandedOff?.();
                step('sent');
            },
            now: () => 7,
        };
        const result = signRoutedStage(
            deps,
            request(),
            reviewed.plan,
            journal,
            options.signing
        ).catch(error => error as Error);
        return { result: await result, order, scopes };
    }

    it('reads again, signs, books, journals, then sends — and the entry carries its route', async () => {
        const { result, order, scopes } = await drill();
        expect(order).toEqual([
            'can-sign',
            'target-can-sign',
            'build',
            'sign',
            'book 5',
            'record',
            'submit',
            'sent',
        ]);
        expect(scopes).toEqual([SCOPE, SCOPE]);
        expect(result).toMatchObject({
            ok: true,
            status: 'accepted',
            entry: {
                id: '0xhash',
                address: ss58(PHONE),
                bookedNonce: 5,
                blockNumberAtSubmit: 100,
                signedValidity: { version: 1, firstValidBlock: 100, lastValidBlock: 163 },
                submittedAt: 7,
                route: {
                    v: 1,
                    target: TARGET,
                    leaf: PHONE,
                    hops: 1,
                    stage: 'submit',
                    layers: ['proxy'],
                },
            },
        });
    });

    it.each([
        ['can-sign', ['can-sign']],
        ['target-can-sign', ['can-sign', 'target-can-sign']],
        ['build', ['can-sign', 'target-can-sign', 'build']],
        ['sign', ['can-sign', 'target-can-sign', 'build', 'sign']],
        ['book 5', ['can-sign', 'target-can-sign', 'build', 'sign', 'book 5']],
        // A journal write that failed may have left part of itself: cleared, booking with it.
        [
            'record',
            [
                'can-sign',
                'target-can-sign',
                'build',
                'sign',
                'book 5',
                'record',
                'remove',
                'release 5',
            ],
        ],
    ])('a failure at %s stops everything after it', async (failAt, expected) => {
        const { result, order } = await drill({ failAt });
        expect(result).toBeInstanceOf(Error);
        expect(order).toEqual(expected);
    });

    it('a refusal before the node took it lets the entry and the booking go together', async () => {
        const { result, order } = await drill({
            submit: async () => {
                throw new Error('1010: Invalid Transaction');
            },
        });
        expect(result).toBeInstanceOf(Error);
        expect(order.slice(-3)).toEqual(['submit', 'remove', 'release 5']);
    });

    it('an uncertain hand-off keeps the entry and the booking: the leaf signs nothing more', async () => {
        // The node's next nonce counts its pool: once the first copy sits there the booking
        // has lapsed, and only the unsettled journal entry stands between it and a second.
        const journalled: PendingTransaction[] = [];
        const chain = chainOf({ proxies, balances: { [PHONE]: rich } });
        const reviewed = await planRoutedSignature(chain, request());
        if (!reviewed.ok) throw new Error('no plan');
        const sign = jest.fn(async () => '0xsigned');
        const deps = {
            chain,
            scope: SCOPE,
            accountCanSign: async () => undefined,
            reserveNonce: async () => undefined,
            releaseNonce: async () => undefined,
            buildPayload: async (_signer: string, method: TransactionMethod) =>
                payloadFor(encode(method)),
            signAsLeaf: sign,
            hashExtrinsic: () => '0xhash',
            pending: async () => journalled,
            headBlockNumber: async () => 120,
            accountInView: () => ss58(TARGET),
            record: jest.fn(async (entry: PendingTransaction) => {
                journalled.push(entry);
            }),
            remove: jest.fn(async () => undefined),
            submit: async (_bytes: string, guard: TransactionPublicationGuard) => {
                guard.onHandedOff?.();
                throw new ExtrinsicSubmissionUncertainError('0xhash');
            },
        };
        await expect(
            signRoutedStage(deps, request(), reviewed.plan, journal)
        ).resolves.toMatchObject({ ok: true, status: 'uncertain' });
        expect(deps.remove).not.toHaveBeenCalled();
        await expect(signRoutedStage(deps, request(), reviewed.plan, journal)).resolves.toEqual({
            ok: false,
            refusal: { kind: 'in-flight' },
        });
        expect(sign).toHaveBeenCalledTimes(1);
    });

    it('an unsettled routed entry of the leaf stops it; an unrouted one or another key’s for another account does not', async () => {
        const routedEntry = {
            id: '0xprev',
            address: ss58(PHONE),
            signedValidity: { version: 1, firstValidBlock: 100, lastValidBlock: 163 },
            route: {
                v: 1,
                target: TARGET,
                leaf: PHONE,
                hops: 1,
                stage: 'submit',
                layers: ['proxy'],
            },
        } as unknown as PendingTransaction;
        const blocked = await drill({ pending: [routedEntry] });
        expect(blocked.result).toEqual({ ok: false, refusal: { kind: 'in-flight' } });
        expect(blocked.order).toEqual([]);
        const others = await drill({
            pending: [
                { ...routedEntry, route: undefined },
                {
                    ...routedEntry,
                    address: ss58(STRANGER),
                    route: { ...routedEntry.route!, target: COSIGNER, leaf: STRANGER },
                },
            ],
        });
        expect(others.result).toMatchObject({ ok: true });
        // Past its era the chain has answered: the nonce guards what follows, not the entry.
        expect((await drill({ pending: [routedEntry], head: 164 })).result).toMatchObject({
            ok: true,
        });
        // A route this build cannot read was not signed by it, and never holds a key for good.
        const unreadable = { ...routedEntry, route: { v: 2 } } as unknown as PendingTransaction;
        expect((await drill({ pending: [unreadable] })).result).toMatchObject({ ok: true });
    });

    it('an unsettled routed entry for the same account stops another leaf signing for it', async () => {
        const viaAnother = {
            id: '0xprev',
            address: ss58(STRANGER),
            signedValidity: { version: 1, firstValidBlock: 100, lastValidBlock: 163 },
            route: {
                v: 1,
                target: TARGET,
                leaf: STRANGER,
                hops: 1,
                stage: 'submit',
                layers: ['proxy'],
            },
        } as unknown as PendingTransaction;
        const blocked = await drill({ pending: [viaAnother] });
        expect(blocked.result).toEqual({ ok: false, refusal: { kind: 'in-flight' } });
        expect(blocked.order).toEqual([]);
        const elsewhere = { ...viaAnother, route: { ...viaAnother.route!, target: COSIGNER } };
        expect((await drill({ pending: [elsewhere] })).result).toMatchObject({ ok: true });
    });

    it('a journal that cannot be read refuses: an empty one would let a second copy through', async () => {
        const { result, order } = await drill({ pending: new Error('storage unavailable') });
        expect((result as Error).message).toBe('storage unavailable');
        expect(order).toEqual([]);
    });

    it('a sheet closed while the journal is written sends nothing', async () => {
        let open = true;
        const closed = await drill({
            signing: { isCurrent: () => open },
            onRecord: () => {
                open = false;
            },
        });
        expect((closed.result as Error).message).toMatch(/Nothing was sent/);
        expect(closed.order.slice(-4)).toEqual(['record', 'submit', 'remove', 'release 5']);
        const controller = new AbortController();
        const aborted = await drill({
            signing: { signal: controller.signal },
            onRecord: () => controller.abort(),
        });
        expect((aborted.result as Error).message).toMatch(/Nothing was sent/);
        expect(aborted.order).not.toContain('sent');
    });

    it('one signature at a time per account: another leaf for it waits its turn', async () => {
        const PHONE2 = key('routed phone two');
        const chain = chainOf({
            proxies: {
                [TARGET]: [
                    { delegate: PHONE, type: 'Staking' },
                    { delegate: PHONE2, type: 'Staking' },
                ],
            },
            balances: { [PHONE]: rich, [PHONE2]: rich },
        });
        const wallets = [row(TARGET, 'viewonly'), row(PHONE, 'created'), row(PHONE2, 'created')];
        const via = (leaf: PublicKeyHex) =>
            request({
                wallets,
                chosen: [
                    { kind: 'proxy', real: TARGET, delegate: leaf, proxyType: 'Staking', delay: 0 },
                ],
            });
        const first = await planRoutedSignature(chain, via(PHONE));
        const second = await planRoutedSignature(chain, via(PHONE2));
        if (!first.ok || !second.ok) throw new Error('no plans');
        let finish: () => void = () => undefined;
        const held = new Promise<void>(resolve => (finish = resolve));
        const deps = (signer: PublicKeyHex) => ({
            chain,
            scope: SCOPE,
            accountCanSign: async () => undefined,
            reserveNonce: async () => undefined,
            releaseNonce: async () => undefined,
            buildPayload: async (_signer: string, method: TransactionMethod) =>
                payloadFor(encode(method), { address: ss58(signer) }),
            signAsLeaf: jest.fn(async () => {
                await held;
                return '0xsigned';
            }),
            hashExtrinsic: () => '0xhash',
            pending: async () => [],
            headBlockNumber: async () => 120,
            accountInView: () => ss58(TARGET),
            record: async () => undefined,
            remove: async () => undefined,
            submit: async () => undefined,
        });
        const running = signRoutedStage(deps(PHONE), via(PHONE), first.plan, journal);
        await new Promise(resolve => setTimeout(resolve, 0));
        await expect(
            signRoutedStage(deps(PHONE2), via(PHONE2), second.plan, journal)
        ).resolves.toEqual({ ok: false, refusal: { kind: 'in-flight' } });
        finish();
        await expect(running).resolves.toMatchObject({ ok: true });
    });

    it('one signature at a time per leaf: a second while the first is under way is refused', async () => {
        const chain = chainOf({ proxies, balances: { [PHONE]: rich } });
        const reviewed = await planRoutedSignature(chain, request());
        if (!reviewed.ok) throw new Error('no plan');
        let finish: () => void = () => undefined;
        const held = new Promise<void>(resolve => (finish = resolve));
        const deps = {
            chain,
            scope: SCOPE,
            accountCanSign: async () => undefined,
            reserveNonce: async () => undefined,
            releaseNonce: async () => undefined,
            buildPayload: async (_signer: string, method: TransactionMethod) =>
                payloadFor(encode(method)),
            signAsLeaf: jest.fn(async () => {
                await held;
                return '0xsigned';
            }),
            hashExtrinsic: () => '0xhash',
            pending: async () => [],
            headBlockNumber: async () => 120,
            accountInView: () => ss58(TARGET),
            record: async () => undefined,
            remove: async () => undefined,
            submit: async () => undefined,
        };
        const first = signRoutedStage(deps, request(), reviewed.plan, journal);
        await new Promise(resolve => setTimeout(resolve, 0));
        await expect(signRoutedStage(deps, request(), reviewed.plan, journal)).resolves.toEqual({
            ok: false,
            refusal: { kind: 'in-flight' },
        });
        finish();
        await expect(first).resolves.toMatchObject({ ok: true, status: 'accepted' });
        // Done, the key is free again.
        await expect(
            signRoutedStage(deps, request(), reviewed.plan, journal)
        ).resolves.toMatchObject({ ok: true });
        expect(deps.signAsLeaf).toHaveBeenCalledTimes(2);
    });

    it('the network changes while the journal is written: the client sends nothing', async () => {
        const { result, order } = await drill({
            onRecord: () => isNetworkCacheScopeActive.mockReturnValue(false),
        });
        expect((result as Error).message).toMatch(/network changed before sending/);
        expect(order).toEqual([
            'can-sign',
            'target-can-sign',
            'build',
            'sign',
            'book 5',
            'record',
            'submit',
            'remove',
            'release 5',
        ]);
    });

    it('records what names the stage before the journal or the node sees it; a failure sends nothing', async () => {
        const seen: string[] = [];
        const chain = chainOf({ proxies, balances: { [PHONE]: rich } });
        const reviewed = await planRoutedSignature(chain, request());
        if (!reviewed.ok) throw new Error('no plan');
        const deps = (beforePublish: (entry: PendingTransaction) => Promise<void>) => ({
            chain,
            scope: SCOPE,
            accountCanSign: async () => undefined,
            reserveNonce: async () => {
                seen.push('book');
            },
            releaseNonce: async () => {
                seen.push('release');
            },
            buildPayload: async (_signer: string, method: TransactionMethod) =>
                payloadFor(encode(method)),
            signAsLeaf: async () => '0xsigned',
            accountInView: () => ss58(TARGET),
            hashExtrinsic: () => '0xhash',
            pending: async () => [],
            headBlockNumber: async () => 120,
            beforePublish,
            record: async () => {
                seen.push('record');
            },
            remove: async () => undefined,
            submit: async () => {
                seen.push('submit');
            },
        });
        await signRoutedStage(
            deps(async entry => {
                seen.push(`before ${entry.extrinsicHash} ${entry.signedValidity?.lastValidBlock}`);
            }),
            request(),
            reviewed.plan,
            journal
        );
        expect(seen).toEqual(['book', 'before 0xhash 163', 'record', 'submit']);
        seen.length = 0;
        await expect(
            signRoutedStage(
                deps(async () => {
                    throw new Error('not kept');
                }),
                request(),
                reviewed.plan,
                journal
            )
        ).rejects.toThrow('not kept');
        expect(seen).toEqual(['book', 'release']);
    });

    it('a booking goes with an unsent entry even when the entry could not be cleared', async () => {
        const { result, order } = await drill({
            failAt: 'remove',
            submit: async () => {
                throw new Error('1010: Invalid Transaction');
            },
        });
        expect((result as Error).message).toMatch(/1010/);
        expect(order.slice(-3)).toEqual(['submit', 'remove', 'release 5']);
    });

    it('a route is signed only for the account in view: any other, or none, reads nothing', async () => {
        for (const inView of [ss58(STRANGER), null]) {
            const { result, order } = await drill({ inView });
            expect(result).toEqual({ ok: false, refusal: { kind: 'conditions-changed' } });
            expect(order).toEqual([]);
        }
    });

    it('on another network than the one reviewed, nothing is read again or signed', async () => {
        isNetworkCacheScopeActive.mockReturnValue(false);
        const { result, order } = await drill();
        expect(result).toEqual({ ok: false, refusal: { kind: 'conditions-changed' } });
        expect(order).toEqual([]);
    });

    it('the network changes while the leaf signs: the booking goes, nothing is written or sent', async () => {
        const { result, order } = await drill({
            onSign: () => isNetworkCacheScopeActive.mockReturnValue(false),
        });
        expect((result as Error).message).toMatch(/network changed while signing/);
        expect(order).toEqual([
            'can-sign',
            'target-can-sign',
            'build',
            'sign',
            'book 5',
            'release 5',
        ]);
    });

    it.each([
        ['its call', { method: true }],
        ['its chain', { genesisHash: `0x${'3e'.repeat(32)}` }],
        ['its runtime', { specVersion: '0x01e0' }],
        ['its signer', { address: ss58(STRANGER) }],
    ])('a payload other than the one judged in %s is never signed', async (_what, tamper) => {
        const { result, order } = await drill({ tamper });
        expect((result as Error).message).toMatch(/not the one that was checked/);
        expect(order).toEqual(['can-sign', 'target-can-sign', 'build']);
    });

    it('an era that cannot be read refuses before the leaf is asked to sign', async () => {
        const { result, order } = await drill({ tamper: { era: '0x00' } });
        expect(result).toBeInstanceOf(Error);
        expect(order).toEqual(['can-sign', 'target-can-sign', 'build']);
    });

    it('a preimage that could not be kept signs nothing', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
        const wallets = [
            row(multisig, 'viewonly', {
                signer: {
                    v: 1,
                    kind: 'multisig',
                    signatories: [ss58(PHONE), ss58(COSIGNER)],
                    threshold: 2,
                },
            }),
            row(PHONE, 'created'),
        ];
        const chain = chainOf({ balances: { [PHONE]: rich } });
        const routed = request({ target: ss58(multisig), wallets });
        const reviewed = await planRoutedSignature(chain, routed);
        if (!reviewed.ok) throw new Error('no plan');
        keepOwnPreimage.mockReset().mockRejectedValue(new Error('not kept'));
        const sign = jest.fn();
        await expect(
            signRoutedStage(
                {
                    chain,
                    scope: SCOPE,
                    accountCanSign: jest.fn(),
                    reserveNonce: jest.fn(),
                    releaseNonce: jest.fn(),
                    buildPayload: jest.fn(),
                    signAsLeaf: sign,
                    hashExtrinsic: () => '0x',
                    pending: async () => [],
                    headBlockNumber: async () => 120,
                    accountInView: () => ss58(multisig),
                    record: jest.fn(),
                    remove: jest.fn(),
                    submit: jest.fn(),
                },
                routed,
                reviewed.plan,
                journal
            )
        ).rejects.toThrow('not kept');
        expect(sign).not.toHaveBeenCalled();
        keepOwnPreimage.mockReset().mockResolvedValue(undefined);
    });

    it('hands the sheet’s lifetime to the leaf, so a closed sheet can cancel the device', async () => {
        const chain = chainOf({ proxies, balances: { [PHONE]: rich } });
        const reviewed = await planRoutedSignature(chain, request());
        if (!reviewed.ok) throw new Error('no plan');
        const sign = jest.fn(async () => '0xsigned');
        const signing = { signal: new AbortController().signal, isCurrent: () => true };
        await signRoutedStage(
            {
                chain,
                scope: SCOPE,
                accountCanSign: async () => undefined,
                reserveNonce: async () => undefined,
                releaseNonce: async () => undefined,
                buildPayload: async (_signer: string, method: TransactionMethod) =>
                    payloadFor(encode(method)),
                signAsLeaf: sign,
                hashExtrinsic: () => '0xhash',
                pending: async () => [],
                headBlockNumber: async () => 120,
                accountInView: () => ss58(TARGET),
                record: async () => undefined,
                remove: async () => undefined,
                submit: async () => undefined,
            },
            request(),
            reviewed.plan,
            journal,
            signing
        );
        expect(sign).toHaveBeenCalledWith(
            { leaf: reviewed.plan.leaf.id, target: ss58(TARGET) },
            expect.anything(),
            signing
        );
    });
});

describe('planRoutedSignature: the guards say whose and until when', () => {
    /** The delegate in view executes its mature announcement of the real's call, by the phone. */
    const executeAnnounced = async (swap: boolean) => {
        // The account in view is the delegate, reached by the phone; the real is off the route.
        const chain = chainOf({
            proxies: {
                [MIDDLE]: [{ delegate: PHONE, type: 'Any' }],
                [TARGET]: [{ delegate: MIDDLE, type: 'Any', delay: 10 }],
            },
            balances: { [PHONE]: rich, [MIDDLE]: rich },
        });
        const reader = await chain.pinnedStateReader(BLOCK);
        const original = reader.getStorageBatch;
        const swapKey = coldkeySwapKeys.announcement(hexToU8a(TARGET));
        // The delegate's announcement, mature: only a swap on the real could stand in the way.
        const announcedKey = storage.key('Proxy', 'Announcements', ss58(MIDDLE));
        const announced = builder
            .buildStorage('Proxy', 'Announcements')
            .value.enc([
                [{ real: ss58(TARGET), call_hash: Binary.fromHex(hashOf(addStake)), height: 1 }],
                104_000_000n,
            ]) as unknown as string;
        (reader as { getStorageBatch: PinnedStateReader['getStorageBatch'] }).getStorageBatch =
            async keys => {
                const values = await original(keys);
                if (swap && values.has(swapKey)) values.set(swapKey, '0x01');
                if (values.has(announcedKey)) values.set(announcedKey, announced);
                return values;
            };
        const result = await planRoutedSignature(
            chain,
            request({
                target: ss58(MIDDLE),
                intent: {
                    moduleName: 'Proxy',
                    callName: 'proxy_announced',
                    args: {
                        delegate: MIDDLE,
                        real: TARGET,
                        force_proxy_type: null,
                        call: addStake,
                    },
                },
                wallets: [row(MIDDLE, 'viewonly'), row(PHONE, 'created')],
                existing: {
                    kind: 'announced',
                    real: TARGET,
                    delegate: MIDDLE,
                    callHash: hashOf(addStake),
                },
            })
        );
        return result;
    };

    it('an account with its own key runs an announcement whose call acts through a proxy', async () => {
        // MIDDLE (a key here) is the real; COSIGNER announced, for it, a call that acts for
        // TARGET through MIDDLE's own Any relation — judged by TARGET's proxy list, read too.
        const inner: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy',
            args: { real: TARGET, force_proxy_type: 'Any', call: addStake },
        };
        const chain = chainOf({
            proxies: {
                [MIDDLE]: [{ delegate: COSIGNER, type: 'Any', delay: 10 }],
                [TARGET]: [{ delegate: MIDDLE, type: 'Any' }],
            },
            balances: { [MIDDLE]: rich },
        });
        const reader = await chain.pinnedStateReader(BLOCK);
        const original = reader.getStorageBatch;
        const announcedKey = storage.key('Proxy', 'Announcements', ss58(COSIGNER));
        const announced = builder
            .buildStorage('Proxy', 'Announcements')
            .value.enc([
                [{ real: ss58(MIDDLE), call_hash: Binary.fromHex(hashOf(inner)), height: 1 }],
                104_000_000n,
            ]) as unknown as string;
        (reader as { getStorageBatch: PinnedStateReader['getStorageBatch'] }).getStorageBatch =
            async keys => {
                const values = await original(keys);
                if (values.has(announcedKey)) values.set(announcedKey, announced);
                return values;
            };
        const result = await planRoutedSignature(
            chain,
            request({
                target: ss58(MIDDLE),
                intent: {
                    moduleName: 'Proxy',
                    callName: 'proxy_announced',
                    args: {
                        delegate: COSIGNER,
                        real: MIDDLE,
                        force_proxy_type: 'Any',
                        call: inner,
                    },
                },
                wallets: [row(MIDDLE, 'created')],
                existing: {
                    kind: 'announced',
                    real: MIDDLE,
                    delegate: COSIGNER,
                    callHash: hashOf(inner),
                },
            })
        );
        // Its own key signs: a direct step the chain lets run, not a refusal for unread state.
        expect(result).toMatchObject({ ok: false, refusal: { kind: 'direct' } });
        if (result.ok || result.refusal.kind !== 'direct') throw new Error('not direct');
        expect(result.refusal.block).toBeUndefined();
    });

    it('a delegate executes its mature announcement of the real’s call', async () => {
        const result = await executeAnnounced(false);
        if (!result.ok) throw new Error(JSON.stringify(result.refusal));
        expect(result.plan.leaf.address).toBe(ss58(PHONE));
    });

    it('a coldkey swap on the real of an announcement executed names that real', async () => {
        expect(await executeAnnounced(true)).toMatchObject({
            ok: false,
            refusal: {
                kind: 'guard',
                guard: { kind: 'coldkey-swap', account: TARGET, state: 'announced' },
            },
        });
    });

    it('a coldkey swap on the leaf names the leaf and the swap', async () => {
        const chain = chainOf({
            proxies: { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] },
            balances: { [PHONE]: rich },
        });
        const reader = await chain.pinnedStateReader(BLOCK);
        const original = reader.getStorageBatch;
        const announcementKey = coldkeySwapKeys.announcement(hexToU8a(PHONE));
        (reader as { getStorageBatch: PinnedStateReader['getStorageBatch'] }).getStorageBatch =
            async keys => {
                const values = await original(keys);
                if (values.has(announcementKey)) values.set(announcementKey, '0x01');
                return values;
            };
        const result = await planRoutedSignature(chain, request());
        expect(result).toMatchObject({
            ok: false,
            refusal: {
                kind: 'guard',
                guard: { kind: 'coldkey-swap', account: PHONE, state: 'announced' },
            },
        });
        if (result.ok || result.refusal.kind !== 'guard') throw new Error('no guard');
        expect(routedGuardSentence(result.refusal.guard, () => 'Phone key')).toMatch(
            /^Phone key has a coldkey swap announced/
        );
    });

    it('a root lock on the leaf, a swap announced under it or not, is refused as the lock', async () => {
        const disputeKey = coldkeySwapKeys.dispute(hexToU8a(PHONE));
        const announcementKey = coldkeySwapKeys.announcement(hexToU8a(PHONE));
        for (const announced of [false, true]) {
            const chain = chainOf({
                proxies: { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] },
                balances: { [PHONE]: rich },
            });
            const reader = await chain.pinnedStateReader(BLOCK);
            const original = reader.getStorageBatch;
            (reader as { getStorageBatch: PinnedStateReader['getStorageBatch'] }).getStorageBatch =
                async keys => {
                    const values = await original(keys);
                    if (values.has(disputeKey)) values.set(disputeKey, '0x00000000');
                    if (announced && values.has(announcementKey)) {
                        values.set(announcementKey, '0x01');
                    }
                    return values;
                };
            const result = await planRoutedSignature(chain, request());
            expect(result).toMatchObject({
                ok: false,
                refusal: {
                    kind: 'guard',
                    guard: { kind: 'coldkey-swap', account: PHONE, state: 'locked' },
                },
            });
            if (result.ok || result.refusal.kind !== 'guard') throw new Error('no guard');
            expect(routedGuardSentence(result.refusal.guard, () => 'Phone key')).toBe(
                'Phone key has a recovery lock on its coldkey, and the chain refuses almost every action from it until it moves to another coldkey or the lock is lifted.'
            );
        }
    });

    it('says how long safe mode lasts, counted from the block it was read on', () => {
        // 300 blocks of 12 s: an hour; at its end, it is leaving.
        expect(
            routedGuardSentence({ kind: 'safe-mode', untilBlock: 400, atBlock: 100 }, () => 'x')
        ).toBe(
            'The chain is in safe mode for another 1 h. Actions through a proxy wait until then.'
        );
        expect(
            routedGuardSentence({ kind: 'safe-mode', untilBlock: 100, atBlock: 120 }, () => 'x')
        ).toBe('The chain is leaving safe mode. Try again in a moment.');
    });
});

describe('findCreatedPure: an uncertain create_pure, settled from its own era', () => {
    // A pure our Testnet run created on Testnet 479 (relay.md account, Any, index 0).
    const PURE = '5FVZEiUuLZaLDDqzSnF3EAYVEkEGwk6uzcDVVGVPNpKdZHg6';
    const SPAWNER = '5Dcdnzwe316d2tnReWmta1PuiQMeyDJUvrRYnZoMCVtNUbr6';
    const validity = { firstValidBlock: 8_224_690, lastValidBlock: 8_224_753 };
    const typeIndex = (name: string) => (name === 'Any' ? 0 : null);
    const expected = { spawner: SPAWNER, proxyType: 'Any', index: 0 };
    const input = {
        extrinsicHash: '0xpure',
        signedValidity: validity,
        expected,
        steps: [],
        proxyTypeIndexOf: typeIndex,
    };
    const chainAt = (finalized: number, outcome: object, events: object[] = []) => ({
        getFinalizedBlockHash: jest.fn(async () => BLOCK),
        getBlockNumberForHash: jest.fn(async () => finalized),
        findExtrinsicInRange: jest.fn(async () => outcome as never),
        getExtrinsicEvents: jest.fn(async () => events as never),
    });
    const included = {
        status: 'included' as const,
        dispatchSuccess: true as const,
        blockNumber: 8_224_697,
        blockHash: BLOCK,
        extrinsicIndex: 6,
    };
    const created = (data: string[]) => [
        { section: 'proxy', method: 'PureCreated', data },
        { section: 'system', method: 'ExtrinsicSuccess', data: [] },
    ];

    it('reads the pure and the five values that made it, checked by derivation', async () => {
        const chain = chainAt(9_000_000, included, created([PURE, SPAWNER, 'Any', '0']));
        await expect(findCreatedPure(chain, input)).resolves.toEqual({
            status: 'created',
            pure: publicKeyOf(PURE),
            spawner: publicKeyOf(SPAWNER),
            proxyType: 'Any',
            index: 0,
            height: 8_224_697,
            extIndex: 6,
        });
        expect(chain.findExtrinsicInRange).toHaveBeenCalledWith('0xpure', 8_224_690, 8_224_753);
    });

    it('walks no further than the finalized head, and says absent only past the era', async () => {
        const walking = chainAt(8_224_700, { status: 'absent' });
        await expect(findCreatedPure(walking, input)).resolves.toEqual({ status: 'unknown' });
        expect(walking.findExtrinsicInRange).toHaveBeenCalledWith('0xpure', 8_224_690, 8_224_700);
        const ended = chainAt(8_224_753, { status: 'absent' });
        await expect(findCreatedPure(ended, input)).resolves.toEqual({ status: 'absent' });
        const early = chainAt(8_224_600, { status: 'absent' });
        await expect(findCreatedPure(early, input)).resolves.toEqual({ status: 'unknown' });
        expect(early.findExtrinsicInRange).not.toHaveBeenCalled();
    });

    it('takes only the PureCreated for the spawner, type and index signed', async () => {
        const chain = chainAt(9_000_000, included, [
            {
                section: 'proxy',
                method: 'PureCreated',
                data: [ss58(STRANGER), ss58(STRANGER), 'Any', '0'],
            },
            { section: 'proxy', method: 'PureCreated', data: [PURE, SPAWNER, 'Any', '0'] },
        ]);
        await expect(findCreatedPure(chain, input)).resolves.toMatchObject({
            status: 'created',
            pure: publicKeyOf(PURE),
        });
        // A pure of another index is another creation's (a batch may make several): not this one.
        const other = chainAt(9_000_000, included, created([PURE, SPAWNER, 'Any', '1']));
        await expect(findCreatedPure(other, input)).resolves.toEqual({
            status: 'refused',
            message: 'It ran without creating the pure.',
        });
        // The spawner made none at all: a fact, and a retry is safe.
        const none = chainAt(9_000_000, included, [
            { section: 'system', method: 'ExtrinsicSuccess', data: [] },
        ]);
        await expect(findCreatedPure(none, input)).resolves.toEqual({
            status: 'refused',
            message: 'It ran without creating the pure.',
        });
        // A creation it cannot read is never "none made": a retry would make a second pure.
        const unreadable = chainAt(9_000_000, included, created(['garbled', SPAWNER, 'Any', '0']));
        await expect(findCreatedPure(unreadable, input)).rejects.toThrow('could not be read');
    });

    it('refuses an event whose pure does not derive from where it landed', async () => {
        const chain = chainAt(9_000_000, included, created([ss58(STRANGER), SPAWNER, 'Any', '0']));
        await expect(findCreatedPure(chain, input)).rejects.toThrow('could not be read');
    });

    it('stops at the operation its own events opened, and waits there from its block', async () => {
        const route = ['proxy', 'multisig-open'] as const;
        const multisig = publicKeyOf(STRANGER);
        const callHash = `0x${'ab'.repeat(32)}`;
        const steps = [{ kind: 'multisig' as const, multisig, callHash }];
        const opened = chainAt(9_000_000, { ...included, routedEffect: 'opened' }, [
            {
                section: 'multisig',
                method: 'NewMultisig',
                data: [SPAWNER, ss58(STRANGER), callHash],
            },
        ]);
        await expect(findCreatedPure(opened, { ...input, route, steps })).resolves.toEqual({
            status: 'waiting',
            wait: { kind: 'multisig', multisig, callHash, when: { height: 8_224_697, index: 6 } },
            ahead: [],
            height: 8_224_697,
        });
        expect(opened.findExtrinsicInRange).toHaveBeenCalledWith(
            '0xpure',
            8_224_690,
            8_224_753,
            route
        );
        // Its events name another operation: this one went nowhere it was asked to.
        const elsewhere = chainAt(9_000_000, { ...included, routedEffect: 'opened' }, [
            { section: 'multisig', method: 'NewMultisig', data: [SPAWNER, PURE, callHash] },
        ]);
        await expect(findCreatedPure(elsewhere, { ...input, route, steps })).resolves.toEqual({
            status: 'refused',
            message: 'It ran without creating the pure.',
        });
    });

    it('unknown and refused are said as such, and say no pure was made', async () => {
        await expect(
            findCreatedPure(chainAt(9_000_000, { status: 'unknown' }), input)
        ).resolves.toEqual({ status: 'unknown' });
        await expect(
            findCreatedPure(
                chainAt(9_000_000, {
                    status: 'included',
                    dispatchSuccess: false,
                    message: 'Not enough balance',
                    blockNumber: 1,
                    blockHash: BLOCK,
                    extrinsicIndex: 0,
                }),
                input
            )
        ).resolves.toEqual({ status: 'refused', message: 'Not enough balance' });
    });
});

describe('acting on an open multisig operation', () => {
    const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
    const wallets = [
        row(multisig, 'viewonly', {
            signer: {
                v: 1,
                kind: 'multisig',
                signatories: [ss58(PHONE), ss58(COSIGNER)],
                threshold: 2,
            },
        }),
        row(PHONE, 'created'),
    ];
    // Opened by COSIGNER at {1, 1}, approved by it alone (`chainOf`'s pending call).
    const chain = () =>
        chainOf({
            balances: { [PHONE]: rich },
            pendingCall: { multisig, callHash: hashOf(addStake) },
        });
    const at = (height: number) => ({ height, index: 1 });

    it('executes it once this signatory’s approval meets the threshold', async () => {
        const planned = await planRoutedSignature(
            chain(),
            request({
                target: ss58(multisig),
                wallets,
                existing: {
                    kind: 'multisig-execute',
                    multisig,
                    callHash: hashOf(addStake),
                    timepoint: at(1),
                    maxWeight: { ref_time: '1000', proof_size: '10' },
                },
            })
        );
        if (!planned.ok) throw new Error(JSON.stringify(planned.refusal));
        expect(planned.plan.route.stages.map(stage => stage.kind)).toEqual(['submit']);
        // Executing an open operation opens nothing: no multisig deposit, nothing kept.
        expect(planned.plan.costs.lines.map(line => line.kind)).not.toContain('multisig-deposit');
        expect(planned.plan.preimages).toEqual([]);
    });

    it('reads the operation on the plan’s block and says why a step cannot be taken', async () => {
        const plan = (existing: RoutedRequest['existing']) =>
            planRoutedSignature(chain(), request({ target: ss58(multisig), wallets, existing }));
        const base = { multisig, callHash: hashOf(addStake), callKnown: true };
        expect(await plan({ kind: 'multisig-approve', ...base, timepoint: at(2) })).toMatchObject({
            ok: false,
            refusal: { kind: 'operation', reason: 'moved' },
        });
        expect(await plan({ kind: 'multisig-cancel', ...base, timepoint: at(1) })).toMatchObject({
            ok: false,
            refusal: { kind: 'operation', reason: 'not-depositor' },
        });
        expect(
            await plan({
                kind: 'multisig-approve',
                ...base,
                callHash: hashOf({
                    moduleName: 'System',
                    callName: 'remark',
                    args: { remark: '0x01' },
                }),
                callKnown: false,
                timepoint: at(1),
            })
        ).toMatchObject({ ok: false, refusal: { kind: 'operation', reason: 'gone' } });
        const approved = await plan({ kind: 'multisig-approve', ...base, timepoint: at(1) });
        if (!approved.ok) throw new Error(JSON.stringify(approved.refusal));
        expect(approved.plan.route.stages[0].kind).toBe('approve-multisig');
    });
});

describe('an open operation with two of its signatories on this phone', () => {
    it('takes each step through the signatory the pallet lets take it', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
        const wallets = [
            row(multisig, 'viewonly', {
                signer: {
                    v: 1,
                    kind: 'multisig',
                    signatories: [ss58(PHONE), ss58(COSIGNER)],
                    threshold: 2,
                },
            }),
            row(PHONE, 'created'),
            row(COSIGNER, 'created'),
        ];
        // Opened and approved by COSIGNER, who holds its deposit.
        const chain = chainOf({
            balances: { [PHONE]: rich, [COSIGNER]: rich },
            pendingCall: { multisig, callHash: hashOf(addStake) },
        });
        const base = { multisig, callHash: hashOf(addStake), timepoint: { height: 1, index: 1 } };
        const signatoryOf = async (existing: RoutedRequest['existing']) => {
            const planned = await planRoutedSignature(
                chain,
                request({ target: ss58(multisig), wallets, existing })
            );
            if (!planned.ok) throw new Error(JSON.stringify(planned.refusal));
            const hop = planned.plan.route.hops[0];
            return hop.kind === 'multisig' ? hop.signatory : null;
        };
        expect(
            await signatoryOf({
                kind: 'multisig-execute',
                ...base,
                maxWeight: { ref_time: '1000', proof_size: '10' },
            })
        ).toBe(PHONE);
        expect(await signatoryOf({ kind: 'multisig-cancel', ...base, callKnown: false })).toBe(
            COSIGNER
        );
        expect(await signatoryOf({ kind: 'multisig-approve', ...base, callKnown: true })).toBe(
            PHONE
        );
    });

    it('an offer that pinned whose approval is cast is never signed around', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
        const wallets = [
            row(multisig, 'viewonly', {
                signer: {
                    v: 1,
                    kind: 'multisig',
                    signatories: [ss58(PHONE), ss58(COSIGNER)],
                    threshold: 2,
                },
            }),
            row(PHONE, 'created'),
            row(COSIGNER, 'created'),
        ];
        // Nobody has approved yet: both signatories are able, so only the pin decides.
        const chain = chainOf({
            balances: { [PHONE]: rich, [COSIGNER]: rich },
            pendingCall: { multisig, callHash: hashOf(addStake), approvals: [] },
        });
        const existing = {
            kind: 'multisig-approve' as const,
            multisig,
            callHash: hashOf(addStake),
            timepoint: { height: 1, index: 1 },
            callKnown: true,
        };
        const pin = (signatory: PublicKeyHex) => (candidate: ResolvedRoute) => {
            const hop = candidate.hops[0];
            return hop?.kind === 'multisig' && publicKeyOf(hop.signatory) === signatory;
        };
        for (const signatory of [PHONE, COSIGNER]) {
            const planned = await planRoutedSignature(
                chain,
                request({ target: ss58(multisig), wallets, existing, allows: pin(signatory) })
            );
            if (!planned.ok) throw new Error(JSON.stringify(planned.refusal));
            const hop = planned.plan.route.hops[0];
            expect(hop.kind === 'multisig' ? hop.signatory : null).toBe(signatory);
        }
    });
});

describe('existingOperationRefusal: the pallet’s own rules (frame/multisig 656-722)', () => {
    const A = key('op a');
    const B = key('op b');
    const C = key('op c');
    const operation = (approvals: string[], depositor = A) => ({
        callHash: '0x01',
        when: { height: 7, index: 2 },
        depositRao: 1n,
        depositor,
        approvals,
    });
    const step = (kind: 'multisig-approve' | 'multisig-cancel') => ({
        kind,
        multisig: key('op multisig'),
        callHash: '0x01',
        timepoint: { height: 7, index: 2 },
        callKnown: false,
    });
    const execute = {
        kind: 'multisig-execute' as const,
        multisig: key('op multisig'),
        callHash: '0x01',
        timepoint: { height: 7, index: 2 },
        maxWeight: { ref_time: '1', proof_size: '1' },
    };
    const judge = (
        s: Parameters<typeof existingOperationRefusal>[0]['step'],
        approvals: string[],
        signatory: string,
        threshold = 3
    ) =>
        existingOperationRefusal({
            step: s,
            operation: operation(approvals),
            signatory,
            threshold,
        });

    it('an approval: only one not yet given, while short of the threshold', () => {
        expect(judge(step('multisig-approve'), [A], B)).toBeNull();
        expect(judge(step('multisig-approve'), [A, B], B)).toBe('already-approved');
        expect(judge(step('multisig-approve'), [A, B, C], key('op d'), 3)).toBe('already-approved');
    });

    it('an execution: the threshold met, this signatory counted when its vote is still due', () => {
        expect(judge(execute, [A, B], C)).toBeNull();
        expect(judge(execute, [A, B], B)).toBe('not-enough-approvals');
        expect(judge(execute, [A], C)).toBe('not-enough-approvals');
        expect(judge(execute, [A, B, C], A)).toBeNull();
    });

    it('a cancellation: the depositor only; any step: the operation there, at its timepoint', () => {
        expect(judge(step('multisig-cancel'), [A], A)).toBeNull();
        expect(judge(step('multisig-cancel'), [A, B], B)).toBe('not-depositor');
        expect(
            existingOperationRefusal({
                step: step('multisig-approve'),
                operation: undefined,
                signatory: B,
                threshold: 3,
            })
        ).toBe('gone');
        expect(
            existingOperationRefusal({
                step: { ...step('multisig-approve'), timepoint: { height: 7, index: 3 } },
                operation: operation([A]),
                signatory: B,
                threshold: 3,
            })
        ).toBe('moved');
    });
});

describe('a routed swap in its shield envelope', () => {
    const proxies = { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] };
    const RELAY = key('routed relay');

    it("prices the leaf's own wrapper around its proxy call, and checks the leaf can pay both", async () => {
        const seen: [string, TransactionMethod][] = [];
        const chain = chainOf({
            proxies,
            balances: { [PHONE]: rich },
            wrapperFee: (signer, method) => {
                seen.push([signer, method]);
                return 400_000n;
            },
        });
        const result = await planRoutedSignature(chain, request({ envelope: { kind: 'direct' } }));
        if (!result.ok) throw new Error(JSON.stringify(result.refusal));
        expect(result.plan.envelope).toEqual({
            kind: 'direct',
            signer: ss58(PHONE),
            feeRao: 400_000n,
        });
        // The wrapper goes around the route's own call — never inside it.
        expect(seen).toEqual([[ss58(PHONE), result.plan.route.stages[0].method]]);
        expect(result.plan.costs.lines).toContainEqual(
            expect.objectContaining({
                account: PHONE,
                kind: 'envelope-fee',
                stage: 0,
                rao: 400_000n,
            })
        );
        // Enough for the fee, not for the wrapper too: refused, with what each would pay.
        const ed = readProxyConstants(storage).existentialDeposit;
        const short = await planRoutedSignature(
            chainOf({ proxies, balances: { [PHONE]: ed + 1_200_000n } }),
            request({ envelope: { kind: 'direct' } })
        );
        expect(short).toMatchObject({
            ok: false,
            refusal: { kind: 'costs', blocks: [{ kind: 'shortfall', account: PHONE }] },
        });
        if (short.ok || short.refusal.kind !== 'costs') throw new Error('not costs');
        expect(short.refusal.costs?.byAccount.get(PHONE)?.need).toBe(1_400_000n);
    });

    it("charges a personal relay's wrapper to the relay, read on the same block", async () => {
        const result = await planRoutedSignature(
            chainOf({ proxies, balances: { [PHONE]: rich, [RELAY]: rich } }),
            request({ envelope: { kind: 'personal', relay: ss58(RELAY) } })
        );
        if (!result.ok) throw new Error(JSON.stringify(result.refusal));
        expect(result.plan.envelope).toMatchObject({ kind: 'personal', signer: ss58(RELAY) });
        expect(result.plan.costs.byAccount.get(RELAY)?.need).toBe(400_000n);
        const broke = await planRoutedSignature(
            chainOf({ proxies, balances: { [PHONE]: rich } }),
            request({ envelope: { kind: 'personal', relay: ss58(RELAY) } })
        );
        expect(broke).toMatchObject({ ok: false, refusal: { kind: 'costs' } });
    });

    it('a relay that is the leaf itself is the leaf’s own wrapper', async () => {
        const result = await planRoutedSignature(
            chainOf({ proxies, balances: { [PHONE]: rich } }),
            request({ envelope: { kind: 'personal', relay: ss58(PHONE) } })
        );
        if (!result.ok) throw new Error(JSON.stringify(result.refusal));
        expect(result.plan.envelope).toMatchObject({ kind: 'direct', signer: ss58(PHONE) });
    });

    it('goes plain through a route that waits, and says its wrapper could not be weighed', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
        const wallets = [
            row(multisig, 'viewonly', {
                signer: {
                    v: 1,
                    kind: 'multisig',
                    signatories: [ss58(PHONE), ss58(COSIGNER)],
                    threshold: 2,
                },
            }),
            row(PHONE, 'created'),
        ];
        const opened = await planRoutedSignature(
            chainOf({ balances: { [PHONE]: rich } }),
            request({ target: ss58(multisig), wallets, envelope: { kind: 'direct' } })
        );
        if (!opened.ok) throw new Error(JSON.stringify(opened.refusal));
        expect(opened.plan.envelope).toBeNull();
        expect(
            await planRoutedSignature(
                chainOf({ proxies, balances: { [PHONE]: rich }, wrapperFee: () => null }),
                request({ envelope: { kind: 'direct' } })
            )
        ).toMatchObject({ ok: false, refusal: { kind: 'fee-unknown', stage: 0 } });
    });

    it('goes plain through a Ledger leaf', async () => {
        const ledger = row(PHONE, 'ledger', {
            ledger: {
                version: 1,
                protocol: 'generic',
                app: LEDGER_APP_NAME,
                cryptoType: 'ed25519',
                ss58Prefix: 42,
                accountIndex: 0,
                addressOffset: 0,
                derivationPath: buildLedgerDerivationPath(0, 0),
                publicKey: PHONE,
                deviceId: 'device-1',
            },
        });
        const result = await planRoutedSignature(
            chainOf({ proxies, balances: { [PHONE]: rich } }),
            request({ wallets: [row(TARGET, 'viewonly'), ledger], envelope: { kind: 'direct' } })
        );
        if (!result.ok) throw new Error(JSON.stringify(result.refusal));
        expect(result.plan.envelope).toBeNull();
    });

    it('reads as changed when the wrapper is now dearer or signed by another', async () => {
        const reviewed = await planRoutedSignature(
            chainOf({ proxies, balances: { [PHONE]: rich } }),
            request({ envelope: { kind: 'direct' } })
        );
        if (!reviewed.ok) throw new Error('no plan');
        expect(
            await confirmRoutedPlan(
                chainOf({ proxies, balances: { [PHONE]: rich }, wrapperFee: () => 400_001n }),
                request({ envelope: { kind: 'direct' } }),
                reviewed.plan
            )
        ).toMatchObject({ ok: false, refusal: { kind: 'conditions-changed' } });
        expect(
            await confirmRoutedPlan(
                chainOf({ proxies, balances: { [PHONE]: rich } }),
                request(),
                reviewed.plan
            )
        ).toMatchObject({ ok: false, refusal: { kind: 'conditions-changed' } });
        expect(
            await confirmRoutedPlan(
                chainOf({ proxies, balances: { [PHONE]: rich }, wrapperFee: () => 399_999n }),
                request({ envelope: { kind: 'direct' } }),
                reviewed.plan
            )
        ).toMatchObject({ ok: true });
    });
});

describe('holdRoutedStage: a route held for a signature made elsewhere', () => {
    const proxies = { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] };
    const SCOPE = { genesisHash: GENESIS } as never;
    const depsFor = (
        chain: RoutedSigningChain,
        extra: Partial<Parameters<typeof holdRoutedStage>[0]> = {}
    ) => ({
        chain,
        scope: SCOPE,
        accountCanSign: async () => undefined,
        accountInView: () => ss58(TARGET),
        pending: async () => [],
        headBlockNumber: async () => 120,
        ...extra,
    });
    afterEach(() => isNetworkCacheScopeActive.mockReset().mockReturnValue(true));

    it('holds the leaf and the target until released, and only then lets another hold', async () => {
        const chain = chainOf({ proxies, balances: { [PHONE]: rich } });
        const reviewed = await planRoutedSignature(chain, request());
        if (!reviewed.ok) throw new Error('no plan');
        const held = await holdRoutedStage(depsFor(chain), request(), reviewed.plan);
        if (!held.ok) throw new Error(JSON.stringify(held.refusal));
        expect(await holdRoutedStage(depsFor(chain), request(), reviewed.plan)).toMatchObject({
            ok: false,
            refusal: { kind: 'in-flight' },
        });
        held.release();
        held.release();
        const again = await holdRoutedStage(depsFor(chain), request(), reviewed.plan);
        expect(again.ok).toBe(true);
        if (again.ok) again.release();
    });

    it('lets go of everything it took when it refuses or fails on the way', async () => {
        const chain = chainOf({ proxies, balances: { [PHONE]: rich } });
        const reviewed = await planRoutedSignature(chain, request());
        if (!reviewed.ok) throw new Error('no plan');
        await expect(
            holdRoutedStage(
                depsFor(chain, {
                    accountCanSign: async () => {
                        throw new Error('settling');
                    },
                }),
                request(),
                reviewed.plan
            )
        ).rejects.toThrow('settling');
        expect(
            await holdRoutedStage(
                depsFor(chainOf({ proxies, balances: { [PHONE]: 1_000n } })),
                request(),
                reviewed.plan
            )
        ).toMatchObject({ ok: false, refusal: { kind: 'costs' } });
        expect(
            await holdRoutedStage(
                depsFor(chain, { accountInView: () => null }),
                request(),
                reviewed.plan
            )
        ).toMatchObject({ ok: false, refusal: { kind: 'conditions-changed' } });
        const after = await holdRoutedStage(depsFor(chain), request(), reviewed.plan);
        expect(after.ok).toBe(true);
        if (after.ok) after.release();
    });
});

describe('a route held while its target signed for itself', () => {
    it('waits on an unsettled transaction the target signed with its own key', async () => {
        const chain = chainOf({
            proxies: { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] },
            balances: { [PHONE]: rich },
        });
        const reviewed = await planRoutedSignature(chain, request());
        if (!reviewed.ok) throw new Error('no plan');
        const own: PendingTransaction = {
            id: '0xown',
            kind: 'swap',
            address: ss58(TARGET),
            extrinsicHash: '0xown',
            wrapperHash: '0xwrapper',
            shielded: true,
            blockNumberAtSubmit: 110,
            submittedAt: 1,
            summary: {
                operation: 'stake',
                sourceLabel: 'a',
                destLabel: 'b',
                amountRao: '1',
                outputRao: null,
            },
        };
        const deps = (pending: PendingTransaction[], targetBooked = false) => ({
            chain,
            scope: { genesisHash: GENESIS } as never,
            accountCanSign: async (address: string) => {
                if (targetBooked && address === ss58(TARGET)) throw new Error('target settling');
            },
            accountInView: () => ss58(TARGET),
            pending: async () => pending,
            headBlockNumber: async () => 120,
        });
        expect(await holdRoutedStage(deps([own]), request(), reviewed.plan)).toMatchObject({
            ok: false,
            refusal: { kind: 'in-flight' },
        });
        await expect(holdRoutedStage(deps([], true), request(), reviewed.plan)).rejects.toThrow(
            'target settling'
        );
        const free = await holdRoutedStage(deps([]), request(), reviewed.plan);
        expect(free.ok).toBe(true);
        if (free.ok) free.release();
    });

    it('leaves to the resume pass a transaction of the target it cannot bound', async () => {
        const chain = chainOf({
            proxies: { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] },
            balances: { [PHONE]: rich },
        });
        const reviewed = await planRoutedSignature(chain, request());
        if (!reviewed.ok) throw new Error('no plan');
        // A legacy send with no signed era: nothing says when it stops being able to land.
        const legacy = {
            id: '0xlegacy',
            kind: 'send' as const,
            address: ss58(TARGET),
            extrinsicHash: '0xlegacy',
            blockNumberAtSubmit: 110,
            submittedAt: 1,
            summary: {
                operation: 'transfer',
                sourceLabel: 'a',
                destLabel: 'b',
                amountRao: '1',
                outputRao: null,
            },
        };
        const held = await holdRoutedStage(
            {
                chain,
                scope: { genesisHash: GENESIS } as never,
                accountCanSign: async () => undefined,
                accountInView: () => ss58(TARGET),
                pending: async () => [legacy],
                headBlockNumber: async () => 120,
            },
            request(),
            reviewed.plan
        );
        expect(held.ok).toBe(true);
        if (held.ok) held.release();
    });
});

describe('a route’s amount limit, for a transfer’s MAX', () => {
    const transfer = (value: string): TransactionMethod => ({
        moduleName: 'Balances',
        callName: 'transfer_keep_alive',
        args: { dest: STRANGER, value },
    });

    it('is SmallTransfer’s strict limit on its route, and none through a broad type', async () => {
        const small = await planRoutedSignature(
            chainOf({
                proxies: { [TARGET]: [{ delegate: PHONE, type: 'SmallTransfer' }] },
                balances: { [PHONE]: rich, [TARGET]: rich },
            }),
            request({ intent: transfer('1000'), intentSpendRao: 1_000n })
        );
        if (!small.ok) throw new Error(JSON.stringify(small.refusal));
        expect(small.plan.amountLimitRao).toBe(500_000_000n);
        const broad = await planRoutedSignature(
            chainOf({
                proxies: { [TARGET]: [{ delegate: PHONE, type: 'Transfer' }] },
                balances: { [PHONE]: rich, [TARGET]: rich },
            }),
            request({ intent: transfer('1000'), intentSpendRao: 1_000n })
        );
        if (!broad.ok) throw new Error(JSON.stringify(broad.refusal));
        expect(broad.plan.amountLimitRao).toBeNull();
    });
});

describe('a flow’s own rule over the routes it takes', () => {
    it('returns the diagnostic fold even when no chain reaches a local key', async () => {
        const PHONE2 = `0x${'fe'.repeat(32)}`;
        const result = await planRoutedSignature(
            chainOf({ proxies: { [TARGET]: [{ delegate: PHONE2, type: 'Any' }] } }),
            request()
        );
        expect(result).toMatchObject({
            ok: false,
            refusal: { kind: 'resolve', refusal: 'no-route' },
            routes: [],
            fold: {
                account: TARGET,
                edges: [expect.objectContaining({ account: PHONE2, kind: 'dead-end' })],
            },
        });
    });

    it('takes as default the first route the chain lets sign and the flow allows', async () => {
        const chain = chainOf({
            proxies: {
                [TARGET]: [
                    { delegate: PHONE, type: 'Staking' },
                    { delegate: PHONE, type: 'Any' },
                ],
            },
            balances: { [PHONE]: rich },
        });
        const plain = await planRoutedSignature(chain, request());
        if (!plain.ok) throw new Error(JSON.stringify(plain.refusal));
        const narrow = plain.plan.route.hops[0];
        expect(narrow.kind === 'proxy' && narrow.proxyType).toBe('Staking');
        const ruled = await planRoutedSignature(
            chain,
            request({
                allows: route =>
                    !route.hops.some(hop => hop.kind === 'proxy' && hop.proxyType === 'Staking'),
            })
        );
        if (!ruled.ok) throw new Error(JSON.stringify(ruled.refusal));
        const taken = ruled.plan.route.hops[0];
        expect(taken.kind === 'proxy' && taken.proxyType).toBe('Any');
        // An explicit route still obeys the host's signatory/flow restriction.
        const picked = await planRoutedSignature(
            chain,
            request({ allows: () => false, chosen: plain.plan.route.hops })
        );
        expect(picked).toMatchObject({ ok: false, refusal: { kind: 'chosen-gone' } });
    });
});

describe('signRoutedForSite: a site’s transaction, signed through a route for the site to send', () => {
    const proxies = { [TARGET]: [{ delegate: PHONE, type: 'Staking' }] };
    const journal = {
        kind: 'site' as const,
        summary: {
            operation: 'site',
            sourceLabel: 'target',
            destLabel: 'Add stake from app.tao.app',
            amountRao: null,
            outputRao: null,
        },
    };
    afterEach(() => isNetworkCacheScopeActive.mockReset().mockReturnValue(true));

    async function run(
        options: {
            actsFor?: string | null;
            /** Whom it acts for once the leaf has signed (the session may have changed). */
            actsForAfter?: string | null;
            failRecord?: boolean;
            wallets?: StoredWallet[];
            onSign?: () => void;
            tamper?: boolean;
            siteSpec?: number;
            siteTx?: number;
            eraPeriod?: number;
            /** What each "does the site still wait" answers, in turn. */
            waits?: boolean[];
        } = {}
    ) {
        const chain = chainOf({ proxies, balances: { [PHONE]: rich } });
        const reviewed = await planRoutedSignature(
            chain,
            request(options.wallets ? { wallets: options.wallets } : {})
        );
        if (!reviewed.ok) throw new Error('no plan');
        const order: string[] = [];
        const eras: (number | undefined)[] = [];
        let signedAlready = false;
        keepOwnPreimage.mockReset().mockImplementation(async () => undefined);
        const result = await signRoutedForSite(
            {
                chain,
                scope: { genesisHash: GENESIS } as never,
                accountCanSign: async () => {
                    order.push('can-sign');
                },
                accountInView: () =>
                    signedAlready && options.actsForAfter !== undefined
                        ? options.actsForAfter
                        : options.actsFor === undefined
                          ? ss58(TARGET)
                          : options.actsFor,
                pending: async () => [],
                headBlockNumber: async () => 120,
                reserveNonce: async () => {
                    order.push('book');
                },
                releaseNonce: async () => {
                    order.push('release');
                },
                buildPayload: async (_signer, method, _profile, eraPeriod) => {
                    eras.push(eraPeriod);
                    return {
                        address: ss58(PHONE),
                        blockHash: BLOCK,
                        blockNumber: '0x64',
                        era: '0x4502',
                        genesisHash: GENESIS,
                        method: options.tamper ? encode(addStake) : encode(method),
                        nonce: '0x05',
                        specVersion: '0x01df',
                        tip: '0x00',
                        transactionVersion: '0x01',
                        signedExtensions: [],
                        version: 4,
                        withSignedTransaction: true,
                    } as never;
                },
                hashExtrinsic: () => '0xsite',
                record: async () => {
                    order.push('record');
                    if (options.failRecord) throw new Error('journal full');
                },
                signForSite: async () => {
                    order.push('sign');
                    signedAlready = true;
                    options.onSign?.();
                    return { signature: '0xsig', signedExtrinsic: '0xsigned' };
                },
                stillWaiting: async () => options.waits?.shift() ?? true,
            },
            request(options.wallets ? { wallets: options.wallets } : {}),
            reviewed.plan,
            journal,
            {
                specVersion: options.siteSpec ?? 479,
                transactionVersion: options.siteTx ?? 1,
                eraPeriod: options.eraPeriod,
            }
        ).catch(error => error as Error);
        return { result, order, eras };
    }

    it('signs, books and journals before anything is handed back — and sends nothing', async () => {
        const { result, order } = await run();
        expect(order).toEqual(['can-sign', 'can-sign', 'sign', 'book', 'record']);
        if (result instanceof Error || !result.ok) throw new Error('not signed');
        expect(result).toMatchObject({ signature: '0xsig', signedExtrinsic: '0xsigned' });
        expect(result.entry).toMatchObject({
            kind: 'site',
            address: ss58(PHONE),
            extrinsicHash: '0xsite',
            bookedNonce: 5,
            route: { target: TARGET, leaf: PHONE, stage: 'submit', layers: ['proxy'] },
        });
    });

    it('a Ledger leaf answers a site like any other leaf', async () => {
        const wallets = [
            row(TARGET, 'viewonly'),
            row(PHONE, 'ledger', {
                ledger: {
                    version: 1,
                    protocol: 'generic',
                    app: LEDGER_APP_NAME,
                    cryptoType: 'ed25519',
                    ss58Prefix: 42,
                    accountIndex: 0,
                    addressOffset: 0,
                    derivationPath: buildLedgerDerivationPath(0, 0),
                    publicKey: PHONE,
                    deviceId: 'device-1',
                },
            }),
        ];
        const { result, order } = await run({ wallets });
        if (result instanceof Error || !result.ok) throw new Error('not signed');
        expect(result.plan.profile).toBe('ledger');
        expect(result).toMatchObject({ signature: '0xsig', signedExtrinsic: '0xsigned' });
        expect(order).toEqual(['can-sign', 'can-sign', 'sign', 'book', 'record']);
    });

    it('acts only for the account the request names while its session grants it', async () => {
        const { result, order } = await run({ actsFor: null });
        expect(result).toMatchObject({ ok: false, refusal: { kind: 'conditions-changed' } });
        expect(order).toEqual([]);
    });

    it('lets the booking go when the journal could not be written: nothing was given', async () => {
        const { result, order } = await run({ failRecord: true });
        expect(result).toBeInstanceOf(Error);
        expect(order).toEqual(['can-sign', 'can-sign', 'sign', 'book', 'record', 'release']);
    });

    it('gives nothing when the network changed while the leaf signed: no booking, no entry', async () => {
        const { result, order } = await run({
            onSign: () => isNetworkCacheScopeActive.mockReturnValue(false),
        });
        expect((result as Error).message).toMatch(/network changed/);
        expect(order).toEqual(['can-sign', 'can-sign', 'sign']);
    });

    it('gives nothing once the session stopped granting the account during the Face ID', async () => {
        const { result, order } = await run({ actsForAfter: null });
        expect((result as Error).message).toMatch(/no longer has this account/);
        expect(order).toEqual(['can-sign', 'can-sign', 'sign']);
    });

    it('never signs bytes other than the stage judged', async () => {
        const { result, order } = await run({ tamper: true });
        expect((result as Error).message).toMatch(/not the one that was checked/);
        expect(order).toEqual(['can-sign', 'can-sign']);
    });

    it('signs no route that waits for a site', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([PHONE, COSIGNER], 2));
        const wallets = [
            row(multisig, 'viewonly', {
                signer: {
                    v: 1,
                    kind: 'multisig',
                    signatories: [ss58(PHONE), ss58(COSIGNER)],
                    threshold: 2,
                },
            }),
            row(PHONE, 'created'),
        ];
        const chain = chainOf({ balances: { [PHONE]: rich } });
        const reviewed = await planRoutedSignature(
            chain,
            request({ target: ss58(multisig), wallets })
        );
        if (!reviewed.ok) throw new Error('no plan');
        const signForSite = jest.fn();
        await expect(
            signRoutedForSite(
                {
                    chain,
                    scope: { genesisHash: GENESIS } as never,
                    accountCanSign: async () => undefined,
                    accountInView: () => ss58(multisig),
                    pending: async () => [],
                    headBlockNumber: async () => 120,
                    reserveNonce: async () => undefined,
                    releaseNonce: async () => undefined,
                    buildPayload: async () => ({}) as never,
                    hashExtrinsic: () => '0x',
                    record: async () => undefined,
                    signForSite,
                    stillWaiting: async () => true,
                },
                request({ target: ss58(multisig), wallets }),
                reviewed.plan,
                journal,
                { specVersion: 479, transactionVersion: 1 }
            )
        ).rejects.toThrow('cannot sign for a site');
        expect(signForSite).not.toHaveBeenCalled();
    });

    it('signs nothing for a site whose call was built for another runtime', async () => {
        const { result, order } = await run({ siteSpec: 478 });
        expect((result as Error).message).toMatch(/runtime changed/);
        expect(order).toEqual(['can-sign', 'can-sign']);
    });

    it('asks no Face ID of a site that stopped waiting, and books nothing for one that left during it', async () => {
        const before = await run({ waits: [false] });
        expect((before.result as Error).message).toMatch(/stopped waiting/);
        expect(before.order).not.toContain('sign');
        const during = await run({ waits: [true, false] });
        expect((during.result as Error).message).toMatch(/stopped waiting/);
        expect(during.order).toContain('sign');
        expect(during.order).not.toContain('book');
        expect(during.order).not.toContain('record');
    });

    it('builds the leaf’s payload with the era the site asked for', async () => {
        const { eras } = await run({ eraPeriod: 32 });
        expect(eras).toEqual([32]);
    });

    it('signs nothing for a site whose call was built for another transaction version', async () => {
        const { result, order } = await run({ siteTx: 2 });
        expect((result as Error).message).toMatch(/runtime changed/);
        expect(order).not.toContain('sign');
        expect(order).not.toContain('book');
    });
});
