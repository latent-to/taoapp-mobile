import { Binary } from '@polkadot-api/substrate-bindings';
import { captureCreation, followCreation, type CaptureChain } from '../pure-capture';
import { callHashOf } from '../call-hash';
import type { CreationStep } from '../creation-path';
import type { CallNode } from '../opening-call';
import { accountSs58, publicKeyOf } from '../proxy-relations';
import onchain from './fixtures/onchain-wrapper-calls-479.json';
import finney from './fixtures/finney-multisig-proxy-events-486.json';

// The T1 pure: created on Testnet 479 at block 8 224 697, extrinsic 6.
const SPAWNER = publicKeyOf(onchain.pureMeta.spawner);
const PURE = publicKeyOf(onchain.pureMeta.pure);
const AT = onchain.pureMeta.height;
const EXT = onchain.pureMeta.extIndex;
const created = onchain.events
    .find(entry => entry.label === 'Proxy.create_pure')!
    .events.find(event => event.name === 'proxy.PureCreated')!;
const pureCreated = { section: 'proxy', method: 'PureCreated', data: created.data.map(String) };
const expected = { spawner: SPAWNER, proxyType: 'Any', index: 0 };
const typeIndex = (name: string) => (name === 'Any' ? 0 : null);

// The fields of real Finney events, as `getBlockEvents` reads them (spec 486).
const event = (name: keyof typeof finney.events) => {
    const { section, method, data } = finney.events[name];
    return { section, method, data };
};
const opened = event('multisig.NewMultisig');
const ran = event('multisig.MultisigExecuted');
const approved = event('multisig.MultisigApproval');
const announced = event('proxy.Announced');
const MULTISIG = publicKeyOf(opened.data[1]);
const OPENED_HASH = opened.data[2];
const RAN = { multisig: publicKeyOf(ran.data[2]), callHash: ran.data[3] };

describe('what one extrinsic says of a creation on its way', () => {
    const at = { height: AT, extrinsicIndex: EXT };

    it('takes the spawner’s PureCreated at the end, when its creation point derives it', () => {
        expect(followCreation([pureCreated], [], expected, at, typeIndex)).toEqual({
            status: 'created',
            pure: PURE,
            height: AT,
            extIndex: EXT,
        });
        // Another type or index is another creation's; no PureCreated: nothing was made.
        expect(followCreation([pureCreated], [], { ...expected, index: 1 }, at, typeIndex)).toEqual(
            { status: 'absent' }
        );
        expect(followCreation([], [], expected, at, typeIndex)).toEqual({ status: 'absent' });
        // Read at another extrinsic, the same event does not derive the pure: nothing taken.
        expect(
            followCreation([pureCreated], [], expected, { ...at, extrinsicIndex: 7 }, typeIndex)
        ).toBe('unreadable');
    });

    it('stops at the operation it opens or approves, by that operation’s own hash', () => {
        const step: CreationStep = { kind: 'multisig', multisig: MULTISIG, callHash: OPENED_HASH };
        expect(followCreation([opened], [step], expected, at, typeIndex)).toEqual({
            status: 'waiting',
            wait: { ...step, when: { height: AT, index: EXT } },
            ahead: [],
        });
        const approval: CreationStep = {
            kind: 'multisig',
            multisig: publicKeyOf(approved.data[2]),
            callHash: approved.data[3],
        };
        expect(followCreation([approved], [approval], expected, at, typeIndex)).toEqual({
            status: 'waiting',
            wait: { ...approval, when: { height: 9_382_882, index: 17 } },
            ahead: [],
        });
        // An operation of another hash is not this creation's.
        const other = { ...step, callHash: `0x${'cd'.repeat(32)}` };
        expect(followCreation([opened], [other], expected, at, typeIndex)).toEqual({
            status: 'absent',
        });
    });

    it('passes an operation that runs in the same extrinsic and goes on behind it', () => {
        const step: CreationStep = { kind: 'multisig', ...RAN };
        expect(followCreation([ran, pureCreated], [step], expected, at, typeIndex)).toEqual({
            status: 'created',
            pure: PURE,
            height: AT,
            extIndex: EXT,
        });
        const behind: CreationStep = {
            kind: 'announce',
            real: publicKeyOf(announced.data[0]),
            delegate: publicKeyOf(announced.data[1]),
            callHash: announced.data[2],
        };
        expect(followCreation([ran, announced], [step, behind], expected, at, typeIndex)).toEqual({
            status: 'waiting',
            wait: {
                kind: 'announcement',
                real: behind.real,
                delegate: behind.delegate,
                callHash: behind.callHash,
                height: AT,
            },
            ahead: [],
        });
    });

    it('never says nothing was made from an event it could not read', () => {
        const step: CreationStep = { kind: 'multisig', multisig: MULTISIG, callHash: OPENED_HASH };
        const garbled = { ...opened, data: ['x', 'y', 'z'] };
        expect(followCreation([garbled], [step], expected, at, typeIndex)).toBe('unreadable');
        const pure = { ...pureCreated, data: ['garbled', ...pureCreated.data.slice(1)] };
        expect(followCreation([pure], [], expected, at, typeIndex)).toBe('unreadable');
    });
});

describe('following a creation from the record it waits on', () => {
    const HASH = callHashOf('0x0a01');
    const wait = {
        kind: 'multisig' as const,
        multisig: MULTISIG,
        callHash: HASH,
        when: { height: 100, index: 2 },
    };
    const operation = (when = wait.when) => ({
        when,
        deposit: 1n,
        depositor: accountSs58(SPAWNER),
        approvals: [accountSs58(SPAWNER)],
    });
    const hashOf = (height: number) => `0x${height.toString(16).padStart(64, '0')}`;
    const heightOf = (hash: string) => parseInt(hash, 16);

    /** A chain where the record is held up to `goneAt` (exclusive), and these events beside it. */
    const chainFor = (input: {
        goneAt: number | null;
        record?: (height: number) => unknown;
        events?: Record<number, { extrinsicIndex: number; event: object }[]>;
        calls?: Record<string, CallNode>;
        finalized?: number;
    }) => {
        const reads: number[] = [];
        const chain: CaptureChain = {
            finalizedHeight: async () => input.finalized ?? 10_000,
            blockHashAt: async height => hashOf(height),
            storageAt: async (hash, pallet, item, ...args) => {
                const height = heightOf(hash);
                reads.push(height);
                if (input.record) return input.record(height);
                expect([pallet, item]).toEqual(['Multisig', 'Multisigs']);
                expect(args[0]).toBe(accountSs58(MULTISIG));
                expect((args[1] as Binary).asHex()).toBe(HASH);
                return input.goneAt === null || height < input.goneAt ? operation() : undefined;
            },
            blockEvents: async hash => (input.events?.[heightOf(hash)] ?? []) as never,
            extrinsicCallAt: async (hash, index) =>
                input.calls?.[`${heightOf(hash)}:${index}`] ?? null,
            proxyTypeIndexOf: typeIndex,
        };
        return { chain, reads };
    };
    const approvedHere = {
        section: 'multisig',
        method: 'MultisigApproval',
        data: [accountSs58(SPAWNER), '{"height":100,"index":2}', accountSs58(MULTISIG), HASH],
    };
    const runs = (multisig = wait.multisig, callHash = wait.callHash) => ({
        section: 'multisig',
        method: 'MultisigExecuted',
        data: [
            accountSs58(SPAWNER),
            '{"height":100,"index":2}',
            accountSs58(multisig),
            callHash,
            'Ok',
        ],
    });

    it('waits while the record is on the finalized head', async () => {
        const { chain } = chainFor({ goneAt: null });
        await expect(
            captureCreation(chain, { wait, ahead: [], lastSeen: 100, expected })
        ).resolves.toEqual({ status: 'still', seenAt: 10_000 });
    });

    it('finds the block it went in by halving, a month of blocks in about log2 reads', async () => {
        const goneAt = 7_321;
        const { chain, reads } = chainFor({ goneAt, events: { [goneAt]: [] } });
        await expect(
            captureCreation(chain, { wait, ahead: [], lastSeen: 100, expected })
        ).resolves.toEqual({ status: 'absent' });
        // The finalized head, the block it was last seen in, and the halving between them.
        expect(reads.length).toBeLessThanOrEqual(Math.ceil(Math.log2(10_000 - 100)) + 2);
        // The last block it was held in and the first it was gone in are both read.
        expect(reads).toContain(goneAt);
        expect(reads).toContain(goneAt - 1);
    });

    it('takes the T1 pure where its operation ran, at the very block and extrinsic it was made', async () => {
        const { chain } = chainFor({
            goneAt: AT,
            finalized: AT + 50,
            events: {
                [AT]: [
                    { extrinsicIndex: EXT, event: runs() },
                    { extrinsicIndex: EXT, event: pureCreated },
                ],
            },
        });
        await expect(
            captureCreation(chain, { wait, ahead: [], lastSeen: AT - 40, expected })
        ).resolves.toEqual({ status: 'created', pure: PURE, height: AT, extIndex: EXT });
        // The same events at another extrinsic do not derive the pure: nothing is taken.
        const { chain: misplaced } = chainFor({
            goneAt: AT,
            finalized: AT + 50,
            events: {
                [AT]: [
                    { extrinsicIndex: EXT + 1, event: runs() },
                    { extrinsicIndex: EXT + 1, event: pureCreated },
                ],
            },
        });
        await expect(
            captureCreation(misplaced, { wait, ahead: [], lastSeen: AT - 40, expected })
        ).resolves.toEqual({ status: 'unknown' });
    });

    it('takes a run later in the very block it was approved in: gone already there', async () => {
        // A block's state is after it: approved at AT, then run by another signatory at AT.
        const { chain } = chainFor({
            goneAt: AT,
            finalized: AT + 50,
            events: {
                [AT]: [
                    { extrinsicIndex: EXT - 1, event: approvedHere },
                    { extrinsicIndex: EXT, event: runs() },
                    { extrinsicIndex: EXT, event: pureCreated },
                ],
            },
        });
        await expect(
            captureCreation(chain, { wait, ahead: [], lastSeen: AT, expected })
        ).resolves.toEqual({ status: 'created', pure: PURE, height: AT, extIndex: EXT });
    });

    it('cannot say where it went from a node behind the block it was last seen in', async () => {
        const { chain, reads } = chainFor({ goneAt: 500, finalized: 400 });
        await expect(
            captureCreation(chain, { wait, ahead: [], lastSeen: 450, expected })
        ).resolves.toEqual({ status: 'unknown' });
        expect(reads).toEqual([]);
    });

    it('says nothing was made when the operation went without running: cancelled', async () => {
        const { chain } = chainFor({ goneAt: 500, events: { 500: [] } });
        await expect(
            captureCreation(chain, { wait, ahead: [], lastSeen: 100, expected })
        ).resolves.toEqual({ status: 'absent' });
        // Another operation run in that block is not this one.
        const { chain: other } = chainFor({
            goneAt: 500,
            events: { 500: [{ extrinsicIndex: 1, event: runs(MULTISIG, `0x${'ee'.repeat(32)}`) }] },
        });
        await expect(
            captureCreation(other, { wait, ahead: [], lastSeen: 100, expected })
        ).resolves.toEqual({ status: 'absent' });
    });

    it('is not fooled by the same call opened again: only its own `when` holds', async () => {
        // Run at 400; the same call opened anew at 450 holds its hash again under a later `when`.
        const { chain, reads } = chainFor({
            goneAt: null,
            record: height =>
                height < 400
                    ? operation()
                    : height < 450
                      ? undefined
                      : operation({ height: 450, index: 0 }),
            events: { 400: [{ extrinsicIndex: 3, event: runs() }] },
        });
        await expect(
            captureCreation(chain, { wait, ahead: [], lastSeen: 100, expected })
        ).resolves.toEqual({ status: 'absent' });
        expect(reads).toContain(400);
    });

    it('moves on to the announcement the operation made, from the block it was made in', async () => {
        const behind: CreationStep = {
            kind: 'announce',
            real: SPAWNER,
            delegate: MULTISIG,
            callHash: callHashOf('0x0b02'),
        };
        const made = {
            section: 'proxy',
            method: 'Announced',
            data: [accountSs58(SPAWNER), accountSs58(MULTISIG), behind.callHash],
        };
        const { chain } = chainFor({
            goneAt: 800,
            events: {
                800: [
                    { extrinsicIndex: 2, event: runs() },
                    { extrinsicIndex: 2, event: made },
                ],
            },
        });
        await expect(
            captureCreation(chain, { wait, ahead: [behind], lastSeen: 100, expected })
        ).resolves.toEqual({
            status: 'waiting',
            wait: {
                kind: 'announcement',
                real: SPAWNER,
                delegate: MULTISIG,
                callHash: behind.callHash,
                height: 800,
            },
            ahead: [],
        });
    });

    it('takes an announced creation only from the extrinsic that ran the announced call', async () => {
        const call: CallNode = { pallet: 'Proxy', call: 'create_pure', hex: '0x0c03', inner: [] };
        const announcement = {
            kind: 'announcement' as const,
            real: SPAWNER,
            delegate: MULTISIG,
            callHash: callHashOf(call.hex),
            height: AT - 30,
        };
        const record = (height: number) => [
            height < AT
                ? [
                      {
                          real: accountSs58(SPAWNER),
                          call_hash: Binary.fromHex(announcement.callHash),
                          height: AT - 30,
                      },
                  ]
                : [],
            0n,
        ];
        const events = { [AT]: [{ extrinsicIndex: EXT, event: pureCreated }] };
        const runner: CallNode = {
            pallet: 'Proxy',
            call: 'proxy_announced',
            hex: '0x00',
            inner: [call],
        };
        const { chain } = chainFor({
            goneAt: null,
            record,
            events,
            finalized: AT + 20,
            calls: { [`${AT}:${EXT}`]: runner },
        });
        await expect(
            captureCreation(chain, { wait: announcement, ahead: [], lastSeen: AT - 30, expected })
        ).resolves.toEqual({ status: 'created', pure: PURE, height: AT, extIndex: EXT });
        // The same block, the announcement rejected and a pure made by another call: not taken.
        const other: CallNode = { pallet: 'Proxy', call: 'create_pure', hex: '0x0c03', inner: [] };
        const { chain: rejected } = chainFor({
            goneAt: null,
            record,
            events,
            finalized: AT + 20,
            calls: { [`${AT}:${EXT}`]: other },
        });
        await expect(
            captureCreation(rejected, {
                wait: announcement,
                ahead: [],
                lastSeen: AT - 30,
                expected,
            })
        ).resolves.toEqual({ status: 'absent' });
        // A node that cannot give an extrinsic its events name is not read as another call.
        const { chain: blind } = chainFor({ goneAt: null, record, events, finalized: AT + 20 });
        await expect(
            captureCreation(blind, { wait: announcement, ahead: [], lastSeen: AT - 30, expected })
        ).resolves.toEqual({ status: 'unknown' });
    });

    it('lets a node’s refusal of old state through, for the caller to tell it apart', async () => {
        const { chain } = chainFor({ goneAt: 500 });
        const pruned: CaptureChain = {
            ...chain,
            storageAt: async (hash, ...rest) => {
                if (parseInt(hash, 16) < 10_000) throw new Error('State already discarded for 0x…');
                return chain.storageAt(hash, ...rest);
            },
        };
        await expect(
            captureCreation(pruned, { wait, ahead: [], lastSeen: 100, expected })
        ).rejects.toThrow('State already discarded');
    });
});
