import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import { Binary, decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import {
    openWithdrawal,
    offerGroups,
    delayedVetoRefusal,
    delayedVetoSentence,
    announcementActions,
    announcementClearers,
    announcementOffers,
    collectablePreimages,
    reviewOutlivedRuntime,
    weightStillFits,
    itemMove,
    orderPendingItems,
    orderPendingSections,
    type ItemMove,
    itemBadge,
    itemLine,
    itemMark,
    itemSigners,
    announcedBy,
    itemDangers,
    itemFacts,
    operationExecuteLabel,
    itemSubject,
    itemTitle,
    placePendingItems,
    pendingTotals,
    itemStatusLine,
    relationDelayWords,
    operationActions,
    operationSignatoryOffers,
    pendingAccountsOf,
    signsForRow,
    readPendingViews,
    keepsWatch,
    chosenWay,
    matureWays,
    relationsByType,
    firstAccentAction,
    resolveCallData,
    isOwnAnnouncement,
    ownAnnouncements,
    type PendingAnnouncementItem,
    type PendingItem,
    type PendingView,
    type PendingOperationItem,
    announcementWaitFacts,
    announcingDelay,
    announcingDelayWords,
    checkOffer,
    offerAccess,
    pendingAccess,
    pendingKindOf,
    pendingPartiesOf,
    planCanSign,
} from '../pending-center';
import { CHECKING_ON_CHAIN } from '../pending-transactions';
import type { CounterpartRole } from '../call-summary';
import type { CallStructure } from '../subtensor-call-decoder';
import { publicKeyOf, type PinnedStateReader, type PublicKeyHex } from '../proxy-relations';
import { createSubtensorStorageCodec } from '../subtensor-storage-codec';
import { deriveMultisigAddress } from '../wallet-recovery';
import { key, ss58 } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

/** Everything pending for one account: `readPendingViews` for it alone. */
async function readPendingView(
    reader: PinnedStateReader,
    input: {
        readonly account: string;
        readonly multisig?: Parameters<typeof readPendingViews>[1][number]['multisig'];
        readonly retired?: (proxyType: string) => boolean;
    }
): Promise<PendingView> {
    const reads = await readPendingViews(
        reader,
        [{ address: input.account, ...(input.multisig ? { multisig: input.multisig } : {}) }],
        input.retired
    );
    return reads.views.get(publicKeyOf(input.account))!;
}

const metadata = subtensorMetadata479();
const storage = createSubtensorStorageCodec(metadata);
const builder = getDynamicBuilder(getLookupFn(unifyMetadata(decAnyMetadata(metadata))));

const ME = key('pending me');
const REAL = key('pending real');
const WATCHER = key('pending watcher');
const SLOW = key('pending slow');
const A = key('pending a');
const B = key('pending b');
const HASH_1 = `0x${'11'.repeat(32)}`;
const HASH_2 = `0x${'22'.repeat(32)}`;
const HASH_3 = `0x${'33'.repeat(32)}`;

function readerOf(input: {
    proxies?: Record<PublicKeyHex, { delegate: PublicKeyHex; delay: number }[]>;
    announcements?: Record<
        PublicKeyHex,
        { real: PublicKeyHex; callHash: string; height: number }[]
    >;
    operations?: { multisig: PublicKeyHex; callHash: string; approvals: PublicKeyHex[] }[];
    blockNumber?: number;
}): PinnedStateReader {
    const values = new Map<string, string>();
    for (const [real, relations] of Object.entries(input.proxies ?? {})) {
        values.set(
            storage.key('Proxy', 'Proxies', ss58(real)),
            builder.buildStorage('Proxy', 'Proxies').value.enc([
                relations.map(relation => ({
                    delegate: ss58(relation.delegate),
                    proxy_type: { type: 'Any', value: undefined },
                    delay: relation.delay,
                })),
                93_000_000n,
            ]) as unknown as string
        );
    }
    for (const [delegate, list] of Object.entries(input.announcements ?? {})) {
        values.set(
            storage.key('Proxy', 'Announcements', ss58(delegate)),
            builder.buildStorage('Proxy', 'Announcements').value.enc([
                list.map(entry => ({
                    real: ss58(entry.real),
                    call_hash: Binary.fromHex(entry.callHash),
                    height: entry.height,
                })),
                5_000_000n,
            ]) as unknown as string
        );
    }
    for (const operation of input.operations ?? []) {
        values.set(
            storage.key(
                'Multisig',
                'Multisigs',
                ss58(operation.multisig),
                Binary.fromHex(operation.callHash)
            ),
            builder.buildStorage('Multisig', 'Multisigs').value.enc({
                when: { height: 7, index: 2 },
                deposit: 196_000_000n,
                depositor: ss58(operation.approvals[0]),
                approvals: operation.approvals.map(ss58),
            }) as unknown as string
        );
    }
    return {
        genesisHash: `0x${'2f'.repeat(32)}`,
        blockHash: `0x${'cd'.repeat(32)}`,
        blockNumber: input.blockNumber ?? 1_000,
        specVersion: 479,
        storage,
        getStorageBatch: async keys =>
            new Map(keys.map(entry => [entry, values.get(entry) ?? null])),
        getKeysPaged: async (prefix, count, start) =>
            [...values.keys()]
                .filter(entry => entry.startsWith(prefix) && entry > start)
                .sort()
                .slice(0, count),
    };
}

describe('what is read again on a clock', () => {
    const read = (proxies: Record<PublicKeyHex, { delegate: PublicKeyHex; delay: number }[]>) =>
        readPendingView(readerOf({ proxies }), { account: ss58(ME) });

    it('nothing, for an account whose proxies have no delay and nothing waiting', async () => {
        const view = await read({ [ME]: [{ delegate: WATCHER, delay: 0 }] });
        expect(view.watched).toBe(false);
        expect(keepsWatch([view])).toBe(false);
    });

    it('an account a delayed proxy of its own can announce against', async () => {
        const view = await read({ [ME]: [{ delegate: WATCHER, delay: 1 }] });
        expect(view.watched).toBe(true);
        expect(keepsWatch([view])).toBe(true);
    });

    it('keeps its own proxies with the view, for what the account is a proxy for', async () => {
        const view = await read({ [ME]: [{ delegate: WATCHER, delay: 1 }] });
        expect(view.relations.map(relation => [relation.delegate, relation.delay])).toEqual([
            [WATCHER, 1],
        ]);
    });

    it('a multisig, though nothing is open on it', async () => {
        const view = await readPendingView(readerOf({}), {
            account: ss58(ME),
            multisig: { signatories: [ss58(REAL), ss58(WATCHER)], threshold: 2 },
        });
        expect(view.items).toEqual([]);
        expect(view.watched).toBe(true);
    });

    it('whatever waits, though nothing more can come', async () => {
        // ME announced as REAL's delegate; REAL is not read here, so ME is not watched.
        const view = await readPendingView(
            readerOf({
                proxies: { [REAL]: [{ delegate: ME, delay: 5 }] },
                announcements: { [ME]: [{ real: REAL, callHash: HASH_1, height: 900 }] },
            }),
            { account: ss58(ME) }
        );
        expect(view.watched).toBe(false);
        expect(keepsWatch([view])).toBe(true);
    });
});

describe('what waits for the account in view, on one block', () => {
    it('its announcements as a delegate, and its proxies’ against it, each with when it runs', async () => {
        const view = await readPendingView(
            readerOf({
                proxies: {
                    // ME's own proxies: WATCHER may announce against it, delayed.
                    [ME]: [
                        { delegate: WATCHER, delay: 300 },
                        { delegate: WATCHER, delay: 100 },
                    ],
                    // REAL's proxies: ME, delayed.
                    [REAL]: [{ delegate: ME, delay: 50 }],
                },
                announcements: {
                    [ME]: [
                        { real: REAL, callHash: HASH_1, height: 900 },
                        // A real whose relation is gone: it can never run.
                        { real: SLOW, callHash: HASH_3, height: 900 },
                    ],
                    [WATCHER]: [
                        { real: ME, callHash: HASH_2, height: 950 },
                        { real: REAL, callHash: HASH_3, height: 950 },
                    ],
                },
            }),
            { account: ss58(ME) }
        );
        expect(view.blockNumber).toBe(1_000);
        expect(view.announcementDepositRao).toBe(5_000_000n);
        expect(
            view.items.map(item =>
                item.kind === 'announcement' ? [item.direction, item.callHash, item.maturity] : null
            )
        ).toEqual([
            ['outgoing', HASH_1, 950],
            ['outgoing', HASH_3, Infinity],
            // Against ME only, through the relation the pallet finds: the first Any one (300).
            ['incoming', HASH_2, 1_250],
        ]);
    });

    it('a retired type runs nothing: such announcements can never run, and are still shown', async () => {
        const view = await readPendingView(
            readerOf({
                proxies: {
                    [ME]: [{ delegate: WATCHER, delay: 100 }],
                    [REAL]: [{ delegate: ME, delay: 50 }],
                },
                announcements: {
                    [ME]: [{ real: REAL, callHash: HASH_1, height: 900 }],
                    [WATCHER]: [{ real: ME, callHash: HASH_2, height: 950 }],
                },
            }),
            { account: ss58(ME), retired: type => type === 'Any' }
        );
        expect(
            view.items.map(item =>
                item.kind === 'announcement' ? [item.direction, item.maturity, item.ways] : null
            )
        ).toEqual([
            ['outgoing', Infinity, []],
            // Still there to reject.
            ['incoming', Infinity, []],
        ]);
    });

    it('a multisig held here: its open operations, with its definition', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([A, B], 2));
        const view = await readPendingView(
            readerOf({ operations: [{ multisig, callHash: HASH_1, approvals: [A] }] }),
            { account: ss58(multisig), multisig: { signatories: [ss58(A), ss58(B)], threshold: 2 } }
        );
        expect(view.items).toEqual([
            {
                kind: 'multisig-op',
                multisig,
                operation: {
                    callHash: HASH_1,
                    when: { height: 7, index: 2 },
                    depositRao: 196_000_000n,
                    depositor: A,
                    approvals: [A],
                },
                threshold: 2,
                signatories: [A, B],
            },
        ]);
    });
});

describe('what this phone can do about it', () => {
    const operation = (approvals: PublicKeyHex[]): PendingOperationItem => ({
        kind: 'multisig-op',
        multisig: key('pending ms'),
        operation: {
            callHash: HASH_1,
            when: { height: 7, index: 2 },
            depositRao: 1n,
            depositor: A,
            approvals,
        },
        threshold: 2,
        signatories: [A, B],
    });

    it('approve, execute and cancel by the signatories that sign here', () => {
        const here =
            (...keys: PublicKeyHex[]) =>
            (signatory: PublicKeyHex) =>
                keys.includes(signatory);
        expect(
            operationActions(operation([A]), {
                signsHere: here(B),
                callKnown: true,
                shareOnly: false,
            })
        ).toEqual({ approve: B, execute: B, cancel: null, shareOnly: false });
        // The call unknown: approval by hash only, never execution.
        expect(
            operationActions(operation([A]), {
                signsHere: here(A, B),
                callKnown: false,
                shareOnly: true,
            })
        ).toEqual({ approve: B, execute: null, cancel: A, shareOnly: true });
        // Nobody here: nothing to do.
        expect(
            operationActions(operation([A]), {
                signsHere: () => false,
                callKnown: true,
                shareOnly: false,
            })
        ).toEqual({ approve: null, execute: null, cancel: null, shareOnly: false });
    });

    it('offers each eligible action per signatory signing here, execution first and cancels last', () => {
        const here =
            (...keys: PublicKeyHex[]) =>
            (signatory: PublicKeyHex) =>
                keys.includes(signatory);
        // A already approved and deposited: B may run it or approve without running it;
        // A may only cancel. Execution stands first and the cancel last.
        expect(
            operationSignatoryOffers(operation([A]), { signsHere: here(A, B), callKnown: true })
        ).toEqual([
            { action: 'execute', signatory: B },
            { action: 'approve', signatory: B },
            { action: 'cancel', signatory: A },
        ]);
        // The call unknown: approval by hash only, never execution; the depositor still cancels.
        expect(
            operationSignatoryOffers(operation([A]), { signsHere: here(A, B), callKnown: false })
        ).toEqual([
            { action: 'approve', signatory: B },
            { action: 'cancel', signatory: A },
        ]);
        // Before the last missing signature, only an approval is possible.
        const twoOfThree = { ...operation([A]), signatories: [A, B, ME] };
        expect(
            operationSignatoryOffers(
                { ...twoOfThree, threshold: 3 },
                { signsHere: here(A, B), callKnown: true }
            )
        ).toEqual([
            { action: 'approve', signatory: B },
            { action: 'cancel', signatory: A },
        ]);
        // Threshold met: every local signatory may execute, including one who already approved;
        // neither an approved signer nor an unsigned one is offered a redundant approval.
        const ready = {
            ...twoOfThree,
            operation: { ...twoOfThree.operation, approvals: [A, B] },
        };
        expect(
            operationSignatoryOffers(ready, { signsHere: here(A, B, ME), callKnown: true })
        ).toEqual([
            { action: 'execute', signatory: A },
            { action: 'execute', signatory: B },
            { action: 'execute', signatory: ME },
            { action: 'cancel', signatory: A },
        ]);
        expect(
            operationSignatoryOffers(ready, { signsHere: here(A, B, ME), callKnown: false })
        ).toEqual([{ action: 'cancel', signatory: A }]);
        // A non-depositor cannot cancel, and an approved signer cannot approve again.
        expect(
            operationSignatoryOffers(operation([A]), { signsHere: here(A), callKnown: false })
        ).toEqual([{ action: 'cancel', signatory: A }]);
        expect(
            operationSignatoryOffers(operation([A]), { signsHere: here(B), callKnown: true })
        ).toEqual([
            { action: 'execute', signatory: B },
            { action: 'approve', signatory: B },
        ]);
        // Nobody here: nothing to do.
        expect(
            operationSignatoryOffers(operation([A]), { signsHere: () => false, callKnown: true })
        ).toEqual([]);
    });

    it('an announcement: executed once mature with its call, withdrawn, vetoed, or an alarm', () => {
        const outgoing: PendingAnnouncementItem = {
            kind: 'announcement',
            direction: 'outgoing',
            real: REAL,
            delegate: ME,
            callHash: HASH_1,
            height: 900,
            maturity: 950,
            ways: [{ proxyType: 'Any', delay: 0 }],
        };
        expect(
            announcementActions(outgoing, { blockNumber: 949, callKnown: true, ours: true })
        ).toEqual({
            execute: false,
            withdraw: true,
            reject: false,
            unexpected: false,
            fromElsewhere: false,
        });
        expect(
            announcementActions(outgoing, { blockNumber: 950, callKnown: true, ours: true }).execute
        ).toBe(true);
        expect(
            announcementActions(outgoing, { blockNumber: 950, callKnown: false, ours: false })
        ).toEqual({
            execute: false,
            withdraw: true,
            reject: false,
            unexpected: true,
            fromElsewhere: false,
        });
        expect(
            announcementActions(
                { ...outgoing, direction: 'incoming' },
                { blockNumber: 2_000, callKnown: true, ours: false }
            )
        ).toEqual({
            execute: true,
            withdraw: false,
            reject: true,
            unexpected: false,
            fromElsewhere: true,
        });
        // As the chain allows, anyone runs a mature one: the real too, from here or not.
        expect(
            announcementActions(
                { ...outgoing, direction: 'incoming' },
                { blockNumber: 2_000, callKnown: true, ours: true }
            )
        ).toEqual({
            execute: true,
            withdraw: false,
            reject: true,
            unexpected: false,
            fromElsewhere: false,
        });
        expect(
            announcementActions(
                { ...outgoing, direction: 'incoming' },
                { blockNumber: 2_000, callKnown: false, ours: false }
            ).execute
        ).toBe(false);
        expect(
            announcementActions(
                { ...outgoing, direction: 'incoming' },
                { blockNumber: 949, callKnown: true, ours: true }
            ).execute
        ).toBe(false);
    });
});

describe('which announcements this phone made', () => {
    const delegate = key('own delegate');
    const other = key('own other delegate');
    const real = key('own real');
    const second = key('own second real');
    const HASH = `0x${'5a'.repeat(32)}`;

    it('only for that very delegate, real and call — never the call alone', () => {
        const ours = ownAnnouncements([{ kind: 'announcement', callHash: HASH, delegate, real }]);
        expect(isOwnAnnouncement(ours, { delegate, real, callHash: HASH })).toBe(true);
        // Another delegate announcing the same bytes against the same real: someone else's —
        // the repeat payment the (!) and the veto exist for.
        expect(isOwnAnnouncement(ours, { delegate: other, real, callHash: HASH })).toBe(false);
        // The same delegate and bytes against another real: not this one.
        expect(isOwnAnnouncement(ours, { delegate, real: second, callHash: HASH })).toBe(false);
        // Spelled in capitals, still the same announcement.
        expect(
            isOwnAnnouncement(ours, {
                delegate: delegate.toUpperCase().replace('0X', '0x'),
                real,
                callHash: HASH.toUpperCase().replace('0X', '0x'),
            })
        ).toBe(true);
    });

    it('one delegate announcing against two reals holds two marks', () => {
        const ours = ownAnnouncements([
            { kind: 'announcement', callHash: HASH, delegate, real },
            { kind: 'announcement', callHash: HASH, delegate, real: second },
        ]);
        expect(ours.size).toBe(2);
        expect(isOwnAnnouncement(ours, { delegate, real: second, callHash: HASH })).toBe(true);
    });

    it('a mark of the older shapes proves nothing: not ours, an alarm rather than a silence', () => {
        const ours = ownAnnouncements([
            { kind: 'announcement', callHash: HASH },
            { kind: 'announcement', callHash: HASH, delegate },
            { kind: 'multisig', multisig: ss58(key('own multisig')), callHash: HASH },
        ]);
        expect(ours.size).toBe(0);
        expect(isOwnAnnouncement(ours, { delegate, real, callHash: HASH })).toBe(false);
    });
});

describe('what call data of ours may be let go', () => {
    const multisig = key('gc multisig');
    const delegate = key('gc delegate');
    const HASH_4 = `0x${'44'.repeat(32)}`;
    const own = [
        { kind: 'multisig' as const, multisig: ss58(multisig), callHash: HASH_1 },
        { kind: 'multisig' as const, multisig: ss58(multisig), callHash: HASH_2 },
        { kind: 'announcement' as const, callHash: HASH_3, delegate },
        // Kept without its delegate: nowhere to look for it, never let go.
        { kind: 'announcement' as const, callHash: HASH_4 },
    ];
    const open = (callHash: string) => ({
        callHash,
        when: { height: 1, index: 0 },
        depositRao: 1n,
        depositor: A,
        approvals: [A],
    });

    it('only what the chain no longer holds, read, with nothing routed still settling', () => {
        expect(
            collectablePreimages({
                own,
                operations: new Map([[multisig, [open(HASH_2)]]]),
                announcements: new Map([[delegate, new Set<string>()]]),
                announcedElsewhere: new Set<string>(),
                announcedByOperations: new Set<string>(),
                unsettledRouted: 0,
            })
        ).toEqual([own[0], own[2]]);
        // Gone from its delegate but pending under another, or announced to an account read:
        // one call's bytes serve both, and they stay.
        expect(
            collectablePreimages({
                own,
                operations: new Map([[multisig, [open(HASH_2)]]]),
                announcements: new Map([
                    [delegate, new Set<string>()],
                    [key('other delegate'), new Set([HASH_3])],
                ]),
                announcedElsewhere: new Set<string>(),
                announcedByOperations: new Set<string>(),
                unsettledRouted: 0,
            })
        ).toEqual([own[0]]);
        expect(
            collectablePreimages({
                own,
                operations: new Map([[multisig, [open(HASH_2)]]]),
                announcements: new Map([[delegate, new Set<string>()]]),
                announcedElsewhere: new Set([HASH_3]),
                announcedByOperations: new Set<string>(),
                unsettledRouted: 0,
            })
        ).toEqual([own[0]]);
        expect(
            collectablePreimages({
                own,
                operations: new Map([[multisig, []]]),
                announcements: new Map([[delegate, new Set([HASH_3])]]),
                announcedElsewhere: new Set<string>(),
                announcedByOperations: new Set<string>(),
                unsettledRouted: 0,
            })
        ).toEqual([own[0], own[1]]);
        // An announcement an open operation of this phone's still makes is kept.
        expect(
            collectablePreimages({
                own,
                operations: new Map([[multisig, []]]),
                announcements: new Map([[delegate, new Set<string>()]]),
                announcedElsewhere: new Set<string>(),
                announcedByOperations: new Set([HASH_3]),
                unsettledRouted: 0,
            })
        ).toEqual([own[0], own[1]]);
        // An open operation of this phone's not read: what it announces is not known, kept.
        expect(
            collectablePreimages({
                own,
                operations: new Map([[multisig, []]]),
                announcements: new Map([[delegate, new Set<string>()]]),
                announcedElsewhere: new Set<string>(),
                announcedByOperations: null,
                unsettledRouted: 0,
            })
        ).toEqual([own[0], own[1]]);
        // Not read is not gone: a multisig absent, its delegate absent.
        expect(
            collectablePreimages({
                own,
                operations: new Map(),
                announcements: new Map([[key('another delegate'), new Set<string>()]]),
                announcedElsewhere: new Set<string>(),
                announcedByOperations: new Set<string>(),
                unsettledRouted: 0,
            })
        ).toEqual([]);
        expect(
            collectablePreimages({
                own,
                operations: new Map([[multisig, []]]),
                announcements: new Map([[delegate, new Set<string>()]]),
                announcedElsewhere: new Set<string>(),
                announcedByOperations: new Set<string>(),
                unsettledRouted: 1,
            })
        ).toEqual([]);
    });
});

describe('the call behind an item, rung by rung', () => {
    const op: PendingOperationItem = {
        kind: 'multisig-op',
        multisig: key('ladder ms'),
        operation: {
            callHash: HASH_1,
            when: { height: 7, index: 2 },
            depositRao: 1n,
            depositor: A,
            approvals: [A],
        },
        threshold: 2,
        signatories: [A, B],
    };
    const announcement: PendingAnnouncementItem = {
        kind: 'announcement',
        direction: 'outgoing',
        real: REAL,
        delegate: ME,
        callHash: HASH_2,
        height: 1,
        maturity: 2,
        ways: [{ proxyType: 'Any', delay: 0 }],
    };

    it('kept here first; then the block the timepoint names, live then historical', async () => {
        const asked: string[] = [];
        const deps = (stored: string | null, live: unknown, history: unknown) => ({
            stored: async () => {
                asked.push('store');
                return stored;
            },
            opening: async () => {
                asked.push('live');
                return live as never;
            },
            historicalOpening: async () => {
                asked.push('history');
                return history as never;
            },
        });
        expect(await resolveCallData(op, deps('0xaa', null, null))).toEqual({
            status: 'known',
            callHex: '0xaa',
            source: 'store',
        });
        expect(asked).toEqual(['store']);
        asked.length = 0;
        expect(
            await resolveCallData(op, deps(null, null, { status: 'found', callHex: '0xbb' }))
        ).toEqual({ status: 'known', callHex: '0xbb', source: 'block' });
        expect(asked).toEqual(['store', 'live', 'history']);
        // The live node answered: the historical one is not asked.
        asked.length = 0;
        expect(await resolveCallData(op, deps(null, { status: 'share-only' }, null))).toEqual({
            status: 'share-only',
        });
        expect(asked).toEqual(['store', 'live']);
        expect(await resolveCallData(op, deps(null, { status: 'not-found' }, null))).toEqual({
            status: 'unknown',
        });
        // No node serves the opening block any more: said so, neutrally.
        expect(await resolveCallData(op, deps(null, null, null))).toEqual({
            status: 'unknown',
            blockUnserved: true,
        });
    });

    it('an announcement’s call is on no block: kept as its own, under its multisig delegate, or unknown', async () => {
        const asked: unknown[] = [];
        const deps = (stored: (ref: unknown) => string | null) => ({
            stored: async (ref: unknown) => {
                asked.push(ref);
                return stored(ref);
            },
            opening: async () => {
                throw new Error('never asked');
            },
        });
        expect(
            await resolveCallData(
                announcement,
                deps(() => '0xcc')
            )
        ).toMatchObject({
            status: 'known',
        });
        expect(asked).toEqual([{ kind: 'announcement', callHash: HASH_2 }]);
        // Kept under the delegate as a multisig's: where its opening kept it.
        asked.length = 0;
        expect(
            await resolveCallData(
                announcement,
                deps(ref => ((ref as { kind: string }).kind === 'multisig' ? '0xdd' : null))
            )
        ).toEqual({ status: 'known', callHex: '0xdd', source: 'store' });
        expect(asked).toEqual([
            { kind: 'announcement', callHash: HASH_2 },
            { kind: 'multisig', multisig: ss58(ME), callHash: HASH_2 },
        ]);
        expect(
            await resolveCallData(
                announcement,
                deps(() => null)
            )
        ).toEqual({
            status: 'unknown',
        });
    });
});

describe('an operation’s call looked for in its block', () => {
    const operation = {
        kind: 'multisig-op' as const,
        multisig: A,
        operation: {
            callHash: HASH_1,
            when: { height: 7, index: 2 },
            depositRao: 1n,
            depositor: A,
            approvals: [A],
        },
        threshold: 2,
        signatories: [A, B],
    };
    it('the node that keeps history is asked when the live one does not find it', async () => {
        const found = await resolveCallData(operation, {
            stored: async () => null,
            opening: async () => ({ status: 'not-found' }),
            historicalOpening: async () => ({ status: 'found', callHex: '0x0000' }),
        });
        expect(found).toEqual({ status: 'known', callHex: '0x0000', source: 'block' });
        const neither = await resolveCallData(operation, {
            stored: async () => null,
            opening: async () => ({ status: 'not-found' }),
            historicalOpening: async () => null,
        });
        expect(neither).toEqual({ status: 'unknown' });
    });
});

describe('what waits for every account on this phone, read together', () => {
    it('a view per account from one batch each; the operations and hashes collection needs', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([A, B], 2));
        const asked: string[][] = [];
        const reader = readerOf({
            proxies: { [ME]: [{ delegate: WATCHER, delay: 10 }] },
            announcements: {
                [ME]: [{ real: REAL, callHash: HASH_1, height: 1 }],
                [WATCHER]: [
                    { real: ME, callHash: HASH_2, height: 1 },
                    { real: REAL, callHash: HASH_3, height: 1 },
                ],
            },
            operations: [{ multisig, callHash: HASH_3, approvals: [A] }],
        });
        const counting = {
            ...reader,
            getStorageBatch: async (keys: readonly string[]) => {
                asked.push([...keys]);
                return reader.getStorageBatch(keys);
            },
        };
        const reads = await readPendingViews(counting, [
            { address: ss58(ME) },
            {
                address: ss58(multisig),
                multisig: { signatories: [ss58(A), ss58(B)], threshold: 2 },
            },
            { address: ss58(REAL) },
        ]);
        expect(reads.views.get(ME)!.items.map(item => item.kind)).toEqual([
            'announcement',
            'announcement',
        ]);
        expect(reads.views.get(multisig)!.items).toHaveLength(1);
        expect(reads.views.get(REAL)!.items).toEqual([]);
        expect([...reads.operations.keys()]).toEqual([multisig]);
        // Only what the accounts read hold as delegates: WATCHER is no account here.
        expect([...reads.announced]).toEqual([HASH_1]);
        // Every hash the read saw pending, WATCHER's among them: call data serving one is kept.
        expect([...reads.seenAnnounced].sort()).toEqual([HASH_1, HASH_2, HASH_3].sort());
        // The same view as one account alone reads.
        const alone = await readPendingView(reader, { account: ss58(ME) });
        expect({ ...reads.views.get(ME)!, readAt: 0 }).toEqual({ ...alone, readAt: 0 });
        // The proxy lists of all three in one batch — REAL, whose announcement ME made, among
        // them: never read again.
        const proxiesPrefix = storage.key('Proxy', 'Proxies').slice(0, 66);
        expect(
            asked.filter(batch => batch.some(entry => entry.startsWith(proxiesPrefix))).length
        ).toBe(1);
    });

    it('keeps call data an announcement of ours shares with one only another delegate holds', async () => {
        // ME announced HASH_2 once and holds it no more; WATCHER, no account here, holds the
        // same call against ME.
        const reads = await readPendingViews(
            readerOf({
                proxies: { [ME]: [{ delegate: WATCHER, delay: 10 }] },
                announcements: {
                    [ME]: [{ real: REAL, callHash: HASH_1, height: 1 }],
                    [WATCHER]: [{ real: ME, callHash: HASH_2, height: 1 }],
                },
            }),
            [{ address: ss58(ME) }]
        );
        const ours = [{ kind: 'announcement' as const, callHash: HASH_2, delegate: ss58(ME) }];
        const collect = (announcedElsewhere: ReadonlySet<string>) =>
            collectablePreimages({
                own: ours,
                operations: new Map(),
                announcements: new Map([[ME, new Set([HASH_1])]]),
                announcedElsewhere,
                announcedByOperations: new Set<string>(),
                unsettledRouted: 0,
            });
        expect(collect(reads.seenAnnounced)).toEqual([]);
        // What the accounts read hold themselves would have let it go.
        expect(collect(reads.announced)).toEqual(ours);
    });

    it('an announcement whose delegate and real are both here waits for each of them', async () => {
        const reads = await readPendingViews(
            readerOf({
                proxies: { [REAL]: [{ delegate: ME, delay: 0 }] },
                announcements: { [ME]: [{ real: REAL, callHash: HASH_1, height: 1 }] },
            }),
            [{ address: ss58(ME) }, { address: ss58(REAL) }]
        );
        const [made] = reads.views.get(ME)!.items;
        const [faced] = reads.views.get(REAL)!.items;
        expect(made).toMatchObject({ direction: 'outgoing', real: REAL, delegate: ME });
        expect(faced).toMatchObject({ direction: 'incoming', real: REAL, delegate: ME });
    });

    it('a watched row with a route proven to a key here is acted for', () => {
        const watched = { source: 'viewonly', address: ss58(REAL) } as never;
        expect(signsForRow(watched)).toBe(false);
        expect(signsForRow(watched, new Set([ss58(REAL)]))).toBe(true);
    });

    it('every row on this phone is read; one with neither a key nor a route is view only', () => {
        const accounts = pendingAccountsOf([
            { id: '1', label: 'Key', source: 'created', address: ss58(ME), createdAt: '' },
            { id: '2', label: 'Watched', source: 'viewonly', address: ss58(REAL), createdAt: '' },
        ] as never);
        expect(accounts).toEqual([
            { address: ss58(ME), viewOnly: false },
            { address: ss58(REAL), viewOnly: true },
        ]);
    });
});

describe('whose move an item is', () => {
    const base = { blockNumber: 50, viewOnly: false, callKnown: false, ours: true };
    const announced = (direction: 'outgoing' | 'incoming', maturity: number) => ({
        kind: 'announcement' as const,
        direction,
        real: REAL,
        delegate: ME,
        callHash: HASH_1,
        height: 1,
        maturity,
        ways: [{ proxyType: 'Any', delay: 0 }],
    });
    const operation = {
        kind: 'multisig-op' as const,
        multisig: A,
        operation: {
            callHash: HASH_1,
            when: { height: 1, index: 0 },
            depositRao: 1n,
            depositor: A,
            approvals: [A],
        },
        threshold: 2,
        signatories: [A, B],
    };

    it('an operation is yours to approve when a signatory that has not approved signs here', () => {
        expect(itemMove(operation, { ...base, signsHere: key => key === B })).toBe('yours');
        expect(itemMove(operation, { ...base, signsHere: key => key === A })).toBe('others');
    });

    it('an announcement: run, veto or withdraw is yours; else the clock, else others', () => {
        const signsHere = () => true;
        expect(itemMove(announced('outgoing', 40), { ...base, callKnown: true, signsHere })).toBe(
            'yours'
        );
        // Not announced from this phone: the veto, or the withdrawal, is the move.
        expect(itemMove(announced('incoming', 90), { ...base, ours: false, signsHere })).toBe(
            'yours'
        );
        expect(itemMove(announced('outgoing', 90), { ...base, ours: false, signsHere })).toBe(
            'yours'
        );
        expect(itemMove(announced('outgoing', 90), { ...base, signsHere })).toBe('time');
        // Mature, its call not here: no move to name.
        expect(itemMove(announced('outgoing', 40), { ...base, signsHere })).toBe('none');
        expect(itemMove(announced('incoming', 40), { ...base, viewOnly: true, signsHere })).toBe(
            'none'
        );
    });

    it('a veto or a run that would itself wait is not the move of a row that does not sign at once', () => {
        const signsHere = () => true;
        const waits = { ...base, atOnce: false, signsHere };
        expect(itemMove(announced('outgoing', 40), { ...waits, callKnown: true })).toBe('none');
        expect(itemMove(announced('incoming', 40), { ...waits, ours: false })).toBe('none');
        expect(itemMove(announced('incoming', 90), { ...waits, ours: false })).toBe('time');
        // An operation is not asked: only an announcement's move can wait on its own delay.
        expect(itemMove(operation, { ...base, atOnce: false, signsHere: key => key === B })).toBe(
            'yours'
        );
    });

    it('sections: a veto, then an alarm, then a move here, then waiting — never the account in view', () => {
        const section = (name: string, veto: boolean, alarm: boolean, moves: ItemMove[]) => ({
            name,
            veto,
            alarm,
            moves,
        });
        expect(
            orderPendingSections([
                section('waits', false, false, ['time']),
                section('move', false, false, ['others', 'yours']),
                section('alarm', false, true, ['yours']),
                section('waits too', false, false, ['others']),
                section('veto', true, true, ['yours']),
            ]).map(entry => entry.name)
        ).toEqual(['veto', 'alarm', 'move', 'waits', 'waits too']);
    });

    it('items: against it, then approvals, then its own', () => {
        const ordered = orderPendingItems([
            announced('outgoing', 40),
            operation,
            announced('incoming', 40),
        ]);
        expect(ordered.map(item => (item.kind === 'multisig-op' ? 'op' : item.direction))).toEqual([
            'incoming',
            'op',
            'outgoing',
        ]);
    });

    it('one view for both kinds: the badge, the mark and the line', () => {
        // An operation: what it asks for as its badge, its signatures as dots.
        expect(itemBadge(operation, 50, 50, false, 'others')).toEqual({
            label: 'WAITING',
            tone: 'warning',
        });
        expect(itemBadge(operation, 50, 50, false, 'yours')).toEqual({
            label: 'SIGN',
            tone: 'accent',
        });
        // Every signature in, it waits only on being run: READY, in green.
        expect(
            itemBadge(
                { ...operation, operation: { ...operation.operation, approvals: [A, ME] } },
                50,
                50,
                false,
                'yours'
            )
        ).toEqual({ label: 'READY', tone: 'success' });
        expect(itemMark(operation, 50, 50)).toEqual({ kind: 'dots', filled: 1, total: 2 });
        // An announcement made at block 1, mature at 41: waiting, half way at 21; ready from 41.
        expect(itemBadge(announced('incoming', 41), 21, 21, false)).toEqual({
            label: 'WAITING',
            tone: 'warning',
        });
        expect(itemMark(announced('incoming', 41), 21, 21)).toEqual({ kind: 'bar', fraction: 0.5 });
        expect(itemBadge(announced('incoming', 41), 41, 41, false)).toEqual({
            label: 'READY',
            tone: 'success',
        });
        // Ready: no bar — the badge says it.
        expect(itemMark(announced('incoming', 41), 41, 41)).toBeNull();
        // No delay: ready at once, no bar. No way left to run it: expired, and no bar.
        expect(itemMark(announced('incoming', 1), 1, 1)).toBeNull();
        expect(itemBadge(announced('incoming', Infinity), 50, 50, false)).toEqual({
            label: 'EXPIRED',
            tone: 'error',
        });
        expect(itemMark(announced('incoming', Infinity), 50, 50)).toBeNull();
        // Checking outranks everything, and says only that.
        expect(itemBadge(operation, 50, 50, true)).toEqual({ label: 'CHECKING', tone: 'accent' });
        // The line: an operation's signatures and its age (opened at block 1); an announcement's wait.
        // A row's line is short; the page's says the kind, the age, the wait with its time.
        const line = (item: PendingItem, block: number, full = false, checking = false) =>
            itemLine(item, { blockNumber: block, estimated: block, checking, full });
        expect(line(operation, 1)).toBe('1 of 2 signed');
        expect(line(operation, 1, true)).toBe('Opened just\u00A0now');
        expect(line(operation, 1 + 1_500, true)).toBe('Opened 5\u00A0h\u00A0ago');
        expect(line(operation, 21, false, true)).toBe(CHECKING_ON_CHAIN);
        expect(line(announced('incoming', 41), 21)).toBe('Can run in ~20 blocks');
        // How long it still waits is a fact of its own, not this line.
        expect(line(announced('incoming', 41), 21, true)).toBe('Announced 4\u00A0min\u00A0ago');
        expect(line(announced('incoming', Infinity), 21, true)).toBe(
            'Can no longer run · announced 4\u00A0min\u00A0ago'
        );
        expect(line(announced('incoming', 21), 21)).toBe('Can run now');
        // On the page a ready announcement says only how long it has waited.
        expect(line(announced('incoming', 21), 1 + 1_500, true)).toBe(
            'Announced 5\u00A0h\u00A0ago'
        );
        expect(line(announced('incoming', Infinity), 21)).toBe('Can no longer run');
    });

    it('a card names the one other account: where it goes, as whom, or the other side', () => {
        // Titles: a deferred call says what it does; a call held only by its hash says so.
        expect(itemTitle(announced('incoming', 41), undefined, undefined)).toBe('Announced call');
        expect(itemTitle(operation, undefined, undefined)).toBe('Call by hash');
        const leaf = (counterpart: { role: CounterpartRole; account: PublicKeyHex } | null) => ({
            root: A,
            container: 'single' as const,
            layered: false,
            leaves: [
                {
                    pallet: 'Balances',
                    call: 'transfer_keep_alive',
                    runsAs: REAL,
                    amount: null,
                    counterpart,
                    netuid: null,
                    deferred: null,
                    fallback: false,
                    described: true,
                },
            ],
            path: null,
            complete: true,
            bodyTrail: [],
            containerCalls: 1,
        });
        expect(itemSubject(operation, leaf({ role: 'to', account: ME }), A)).toEqual({
            word: 'to',
            account: ME,
        });
        expect(itemSubject(operation, leaf({ role: 'validator', account: ME }), A)).toEqual({
            word: 'with',
            account: ME,
        });
        expect(itemSubject(operation, leaf(null), A)).toEqual({ word: 'as', account: REAL });
        // The announcement calls' sides read their own words, never another role's.
        expect(itemSubject(operation, leaf({ role: 'real', account: ME }), A)).toEqual({
            word: 'as',
            account: ME,
        });
        expect(itemSubject(operation, leaf({ role: 'delegate', account: ME }), A)).toEqual({
            word: 'by',
            account: ME,
        });
        // The page's facts: where it goes first, then its own side; each account once.
        const staked = {
            ...leaf(null),
            leaves: [
                {
                    ...leaf(null).leaves[0],
                    counterpart: { role: 'validator' as const, account: ME },
                    netuid: 3,
                },
            ],
        };
        expect(itemFacts(operation, staked, A)).toEqual([
            { word: 'with', account: ME },
            { word: 'on', netuid: 3 },
            { word: 'as', account: REAL },
        ]);
        expect(itemFacts(operation, leaf({ role: 'to', account: REAL }), A)).toEqual([
            { word: 'to', account: REAL },
        ]);
        // The page names the account in view first, as "Account", and never twice.
        expect(itemFacts(operation, staked, REAL, true)).toEqual([
            { word: 'account', account: REAL },
            { word: 'with', account: ME },
            { word: 'on', netuid: 3 },
        ]);
        // An announcement's side stays whatever its calls: a batch names it too.
        expect(
            itemFacts(
                announced('incoming', 41),
                { ...leaf(null), container: 'batch_all', leaves: [] },
                REAL
            )
        ).toEqual([{ word: 'by', account: ME }]);
        // The account in view is never named again; nothing read, nothing named.
        expect(itemSubject(operation, leaf(null), REAL)).toBeNull();
        expect(itemSubject(operation, undefined, A)).toBeNull();
        // An announcement: the other side of it.
        expect(itemSubject(announced('incoming', 41), undefined, REAL)).toEqual({
            word: 'by',
            account: ME,
        });
        // An outgoing one: the real it acts as ("for" goes: an announced call runs as its real).
        expect(itemSubject(announced('outgoing', 41), undefined, ME)).toEqual({
            word: 'as',
            account: REAL,
        });
    });
});

describe('each action with the account it is signed as', () => {
    const item: PendingAnnouncementItem = {
        kind: 'announcement',
        direction: 'incoming',
        real: REAL,
        delegate: ME,
        callHash: HASH_1,
        height: 1,
        maturity: 40,
        ways: [{ proxyType: 'Any', delay: 0 }],
    };
    const offersOf = (
        input: Partial<{ real: string | null; delegate: string | null; row: string | null }>,
        ours = true,
        blockNumber = 50,
        delayed: readonly string[] = []
    ) =>
        announcementOffers(item, {
            blockNumber,
            callKnown: true,
            ours,
            real: input.real ?? null,
            delegate: input.delegate ?? null,
            row: input.row ?? null,
            atOnce: row => !delayed.includes(row),
        });

    it('offers its clearing actions in the one order the removal’s words name the first of', () => {
        for (const [real, delegate] of [
            ['Treasury', 'Robin'],
            ['Treasury', null],
            [null, 'Robin'],
            [null, null],
        ] as const) {
            const offered = offersOf({ real, delegate })
                .offers.map(offer => offer.action)
                .filter(action => action !== 'execute-announcement');
            expect(offered).toEqual(
                announcementClearers({ real: real !== null, delegate: delegate !== null })
            );
        }
        expect(announcementClearers({ real: true, delegate: true })).toEqual([
            'reject',
            'withdraw',
        ]);
    });

    it('both sides here: execute as the row, withdraw as the delegate, reject as the real', () => {
        expect(offersOf({ real: 'Treasury', delegate: 'Robin', row: 'Treasury' })).toEqual({
            offers: [
                { action: 'execute-announcement', as: 'Treasury' },
                { action: 'reject', as: 'Treasury' },
                { action: 'withdraw', as: 'Robin' },
            ],
            fromElsewhere: false,
            unexpected: false,
            quietRun: false,
        });
    });

    it('announced elsewhere against a real here: the veto first, its run beside it', () => {
        expect(offersOf({ real: 'Treasury', row: 'Treasury' }, false)).toEqual({
            offers: [
                { action: 'reject', as: 'Treasury' },
                { action: 'execute-announcement', as: 'Treasury' },
            ],
            fromElsewhere: true,
            unexpected: false,
            quietRun: true,
        });
    });

    it('the row signs for nothing: the other party still acts', () => {
        expect(offersOf({ delegate: 'Robin' }, true, 10).offers).toEqual([
            { action: 'withdraw', as: 'Robin' },
        ]);
    });

    it('a side reached only through a delayed proxy: neither its veto nor its run is offered', () => {
        // The real a pure behind a delayed proxy: a veto as it would itself wait. The delegate,
        // a key here, withdraws and runs it at once.
        expect(
            offersOf({ real: 'Pure', delegate: 'Robin', row: 'Pure' }, false, 50, ['Pure']).offers
        ).toEqual([
            { action: 'execute-announcement', as: 'Robin' },
            { action: 'withdraw', as: 'Robin' },
        ]);
    });

    it('a multisig delegate: its signatory here runs it, the multisig votes only on withdrawing it', () => {
        const offers = announcementOffers(item, {
            blockNumber: 50,
            callKnown: true,
            ours: true,
            real: null,
            delegate: 'Multisig',
            row: 'Multisig',
            atOnce: () => true,
            runsAlone: row => row !== 'Multisig',
            runners: ['Signatory'],
        }).offers;
        expect(offers).toEqual([
            { action: 'execute-announcement', as: 'Signatory' },
            { action: 'withdraw', as: 'Multisig' },
        ]);
    });

    it('no party here and not yet mature: nothing to do', () => {
        expect(offersOf({}, true, 10).offers).toEqual([]);
    });

    it('both here, not made here: the veto first, the run quiet, the delegate said used elsewhere', () => {
        expect(offersOf({ real: 'Treasury', delegate: 'Robin', row: 'Treasury' }, false)).toEqual({
            offers: [
                { action: 'reject', as: 'Treasury' },
                { action: 'execute-announcement', as: 'Treasury' },
                { action: 'withdraw', as: 'Robin' },
            ],
            fromElsewhere: true,
            unexpected: true,
            quietRun: true,
        });
    });

    it('the real only watched here, the delegate a key: the alarm stands whichever row is open', () => {
        const offered = offersOf({ delegate: 'Robin' }, false);
        expect(offered.unexpected).toBe(true);
        expect(offered.quietRun).toBe(true);
        // Run as the delegate, the one party that signs here; the withdrawal always last.
        expect(offered.offers).toEqual([
            { action: 'execute-announcement', as: 'Robin' },
            { action: 'withdraw', as: 'Robin' },
        ]);
    });
});

describe('where each item is listed', () => {
    const view = (account: PublicKeyHex, items: PendingItem[]): PendingView => ({
        genesisHash: '0x00',
        blockHash: '0x00',
        blockNumber: 50,
        readAt: 0,
        account,
        items,
        announcementDepositRao: 0n,
        watched: false,
        relations: [],
    });
    const announcement = (direction: 'outgoing' | 'incoming'): PendingItem => ({
        kind: 'announcement',
        direction,
        real: REAL,
        delegate: ME,
        callHash: HASH_1,
        height: 1,
        maturity: 40,
        ways: [{ proxyType: 'Any', delay: 0 }],
    });

    it('both sides here: once, under the real, as the real sees it', () => {
        const placed = placePendingItems([
            view(ME, [announcement('outgoing')]),
            view(REAL, [announcement('incoming')]),
        ]);
        expect(placed.get(ME)).toEqual([]);
        expect(placed.get(REAL)).toEqual([announcement('incoming')]);
    });

    it('the real here but not holding it in its view: under the delegate, never lost', () => {
        const placed = placePendingItems([view(ME, [announcement('outgoing')]), view(REAL, [])]);
        expect(placed.get(ME)).toEqual([announcement('outgoing')]);
        expect(placed.get(REAL)).toEqual([]);
    });

    it('the real not here: under the delegate that announced it', () => {
        const placed = placePendingItems([view(ME, [announcement('outgoing')])]);
        expect(placed.get(ME)).toEqual([announcement('outgoing')]);
    });

    it('an operation under its multisig, once', () => {
        const op: PendingItem = {
            kind: 'multisig-op',
            multisig: B,
            operation: {
                callHash: HASH_2,
                when: { height: 1, index: 0 },
                depositRao: 1n,
                depositor: A,
                approvals: [A],
            },
            threshold: 2,
            signatories: [A, B],
        };
        const placed = placePendingItems([view(A, [op]), view(B, [op])]);
        expect(placed.get(B)).toEqual([op]);
        expect(placed.get(A)).toEqual([]);
    });
});

describe('what waits, counted as the extension counts its badge', () => {
    const view = (account: PublicKeyHex, items: PendingItem[]): PendingView => ({
        genesisHash: '0x00',
        blockHash: '0x00',
        blockNumber: 50,
        readAt: 0,
        account,
        items,
        announcementDepositRao: 0n,
        watched: false,
        relations: [],
    });
    const operation = (
        approvals: PublicKeyHex[],
        depositor: PublicKeyHex
    ): PendingOperationItem => ({
        kind: 'multisig-op',
        multisig: B,
        operation: {
            callHash: HASH_2,
            when: { height: 1, index: 0 },
            depositRao: 1n,
            depositor,
            approvals,
        },
        threshold: 2,
        signatories: [A, ME],
    });
    const announcement: PendingItem = {
        kind: 'announcement',
        direction: 'incoming',
        real: REAL,
        delegate: ME,
        callHash: HASH_1,
        height: 1,
        maturity: 40,
        ways: [{ proxyType: 'Any', delay: 0 }],
    };
    const mine = (signatory: PublicKeyHex) => signatory === ME;

    it('counts an operation once, though two accounts here wait on it', () => {
        const op = operation([A], A);
        expect(pendingTotals([view(B, [op]), view(ME, [op])], mine)).toEqual({
            total: 1,
            yours: 1,
        });
    });

    it('a signatory here that has not approved: yours to approve', () => {
        expect(pendingTotals([view(B, [operation([A], A)])], mine).yours).toBe(1);
    });

    it('approved here, started elsewhere and short of its threshold: waits on others', () => {
        expect(pendingTotals([view(B, [operation([ME], A)])], () => false)).toEqual({
            total: 1,
            yours: 0,
        });
        const signedOnly: PendingItem = {
            ...operation([ME], A),
            threshold: 3,
            signatories: [A, ME, REAL],
        };
        expect(pendingTotals([view(B, [signedOnly])], mine)).toEqual({ total: 1, yours: 0 });
    });

    it('started here: yours to cancel, though it waits on others', () => {
        const started: PendingItem = {
            ...operation([ME], ME),
            threshold: 3,
            signatories: [A, ME, REAL],
        };
        expect(pendingTotals([view(B, [started])], mine).yours).toBe(1);
    });

    it('every approval in and a signatory here: yours to run', () => {
        expect(pendingTotals([view(B, [operation([A, ME], A)])], mine).yours).toBe(1);
    });

    it('every announcement is yours, as the extension counts them', () => {
        expect(pendingTotals([view(REAL, [announcement])], () => false)).toEqual({
            total: 1,
            yours: 1,
        });
    });

    it('an item this phone is still settling on waits, but is no longer its move', () => {
        const op = operation([A], A);
        expect(pendingTotals([view(B, [op])], mine, item => item === op)).toEqual({
            total: 1,
            yours: 0,
        });
        // Asked at the block its view was read on.
        const seen: number[] = [];
        pendingTotals([view(B, [op])], mine, (_item, readBlock) => {
            seen.push(readBlock);
            return false;
        });
        expect(seen).toEqual([50]);
    });

    it('nothing waiting: nothing counted', () => {
        expect(pendingTotals([view(B, [])], mine)).toEqual({ total: 0, yours: 0 });
    });
});

describe('an item in one line', () => {
    const announcement = (direction: 'outgoing' | 'incoming', maturity: number) => ({
        kind: 'announcement' as const,
        direction,
        real: REAL,
        delegate: ME,
        callHash: HASH_1,
        height: 1,
        maturity,
        ways: [{ proxyType: 'Any', delay: 0 }],
    });
    it('approvals counted; announcements by when they can run, rounded up', () => {
        expect(
            itemStatusLine(
                {
                    kind: 'multisig-op',
                    multisig: A,
                    operation: {
                        callHash: HASH_1,
                        when: { height: 1, index: 0 },
                        depositRao: 1n,
                        depositor: A,
                        approvals: [A],
                    },
                    threshold: 3,
                    signatories: [A, B],
                },
                10
            )
        ).toBe('1 of 3 approvals');
        expect(itemStatusLine(announcement('outgoing', 310), 10)).toBe(
            'Can run in ~300 blocks (~1 h)'
        );
        expect(itemStatusLine(announcement('outgoing', 11), 10)).toBe(
            'Can run in ~1 block (~12 s)'
        );
        expect(itemStatusLine(announcement('outgoing', 10), 10)).toBe('Can run now');
        // Ticking: 12 blocks read, 5 blocks' time since — 7 to go; the clock never says "now".
        expect(itemStatusLine(announcement('incoming', 22), 10, 15)).toBe(
            'Can run in ~7 blocks (~1 min 24 s)'
        );
        expect(itemStatusLine(announcement('incoming', 22), 10, 40)).toBe(
            'Can run in ~1 block (~12 s)'
        );
        expect(itemStatusLine(announcement('outgoing', Infinity), 10)).toBe('Can no longer run');
    });
});

describe('the relations an announcement may run through', () => {
    it('the first of each type the delegate holds, soonest first', () => {
        const relations = [
            { delegate: ME, proxyType: 'Staking', delay: 300 },
            // The pallet never reaches this Staking relation: the first one is found.
            { delegate: ME, proxyType: 'Staking', delay: 10 },
            { delegate: ME, proxyType: 'Any', delay: 100 },
            { delegate: WATCHER, proxyType: 'Any', delay: 1 },
        ];
        expect(relationsByType(relations, ME)).toEqual([
            { proxyType: 'Any', delay: 100 },
            { proxyType: 'Staking', delay: 300 },
        ]);
        expect(relationsByType(relations, REAL)).toEqual([]);
        // A retired type is no way to run it, nor what its wait is counted from (§7.9.5).
        expect(relationsByType(relations, ME, type => type === 'Any')).toEqual([
            { proxyType: 'Staking', delay: 300 },
        ]);
        expect(relationsByType(relations, ME, () => true)).toEqual([]);
    });
});

describe('the relations an announcement can run through now', () => {
    it('those whose delay has passed since it was made, soonest first', () => {
        const item = {
            kind: 'announcement' as const,
            direction: 'outgoing' as const,
            real: REAL,
            delegate: ME,
            callHash: HASH_1,
            height: 100,
            maturity: 110,
            ways: [
                { proxyType: 'Staking', delay: 10 },
                { proxyType: 'Any', delay: 100 },
            ],
        };
        expect(matureWays(item, 109)).toEqual([]);
        expect(matureWays(item, 110)).toEqual([{ proxyType: 'Staking', delay: 10 }]);
        expect(matureWays(item, 200)).toEqual(item.ways);
    });
});

describe('the way an execution is reviewed through', () => {
    const ok = { ok: true } as never;
    const refused = { ok: false, refusal: { kind: 'no-signable-route' } } as never;
    const ownKey = { ok: false, refusal: { kind: 'direct' } } as never;
    const ownKeyBlocked = { ok: false, refusal: { kind: 'direct', block: 'ledger' } } as never;

    it('is the first, in the ways’ order, whose plan runs', () => {
        expect(chosenWay([refused, ok, ok])).toBe(1);
        expect(chosenWay([ok, refused])).toBe(0);
        // The account's own key with nothing in its way runs too; a blocked one does not.
        expect(chosenWay([ownKeyBlocked, ownKey])).toBe(1);
    });

    it('is the last when none runs, so its own refusal is said', () => {
        expect(chosenWay([refused, ownKeyBlocked, refused])).toBe(2);
    });
});

describe('a runtime upgrade under a review (§10.8)', () => {
    it('drops a review made on another runtime, once no signature is under way', () => {
        expect(reviewOutlivedRuntime({ reviewedOn: 479, now: 479, signing: false })).toBe(false);
        expect(reviewOutlivedRuntime({ reviewedOn: 479, now: 480, signing: false })).toBe(true);
        // Mid-signature it goes on with what it reviewed; the drop waits for it to end.
        expect(reviewOutlivedRuntime({ reviewedOn: 479, now: 480, signing: true })).toBe(false);
        // Nothing read yet, or the runtime no longer known: a review made on 479 is not kept.
        expect(reviewOutlivedRuntime({ reviewedOn: undefined, now: 480, signing: false })).toBe(
            false
        );
        expect(reviewOutlivedRuntime({ reviewedOn: 479, now: undefined, signing: false })).toBe(
            true
        );
    });

    it('runs a call only while its weight still fits the max_weight it signs', () => {
        const max = { ref_time: '1000', proof_size: '64' };
        expect(weightStillFits({ refTime: 1000n, proofSize: 64n }, max)).toBe(true);
        expect(weightStillFits({ refTime: 1001n, proofSize: 64n }, max)).toBe(false);
        expect(weightStillFits({ refTime: 1000n, proofSize: 65n }, max)).toBe(false);
        // Not weighed: not run.
        expect(weightStillFits(null, max)).toBe(false);
    });
});

describe('one accent per page', () => {
    it('is the first accent action offered; none when none is', () => {
        const accent = new Set(['execute', 'approve']);
        const isAccent = (action: string) => accent.has(action);
        expect(firstAccentAction(['execute', 'approve', 'cancel'], isAccent)).toBe('execute');
        expect(firstAccentAction(['cancel', 'approve'], isAccent)).toBe('approve');
        expect(firstAccentAction(['cancel', 'withdraw'], isAccent)).toBeNull();
    });
});

describe('how long an announcement waits, as the card says it', () => {
    it('says each relation’s delay in blocks', () => {
        expect(relationDelayWords(20)).toBe('Delay 20 blocks');
        expect(relationDelayWords(1)).toBe('Delay 1 block');
        expect(relationDelayWords(0)).toBe('No delay');
        expect(relationDelayWords(50_400)).toBe('Delay 50,400 blocks');
    });
});

describe('a veto through a delayed proxy', () => {
    it('is said for what it would cost, with the instant withdrawal where a key is here', () => {
        expect(delayedVetoSentence('Robin Proxy')).toBe(
            'Through a delayed proxy this would have to wait, and the call it stops could run first. Withdraw it as Robin Proxy instead.'
        );
        expect(delayedVetoSentence(null)).toBe(
            'Through a delayed proxy this would have to wait, and the call it stops could run first.'
        );
    });
});

describe('which vetoes are refused for a delayed proxy', () => {
    it('refuses a rejection or a withdrawal whose route announces on any hop', () => {
        expect(delayedVetoRefusal('reject', ['announce'], 'Robin Proxy')).toBe(
            delayedVetoSentence('Robin Proxy')
        );
        expect(delayedVetoRefusal('reject', ['immediate', 'announce'], null)).toBe(
            delayedVetoSentence(null)
        );
        // A withdrawal has no other way to point at: it is the instant one.
        expect(delayedVetoRefusal('withdraw', ['announce'], 'Robin Proxy')).toBe(
            delayedVetoSentence(null)
        );
    });

    it('lets a veto through an immediate route, and any other action, go on', () => {
        expect(delayedVetoRefusal('reject', ['immediate'], 'Robin Proxy')).toBeNull();
        expect(delayedVetoRefusal('reject', [], null)).toBeNull();
        expect(delayedVetoRefusal('execute-announcement', ['announce'], null)).toBeNull();
        expect(delayedVetoRefusal('approve', ['announce'], null)).toBeNull();
    });
});

describe('the signatures of an operation', () => {
    const [OPENER, B, C, D] = ['signers opener', 'signers b', 'signers c', 'signers d'].map(key);
    const op = (approvals: PublicKeyHex[], depositor = OPENER): PendingOperationItem => ({
        kind: 'multisig-op',
        multisig: key('signers ms'),
        operation: {
            callHash: HASH_1,
            when: { height: 7, index: 2 },
            depositRao: 1n,
            depositor,
            approvals,
        },
        threshold: 2,
        signatories: [D, C, B, OPENER],
    });

    it('who opened it first, then who signed in the chain’s order, then the rest', () => {
        const signers = itemSigners(op([OPENER, C]));
        expect(signers.map(signer => [signer.account, signer.signed, signer.opener])).toEqual([
            [OPENER, true, true],
            [C, true, false],
            [D, false, false],
            [B, false, false],
        ]);
    });

    it('every signatory once, whoever is on this phone', () => {
        const signers = itemSigners(op([OPENER]));
        expect(new Set(signers.map(signer => signer.account)).size).toBe(4);
        expect(signers.filter(signer => signer.signed)).toHaveLength(1);
    });
});

describe('an operation announcing a call, and its one signing action', () => {
    const [M, REAL_ACCOUNT] = ['announcing ms', 'announcing real'].map(key);
    const op = (approvals: PublicKeyHex[]): PendingOperationItem => ({
        kind: 'multisig-op',
        multisig: M,
        operation: {
            callHash: HASH_1,
            when: { height: 1, index: 0 },
            depositRao: 1n,
            depositor: M,
            approvals,
        },
        threshold: 2,
        signatories: [M, REAL_ACCOUNT],
    });

    it('reads what an announce call announces, and nothing from another call', () => {
        const announce: CallStructure = {
            pallet: 'Proxy',
            palletIndex: 0,
            call: 'announce',
            callIndex: 0,
            args: [
                { name: 'real', value: { kind: 'account', publicKey: REAL_ACCOUNT } },
                { name: 'call_hash', value: { kind: 'bytes', hex: HASH_1 } },
            ],
        };
        expect(announcedBy(announce, M)).toEqual([
            { real: REAL_ACCOUNT, callHash: HASH_1, delegate: M },
        ]);
        expect(announcedBy({ ...announce, call: 'remark' }, M)).toEqual([]);
        // Through an immediate proxy, the proxy's real announces.
        const proxied: CallStructure = {
            pallet: 'Proxy',
            palletIndex: 0,
            call: 'proxy',
            callIndex: 0,
            args: [
                { name: 'real', value: { kind: 'account', publicKey: A } },
                { name: 'force_proxy_type', value: { kind: 'none' } },
                { name: 'call', value: { kind: 'call', call: announce } },
            ],
        };
        expect(announcedBy(proxied, M)).toEqual([
            { real: REAL_ACCOUNT, callHash: HASH_1, delegate: A },
        ]);
        // Through a 1-of-N multisig, that multisig announces: its call is kept meanwhile.
        const oneOfTwo: CallStructure = {
            pallet: 'Multisig',
            palletIndex: 0,
            call: 'as_multi_threshold_1',
            callIndex: 0,
            args: [
                {
                    name: 'other_signatories',
                    value: { kind: 'list', items: [{ kind: 'account', publicKey: A }] },
                },
                { name: 'call', value: { kind: 'call', call: announce } },
            ],
        };
        const [through] = announcedBy(oneOfTwo, M);
        expect(through?.callHash).toBe(HASH_1);
        expect(through?.delegate).not.toBe(M);
    });

    it('names the call it announces and the delay it will wait, after its sides', () => {
        expect(
            itemFacts(op([M]), undefined, M, true, {
                callHash: HASH_1,
                title: 'Stake 0.7 τ',
                delay: { blocks: 10, varies: false },
            })
        ).toEqual([
            { word: 'account', account: M },
            { word: 'call', callHash: HASH_1, title: 'Stake 0.7 τ' },
            { word: 'delay', delay: { blocks: 10, varies: false } },
        ]);
        // Its bytes not on this phone, the delay not read: the hash alone.
        expect(
            itemFacts(op([M]), undefined, M, false, { callHash: HASH_1, title: null, delay: null })
        ).toEqual([{ word: 'call', callHash: HASH_1, title: null }]);
    });

    it('an operation that announces a call carries no blind-approval (!): the item says it', () => {
        const blind = {
            help: 'dapp-danger-blind-approval',
            text: 'Approves a call it does not show',
        };
        const other = { help: 'dapp-danger-coldkey-swap', text: 'Moves everything' };
        const leaf = (deferred: 'announce' | null) => ({
            root: M,
            container: 'single' as const,
            layered: false,
            leaves: [
                {
                    pallet: 'Proxy',
                    call: 'announce',
                    runsAs: M,
                    amount: null,
                    counterpart: null,
                    netuid: null,
                    deferred,
                    fallback: false,
                    described: false,
                },
            ],
            path: null,
            complete: false,
            bodyTrail: [],
            containerCalls: 1,
        });
        expect(itemDangers([blind, other], leaf('announce'))).toEqual([other]);
        expect(itemDangers([blind], leaf(null))).toEqual([blind]);
        expect(itemDangers([blind], undefined)).toEqual([blind]);
    });

    it('its line counts the signed of every signatory, not of those needed', () => {
        const twoOfThree = { ...op([M]), signatories: [M, REAL_ACCOUNT, key('announcing third')] };
        expect(itemLine(twoOfThree, { blockNumber: 1, estimated: 1, checking: false })).toBe(
            '1 of 3 signed'
        );
    });

    it('its run is said as what it does: the last signature runs it, or they are all in', () => {
        expect(operationExecuteLabel(op([M]))).toBe('Approve & Execute');
        expect(operationExecuteLabel(op([M, REAL_ACCOUNT]))).toBe('Execute');
    });
});

describe('offerGroups', () => {
    it('puts every cancel below positive actions across signatories', () => {
        const a = { id: 'A' };
        const b = { id: 'B' };
        expect(
            offerGroups([
                { action: 'execute', as: a },
                { action: 'cancel', as: a },
                { action: 'execute', as: b },
            ])
        ).toEqual([
            { as: a, offers: [{ action: 'execute', as: a }] },
            { as: b, offers: [{ action: 'execute', as: b }] },
            { as: a, offers: [{ action: 'cancel', as: a }] },
        ]);
    });
    const real = { id: 'real' };
    const delegate = { id: 'delegate' };
    const shape = (
        groups: ReturnType<typeof offerGroups<{ action: string; as: { id: string } }>>
    ) => groups.map(group => [group.as.id, group.offers.map(offer => offer.action)]);

    it('gathers offers by the account each is signed as, in their order', () => {
        expect(
            shape(
                offerGroups([
                    { action: 'execute-announcement', as: delegate },
                    { action: 'reject', as: real },
                ])
            )
        ).toEqual([
            ['delegate', ['execute-announcement']],
            ['real', ['reject']],
        ]);
    });

    it('keeps a withdrawal below every other action, even of another account (2026-10-22)', () => {
        expect(
            shape(
                offerGroups([
                    { action: 'execute-announcement', as: delegate },
                    { action: 'reject', as: real },
                    { action: 'withdraw', as: delegate },
                ])
            )
        ).toEqual([
            ['delegate', ['execute-announcement']],
            ['real', ['reject']],
            ['delegate', ['withdraw']],
        ]);
    });

    it('joins a withdrawal to the last group when that is its account', () => {
        expect(
            shape(
                offerGroups([
                    { action: 'withdraw', as: delegate },
                    { action: 'execute-announcement', as: delegate },
                ])
            )
        ).toEqual([['delegate', ['execute-announcement', 'withdraw']]]);
    });
});

describe('a multisig’s withdrawal already open', () => {
    const announcement: PendingAnnouncementItem = {
        kind: 'announcement',
        direction: 'outgoing',
        real: REAL,
        delegate: A,
        callHash: HASH_1,
        height: 1,
        maturity: 10,
        ways: [{ proxyType: 'Any', delay: 5 }],
    };
    const operation = (multisig: PublicKeyHex, callHash: string): PendingOperationItem => ({
        kind: 'multisig-op',
        multisig,
        operation: {
            callHash,
            when: { height: 2, index: 0 },
            depositRao: 1n,
            depositor: ME,
            approvals: [ME],
        },
        threshold: 2,
        signatories: [ME, B],
    });

    it('is the delegate’s operation whose hash is the removal’s, whatever its bytes', () => {
        const removal = operation(A, HASH_2.toUpperCase().replace('0X', '0x'));
        expect(openWithdrawal(announcement, [operation(A, HASH_3), removal], HASH_2)).toBe(removal);
        // Another multisig's operation of the same hash is not this withdrawal.
        expect(openWithdrawal(announcement, [operation(B, HASH_2)], HASH_2)).toBeNull();
        expect(openWithdrawal(announcement, [], HASH_2)).toBeNull();
    });
});

describe('what is said of a row’s access', () => {
    it('nothing for a row that signs here', () => {
        expect(pendingAccess(false, 'routes')).toBeNull();
    });

    it('view only when no route is known; checking while its answer is on its way', () => {
        expect(pendingAccess(true, 'none')).toBe('view-only');
        expect(pendingAccess(true, 'unknown')).toBe('checking');
    });

    it('that it could not be checked, when the read failed or proved nothing', () => {
        expect(pendingAccess(true, 'unread')).toBe('unchecked');
        expect(pendingAccess(true, 'unproven')).toBe('unchecked');
    });

    it('nothing of a row it does not read, or whose route is proven', () => {
        expect(pendingAccess(true, null)).toBeNull();
        expect(pendingAccess(true, 'routes')).toBeNull();
    });
});

describe('the three kinds of what waits', () => {
    const operation = { kind: 'multisig-op' } as unknown as PendingItem;
    const announcement = { kind: 'announcement' } as unknown as PendingItem;
    const single = (deferred?: string) =>
        ({ container: 'single', leaves: [{ deferred }] }) as never;

    it('an operation, unless its one call announces', () => {
        expect(pendingKindOf(operation, undefined)).toBe('operation');
        expect(pendingKindOf(operation, single())).toBe('operation');
        expect(pendingKindOf(operation, single('approve'))).toBe('operation');
        expect(pendingKindOf(operation, single('announce'))).toBe('announcing-operation');
    });

    it('a batch that announces among other calls stays an operation', () => {
        const batch = { container: 'batch', leaves: [{ deferred: 'announce' }, {}] } as never;
        expect(pendingKindOf(operation, batch)).toBe('operation');
    });

    it('an announcement is one, whatever its call', () => {
        expect(pendingKindOf(announcement, single('announce'))).toBe('announcement');
    });
});

describe('the delay after an operation’s signatures', () => {
    it('is the soonest way, said as a floor only when the ways differ', () => {
        expect(announcingDelay([])).toBeNull();
        const words = (...delays: number[]) =>
            announcingDelayWords(announcingDelay(delays.map(delay => ({ delay })))!);
        expect(words(5)).toBe('5 blocks');
        expect(words(1)).toBe('1 block');
        expect(words(5, 5)).toBe('5 blocks');
        expect(words(5, 100)).toBe('From 5 blocks');
        expect(words(0, 100)).toBe('None');
    });
});

describe('how long an announcement still waits', () => {
    const waiting = (maturity: number, delays: readonly number[] = [5]) =>
        ({
            kind: 'announcement',
            maturity,
            ways: delays.map(delay => ({ proxyType: 'Any', delay })),
        }) as unknown as PendingItem;

    it('says the time and how many of its soonest way’s blocks are left', () => {
        expect(announcementWaitFacts(waiting(13), 10, 10)).toEqual([
            { word: 'wait', time: '~36 s', left: '~3 of 5 blocks' },
        ]);
        expect(announcementWaitFacts(waiting(8_000, [7_200]), 1_000, 1_000)).toEqual([
            { word: 'wait', time: expect.stringMatching(/^~/), left: '~7,000 of 7,200 blocks' },
        ]);
    });

    it('never more left than its total, between reads either', () => {
        expect(announcementWaitFacts(waiting(100, [5]), 10, 10)[0]?.left).toBe('~5 of 5 blocks');
    });

    it('nothing once it can run, can no longer run, or is an operation', () => {
        expect(announcementWaitFacts(waiting(10), 10, 10)).toEqual([]);
        expect(announcementWaitFacts(waiting(Infinity, []), 10, 10)).toEqual([]);
        const operation = { kind: 'multisig-op' } as unknown as PendingItem;
        expect(announcementWaitFacts(operation, 10, 10)).toEqual([]);
    });
});

describe('how far an item’s page knows what it may offer', () => {
    it('checking while a party or a plan is still read', () => {
        expect(offerAccess([undefined], [])).toBe('checking');
        expect(offerAccess(['can'], ['unknown'])).toBe('checking');
        expect(offerAccess(['unread', undefined], [])).toBe('checking');
    });

    it('unchecked when a plan or a party could not be read', () => {
        expect(offerAccess(['unread'], [])).toBe('unchecked');
        expect(offerAccess([], ['unread'])).toBe('unchecked');
        expect(offerAccess(['cannot'], ['unproven'])).toBe('unchecked');
    });

    it('known once all have answered, a no included', () => {
        expect(offerAccess(['cannot'], ['none', null, 'routes'])).toBe('known');
        expect(offerAccess([], [])).toBe('known');
    });
});

describe('an action’s own plan', () => {
    it('says whether it signs, and that it could not be read: never a yes on a failure', async () => {
        await expect(checkOffer(async () => true)).resolves.toBe('can');
        await expect(checkOffer(async () => false)).resolves.toBe('cannot');
        await expect(
            checkOffer(async () => {
                throw new Error('offline');
            })
        ).resolves.toBe('unread');
    });
});

describe('who an item needs an answer for', () => {
    it('an operation: its multisig, its opener and every signatory', () => {
        const operation = {
            kind: 'multisig-op',
            multisig: 'multisig',
            operation: { depositor: 'opener' },
            signatories: ['one', 'two'],
        } as unknown as PendingItem;
        expect(pendingPartiesOf([operation])).toEqual(['multisig', 'opener', 'one', 'two']);
    });

    it('an announcement: both its sides; nothing for no items', () => {
        const announcement = {
            kind: 'announcement',
            real: 'real',
            delegate: 'delegate',
        } as unknown as PendingItem;
        expect(pendingPartiesOf([announcement])).toEqual(['real', 'delegate']);
        expect(pendingPartiesOf([])).toEqual([]);
    });
});

describe('what a button may promise', () => {
    const allRefused = { ok: false, routes: [{ block: { kind: 'refused' } }] };

    it('a plan that signs, or a refused plan with a route free of blocks', () => {
        expect(planCanSign({ ok: true })).toBe(true);
        expect(planCanSign({ ok: false, routes: [{ block: null }] })).toBe(true);
    });

    it('not a plan whose every route is blocked, or with none', () => {
        expect(planCanSign(allRefused)).toBe(false);
        expect(planCanSign({ ok: false })).toBe(false);
    });

    it('not a free route the flow itself does not allow', () => {
        expect(planCanSign({ ok: false, routes: [{ block: null }] }, () => false)).toBe(false);
    });
});
