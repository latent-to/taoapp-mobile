import { publicKeyOf } from '../proxy-relations';
import type { CaptureChain } from '../pure-capture';
import type { CreationStep } from '../creation-path';
import type { CreationIntent } from '../wallet-recovery-store';
import type { PureMetaRecord } from '../wallet-recovery';
import {
    canStopFollowing,
    pureAnsweringIntent,
    STOP_FOLLOWING,
    isPureIntent,
    keepsSignature,
    newPureIntent,
    openPureIntentOf,
    settleOpenedPureIntent,
    settlePureIntent,
    signedPureIntentPatch,
    type PureIntent,
} from '../pure-creation';

// A pure our Testnet run created on Testnet 479 (relay.md account, Any, index 0).
const PURE = '5FVZEiUuLZaLDDqzSnF3EAYVEkEGwk6uzcDVVGVPNpKdZHg6';
const SPAWNER = '5Dcdnzwe316d2tnReWmta1PuiQMeyDJUvrRYnZoMCVtNUbr6';
const BLOCK = `0x${'ab'.repeat(32)}`;
const validity = { version: 1 as const, firstValidBlock: 8_224_690, lastValidBlock: 8_224_753 };

const MULTISIG = publicKeyOf('5FLYvgSLABgFkgK3m1KQJNm1wEHUimp1xRxePsedRG6N2yQC');
const HELD = `0x${'aa'.repeat(32)}`;
const through: CreationStep[] = [{ kind: 'multisig', multisig: MULTISIG, callHash: HELD }];

const submitted = (path: readonly CreationStep[] = []): PureIntent => ({
    ...newPureIntent({
        spawner: SPAWNER,
        label: 'Vault',
        proxyType: 'Any',
        index: 0,
        path,
        now: new Date('2026-10-15T00:00:00Z'),
        randomHex: () => 'a'.repeat(24),
    }),
    ...signedPureIntentPatch({ extrinsicHash: '0xpure', signedValidity: validity }),
});

function chainOf(outcome: object, events: object[] = []) {
    return {
        getFinalizedBlockHash: async () => BLOCK,
        getBlockNumberForHash: async () => 9_000_000,
        findExtrinsicInRange: jest.fn(async () => outcome as never),
        getExtrinsicEvents: jest.fn(async () => events as never),
    };
}

const deps = (outcome: object, events: object[] = []) => {
    const updates: object[] = [];
    const keep = jest.fn(async (created: { pure: string }) => ({
        id: 'pure-row',
        address: created.pure,
        label: 'Vault',
        source: 'viewonly' as const,
        createdAt: '2026-10-15T00:00:00Z',
    }));
    return {
        updates,
        keep,
        deps: {
            chain: chainOf(outcome, events),
            proxyTypeIndexOf: (name: string) => (name === 'Any' ? 0 : null),
            keep,
            update: async (patch: object) => {
                updates.push(patch);
            },
        },
    };
};

describe('a pure creation, written down before it is signed and settled from the chain', () => {
    it('is kept as `signing` with an extension-shaped id, and `submitted` once signed', () => {
        const intent = newPureIntent({
            spawner: SPAWNER,
            label: 'Vault',
            proxyType: 'Any',
            index: 0,
            path: through,
            now: new Date('2026-10-15T00:00:00Z'),
            randomHex: () => '0123456789abcdef01234567',
        });
        expect(intent).toEqual({
            id: 'int_0123456789abcdef01234567',
            kind: 'create-pure',
            state: 'signing',
            createdAt: '2026-10-15T00:00:00.000Z',
            spawner: SPAWNER,
            label: 'Vault',
            proxyType: 'Any',
            index: 0,
            path: through,
        });
        expect(isPureIntent(intent)).toBe(true);
        expect(() =>
            newPureIntent({
                spawner: SPAWNER,
                label: 'x',
                proxyType: 'Any',
                index: 0,
                path: [],
                now: new Date(),
                randomHex: () => 'zz',
            })
        ).toThrow('24 hex');
        expect(
            signedPureIntentPatch({
                extrinsicHash: '0xpure',
                signedValidity: validity,
                route: ['proxy', 'multisig-open'],
            })
        ).toEqual({
            state: 'submitted',
            extrinsicHash: '0xpure',
            signedValidity: validity,
            route: ['proxy', 'multisig-open'],
        });
    });

    it('a pure that landed is kept on this device, its creation point read from the block', async () => {
        const {
            deps: settle,
            updates,
            keep,
        } = deps(
            {
                status: 'included',
                dispatchSuccess: true,
                blockNumber: 8_224_697,
                blockHash: BLOCK,
                extrinsicIndex: 6,
            },
            [{ section: 'proxy', method: 'PureCreated', data: [PURE, SPAWNER, 'Any', '0'] }]
        );
        await expect(settlePureIntent(settle, submitted())).resolves.toMatchObject({
            status: 'settled',
            wallet: { address: publicKeyOf(PURE) },
        });
        expect(keep).toHaveBeenCalledWith(
            expect.objectContaining({ height: 8_224_697, extIndex: 6, index: 0 })
        );
        expect(updates).toEqual([{ state: 'settled', pure: publicKeyOf(PURE) }]);
    });

    it('stops at the operation its own events opened, from the block that opened it', async () => {
        const { deps: settle, updates } = deps(
            {
                status: 'included',
                dispatchSuccess: true,
                routedEffect: 'opened',
                blockNumber: 1_000,
                blockHash: BLOCK,
                extrinsicIndex: 4,
            },
            [{ section: 'multisig', method: 'NewMultisig', data: [SPAWNER, MULTISIG, HELD] }]
        );
        await expect(settlePureIntent(settle, submitted(through))).resolves.toEqual({
            status: 'opened',
        });
        expect(updates).toEqual([
            {
                state: 'opened',
                waitsOn: { ...through[0], when: { height: 1_000, index: 4 } },
                ahead: [],
                lastSeen: 1_000,
            },
        ]);
    });

    it('absent or refused, and unknown are each kept as such', async () => {
        const cases: [object, string, object[]][] = [
            [{ status: 'absent' }, 'absent', [{ state: 'absent' }]],
            [
                {
                    status: 'included',
                    dispatchSuccess: false,
                    message: 'Not enough balance',
                    blockNumber: 1,
                    blockHash: BLOCK,
                    extrinsicIndex: 0,
                },
                'absent',
                [{ state: 'absent' }],
            ],
            [{ status: 'unknown' }, 'unknown', []],
        ];
        for (const [outcome, status, expected] of cases) {
            const { deps: settle, updates } = deps(outcome);
            await expect(settlePureIntent(settle, submitted())).resolves.toMatchObject({ status });
            expect(updates).toEqual(expected);
        }
    });

    it('an intent never sent is not asked about', async () => {
        const { deps: settle, updates } = deps({ status: 'absent' });
        const signing = { ...submitted(), state: 'signing' as const };
        await expect(settlePureIntent(settle, signing)).resolves.toEqual({ status: 'unknown' });
        expect(settle.chain.findExtrinsicInRange).not.toHaveBeenCalled();
        expect(updates).toEqual([]);
    });
});

describe('one creation at a time per spawner', () => {
    it('finds a spawner’s open creation however its address is spelled, and only an open one', () => {
        const open = submitted();
        // The same spawner under another ss58 prefix.
        const respelled = publicKeyOf(SPAWNER);
        expect(openPureIntentOf([open], SPAWNER)).toBe(open);
        expect(openPureIntentOf([open], respelled)).toBe(open);
        for (const state of ['signing', 'opened'] as const) {
            expect(openPureIntentOf([{ ...open, state }], SPAWNER)).not.toBeNull();
        }
        for (const state of ['absent', 'settled'] as const) {
            expect(openPureIntentOf([{ ...open, state } as PureIntent], SPAWNER)).toBeNull();
        }
        expect(openPureIntentOf([open], PURE)).toBeNull();
        expect(openPureIntentOf([{ ...open, kind: 'rotate_vault' }], SPAWNER)).toBeNull();
    });

    it('follows only a creation kept in the form this build writes; another holds nothing back', () => {
        const open = submitted();
        expect(isPureIntent(open)).toBe(true);
        expect(isPureIntent({ ...submitted(through), state: 'opened', lastSeen: 100 })).toBe(true);
        const { path: _path, ...withoutPath } = open;
        for (const other of [
            withoutPath,
            { ...open, index: '0' },
            { ...open, proxyType: undefined },
            { ...open, path: [{ kind: 'multisig', callHash: HELD }] },
            { ...open, signedValidity: { firstValidBlock: 1 } },
            { ...open, state: 'opened', waitsOn: { kind: 'multisig', callHash: HELD } },
            { ...open, state: 'pending' },
        ]) {
            expect(isPureIntent(other as CreationIntent)).toBe(false);
            expect(openPureIntentOf([other as CreationIntent], SPAWNER)).toBeNull();
        }
    });
});

describe('nothing is sent that could not be found later', () => {
    it('the intent read back must be sent under this very hash', () => {
        const kept = submitted();
        expect(keepsSignature([kept], kept.id, '0xpure')).toBe(true);
        expect(keepsSignature([kept], kept.id, '0xother')).toBe(false);
        expect(keepsSignature([{ ...kept, state: 'signing' }], kept.id, '0xpure')).toBe(false);
        expect(keepsSignature([], kept.id, '0xpure')).toBe(false);
    });
});

describe('a creation others run', () => {
    const wait = {
        kind: 'multisig' as const,
        multisig: MULTISIG,
        callHash: HELD,
        when: { height: 100, index: 1 },
    };
    const opened = (extra: Partial<PureIntent> = {}): PureIntent => ({
        ...submitted(through),
        state: 'opened',
        waitsOn: wait,
        ahead: [],
        lastSeen: 100,
        ...extra,
    });
    /** Held up to `goneAt`, its block's events as given; `pruned` refuses old state. */
    const chain = (input: {
        goneAt?: number;
        events?: { extrinsicIndex: number; event: object }[];
        pruned?: boolean;
    }): CaptureChain => ({
        finalizedHeight: async () => 150,
        blockHashAt: async height => `0x${height.toString(16).padStart(64, '0')}`,
        storageAt: async hash => {
            const height = parseInt(hash, 16);
            if (input.pruned && height < 150) throw new Error('State already discarded for 0x…');
            return input.goneAt === undefined || height < input.goneAt
                ? { when: wait.when, deposit: 1n, depositor: SPAWNER, approvals: [SPAWNER] }
                : undefined;
        },
        blockEvents: async () => (input.events ?? []) as never,
        extrinsicCallAt: async () => null,
        proxyTypeIndexOf: () => 0,
    });

    const noteSeen = jest.fn(async () => undefined);
    beforeEach(() => noteSeen.mockClear());

    it('notes a later block it was seen in while its record is on chain, and moves nothing', async () => {
        const update = jest.fn(async () => undefined);
        expect(
            await settleOpenedPureIntent(
                { chain: chain({}), keep: jest.fn(), update, noteSeen },
                opened()
            )
        ).toBe('waiting');
        expect(noteSeen).toHaveBeenCalledWith(150);
        expect(update).not.toHaveBeenCalled();
        // Seen there already: nothing is written again.
        await settleOpenedPureIntent(
            { chain: chain({}), keep: jest.fn(), update, noteSeen },
            opened({ lastSeen: 150 })
        );
        expect(noteSeen).toHaveBeenCalledTimes(1);
    });

    it('lets it go when its record went without running it', async () => {
        const update = jest.fn(async () => undefined);
        expect(
            await settleOpenedPureIntent(
                { chain: chain({ goneAt: 120 }), keep: jest.fn(), update, noteSeen },
                opened()
            )
        ).toBe('absent');
        expect(update).toHaveBeenLastCalledWith({ state: 'absent' });
    });

    it('moves on to the announcement its operation made, seen from the block it was made in', async () => {
        const update = jest.fn(async () => undefined);
        const behind: CreationStep = {
            kind: 'announce',
            real: publicKeyOf(SPAWNER),
            delegate: MULTISIG,
            callHash: `0x${'bb'.repeat(32)}`,
        };
        const events = [
            {
                extrinsicIndex: 2,
                event: {
                    section: 'multisig',
                    method: 'MultisigExecuted',
                    data: [SPAWNER, '{"height":100,"index":1}', MULTISIG, HELD, 'Ok'],
                },
            },
            {
                extrinsicIndex: 2,
                event: {
                    section: 'proxy',
                    method: 'Announced',
                    data: [SPAWNER, MULTISIG, behind.callHash],
                },
            },
        ];
        expect(
            await settleOpenedPureIntent(
                { chain: chain({ goneAt: 120, events }), keep: jest.fn(), update, noteSeen },
                opened({ ahead: [behind] })
            )
        ).toBe('waiting');
        expect(update).toHaveBeenLastCalledWith({
            waitsOn: {
                kind: 'announcement',
                real: publicKeyOf(SPAWNER),
                delegate: MULTISIG,
                callHash: behind.callHash,
                height: 120,
            },
            ahead: [],
            lastSeen: 120,
        });
    });

    it('says only a share brings it when no node serves the state its going is read from', async () => {
        const update = jest.fn(async () => undefined);
        const keep = jest.fn();
        expect(
            await settleOpenedPureIntent(
                { chain: chain({ goneAt: 120, pruned: true }), keep, update, noteSeen },
                opened()
            )
        ).toBe('share-needed');
        expect(update).toHaveBeenLastCalledWith({ shareNeeded: true });
        // Said once: it is not asked again.
        expect(
            await settleOpenedPureIntent(
                { chain: chain({}), keep, update, noteSeen },
                opened({ shareNeeded: true })
            )
        ).toBe('unknown');
        expect(keep).not.toHaveBeenCalled();
    });
});

describe('a creation the person is done with', () => {
    const open = (state: PureIntent['state'], extra: Partial<PureIntent> = {}): PureIntent => ({
        ...submitted(),
        state,
        ...extra,
    });

    it('can be stopped once it was signed, and not while it is being signed or is over', () => {
        expect(canStopFollowing(open('submitted'))).toBe(true);
        expect(canStopFollowing(open('opened'))).toBe(true);
        expect(canStopFollowing(open('opened', { shareNeeded: true }))).toBe(true);
        expect(canStopFollowing(open('signing'))).toBe(false);
        expect(canStopFollowing(open('settled'))).toBe(false);
        expect(canStopFollowing(open('absent'))).toBe(false);
    });

    it('lets another creation start, stops one moved on since, and leaves one that has ended', () => {
        const { patch, onlyIf } = STOP_FOLLOWING;
        expect(patch).toEqual({ state: 'absent' });
        expect(onlyIf(open('submitted'))).toBe(true);
        expect(onlyIf(open('opened'))).toBe(true);
        expect(onlyIf(open('settled'))).toBe(false);
        expect(onlyIf(open('absent'))).toBe(false);
        expect(onlyIf(open('signing'))).toBe(false);
        expect(openPureIntentOf([{ ...open('submitted'), ...patch }], SPAWNER)).toBeNull();
    });
});

describe('a creation answered by a pure kept another way', () => {
    const meta = (overrides: Partial<PureMetaRecord> = {}): PureMetaRecord => ({
        address: PURE,
        spawner: SPAWNER,
        proxyType: submitted().proxyType,
        index: submitted().index,
        height: validity.firstValidBlock,
        extIndex: 1,
        status: 'verified',
        ...overrides,
    });
    const waiting = { ...submitted(), state: 'opened' as const, shareNeeded: true };
    const answer = (
        intent: PureIntent,
        kept: PureMetaRecord = meta(),
        intents: readonly PureIntent[] = [intent]
    ) => pureAnsweringIntent(intent, [kept], intents);

    it('closes a creation past finding, from its signature on', () => {
        expect(answer(waiting)?.address).toBe(PURE);
        expect(answer(waiting, meta({ height: validity.lastValidBlock + 500 }))?.address).toBe(
            PURE
        );
    });

    it('never closes one the chain can still answer: the same three say nothing of which', () => {
        // Stopped A, created B through a multisig, A landed and was added: B still waits.
        expect(answer({ ...submitted(), state: 'opened' })).toBeNull();
        expect(answer(submitted())).toBeNull();
    });

    it('is not a pure another creation claimed, nor an earlier or unchecked one', () => {
        const other = { ...submitted(), id: 'int_other', state: 'settled' as const, pure: PURE };
        expect(answer(waiting, meta(), [waiting, other])).toBeNull();
        expect(answer(waiting, meta({ height: validity.firstValidBlock - 1 }))).toBeNull();
        expect(answer(waiting, meta({ status: 'unverified' }))).toBeNull();
    });

    it('is not one of another spawner, type or index', () => {
        expect(answer(waiting, meta({ spawner: PURE }))).toBeNull();
        expect(answer(waiting, meta({ proxyType: 'Other' }))).toBeNull();
        expect(answer(waiting, meta({ index: waiting.index + 1 }))).toBeNull();
    });

    it('says nothing of a creation never signed or already over', () => {
        expect(answer({ ...waiting, signedValidity: undefined })).toBeNull();
        expect(answer({ ...waiting, state: 'absent' })).toBeNull();
        expect(answer({ ...waiting, state: 'settled' })).toBeNull();
    });
});

describe('a creation past finding on chain', () => {
    it('no longer holds back another creation by the same spawner', () => {
        const open = { ...submitted(), state: 'opened' as const };
        expect(openPureIntentOf([open], SPAWNER)).not.toBeNull();
        expect(openPureIntentOf([{ ...open, shareNeeded: true }], SPAWNER)).toBeNull();
    });
});
