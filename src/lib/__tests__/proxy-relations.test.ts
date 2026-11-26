import { hexToU8a, u8aToHex } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import { basketBuyKeys } from '../basket-buy';
import { coldkeySwapKeys, coldkeySwapStateOf } from '../chain-guards';
import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import { decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import {
    publicKeyOf,
    readAccountBalances,
    readAnnouncements,
    readHotkeyOwners,
    readMultisigOperations,
    readProxies,
    readRouteGuards,
    type PinnedStateReader,
} from '../proxy-relations';
import { createSubtensorStorageCodec } from '../subtensor-storage-codec';
import state from './fixtures/proxy-chain-state-479.json';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const storage = createSubtensorStorageCodec(subtensorMetadata479());

/** A reader over the captured Finney state, recording every key it is asked for. */
function capturedReader(values: Record<string, string | null>) {
    const asked: string[] = [];
    const reader: PinnedStateReader = {
        genesisHash: `0x${'2f'.repeat(32)}`,
        blockHash: state.blockHash,
        specVersion: 479,
        blockNumber: 9_000_000,
        storage,
        getStorageBatch: async keys => {
            asked.push(...keys);
            return new Map(keys.map(key => [key, values[key] ?? null]));
        },
        getKeysPaged: async (prefix, count, start) =>
            Object.keys(values)
                .filter(key => key.startsWith(prefix) && key > start)
                .sort()
                .slice(0, count),
    };
    return { reader, asked };
}

const entriesOf = (name: keyof typeof state.entries) =>
    Object.fromEntries(state.entries[name] as [string, string | null][]);

/** The account a `Twox64Concat` map key ends in. */
const accountOfKey = (key: string) => u8aToHex(hexToU8a(key).slice(-32));

// Chain constants (runtime/src/lib.rs, live on 479): what the readers' deposits must add up to.
const PROXY_DEPOSIT_BASE = 60_000_000n;
const PROXY_DEPOSIT_FACTOR = 33_000_000n;
const ANNOUNCEMENT_DEPOSIT_BASE = 36_000_000n;
const ANNOUNCEMENT_DEPOSIT_FACTOR = 68_000_000n;
const MULTISIG_DEPOSIT_BASE = 132_000_000n;
const MULTISIG_DEPOSIT_FACTOR = 32_000_000n;

describe('proxy relations read from captured Finney state (block 9 286 540)', () => {
    it("reads every account's proxies, with the deposit the chain's formula gives", async () => {
        const values = entriesOf('proxies');
        const { reader } = capturedReader(values);
        const accounts = Object.keys(values).map(accountOfKey);
        expect(accounts.length).toBeGreaterThan(0);
        const read = await readProxies(reader, accounts);
        for (const account of accounts) {
            const proxies = read.get(account)!;
            expect(proxies.relations.length).toBeGreaterThan(0);
            expect(proxies.depositRao).toBe(
                PROXY_DEPOSIT_BASE + PROXY_DEPOSIT_FACTOR * BigInt(proxies.relations.length)
            );
            for (const relation of proxies.relations) {
                expect(relation.delegate).toMatch(/^0x[0-9a-f]{64}$/);
                expect(typeof relation.proxyType).toBe('string');
                expect(Number.isInteger(relation.delay)).toBe(true);
            }
        }
    });

    it("asks for the same key whatever the account's spelling, and reads an absent one empty", async () => {
        const values = entriesOf('proxies');
        const account = accountOfKey(Object.keys(values)[0]);
        const { reader, asked } = capturedReader(values);
        const absent = `0x${'ab'.repeat(32)}`;
        const read = await readProxies(reader, [account, encodeAddress(account, 42), absent]);
        expect(new Set(asked.slice(0, 2)).size).toBe(1);
        expect(read.get(absent)).toEqual({ relations: [], depositRao: 0n });
    });

    it("reads every delegate's announcements, with the deposit the chain's formula gives", async () => {
        const values = entriesOf('announcements');
        const { reader } = capturedReader(values);
        const delegates = Object.keys(values).map(accountOfKey);
        const read = await readAnnouncements(reader, delegates);
        for (const delegate of delegates) {
            const { announcements, depositRao } = read.get(delegate)!;
            expect(announcements.length).toBeGreaterThan(0);
            expect(depositRao).toBe(
                ANNOUNCEMENT_DEPOSIT_BASE +
                    ANNOUNCEMENT_DEPOSIT_FACTOR * BigInt(announcements.length)
            );
            for (const announcement of announcements) {
                expect(announcement.callHash).toMatch(/^0x[0-9a-f]{64}$/);
                expect(announcement.height).toBeLessThanOrEqual(state.blockNumber);
            }
        }
    });

    it("reads a multisig's pending operations from one prefix scan", async () => {
        const values = entriesOf('multisigs');
        const { reader } = capturedReader(values);
        // A `Multisigs` key: prefix 32, Twox64Concat(account) 8 + 32, then the call hash part.
        const multisigs = [
            ...new Set(Object.keys(values).map(key => u8aToHex(hexToU8a(key).slice(40, 72)))),
        ];
        let seen = 0;
        for (const multisig of multisigs) {
            const operations = await readMultisigOperations(reader, multisig);
            seen += operations.length;
            for (const operation of operations) {
                expect(operation.callHash).toMatch(/^0x[0-9a-f]{64}$/);
                expect(operation.when.height).toBeLessThanOrEqual(state.blockNumber);
                // The depositor opened it, so it is the first approval.
                expect(operation.approvals).toContain(operation.depositor);
                // base + factor × threshold, threshold ≥ 2: the threshold is recoverable from it.
                const over = operation.depositRao - MULTISIG_DEPOSIT_BASE;
                expect(over % MULTISIG_DEPOSIT_FACTOR).toBe(0n);
                expect(over / MULTISIG_DEPOSIT_FACTOR).toBeGreaterThanOrEqual(2n);
            }
        }
        expect(seen).toBe(Object.keys(values).length);
    });

    it('reads no operations for a multisig with nothing pending', async () => {
        const { reader } = capturedReader(entriesOf('multisigs'));
        await expect(readMultisigOperations(reader, `0x${'cd'.repeat(32)}`)).resolves.toEqual([]);
    });
});

describe('route guards', () => {
    const alice = '0xd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d';
    const bob = '0x8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a48';

    it('uses the same coldkey swap keys the basket buy checks', () => {
        const bytes = hexToU8a(alice);
        expect(basketBuyKeys.coldkeySwapAnnouncement(bytes)).toBe(
            coldkeySwapKeys.announcement(bytes)
        );
        expect(basketBuyKeys.coldkeySwapDispute(bytes)).toBe(coldkeySwapKeys.dispute(bytes));
    });

    it('reads a dispute as the block it was set at: any block disputes, block zero locks', () => {
        expect(coldkeySwapStateOf(null, null)).toBe('none');
        expect(coldkeySwapStateOf('0x01', null)).toBe('announced');
        // A dispute refuses everything, announced or not (spec 482).
        expect(coldkeySwapStateOf('0x01', '0x2a000000')).toBe('disputed');
        expect(coldkeySwapStateOf(null, '0x2a000000')).toBe('disputed');
        // The root lock: a dispute kept at block zero.
        expect(coldkeySwapStateOf(null, '0x00000000')).toBe('locked');
        expect(coldkeySwapStateOf('0x01', '0x00000000')).toBe('locked-announced');
        // Not a block: not guessed.
        expect(coldkeySwapStateOf(null, '0x01')).toBeUndefined();
    });

    it('checks every account on the route and safe mode in one read', async () => {
        const values: Record<string, string | null> = {
            [coldkeySwapKeys.announcement(hexToU8a(bob))]: '0x01',
            [storage.key('SafeMode', 'EnteredUntil')]: '0x40420f00',
        };
        const { reader, asked } = capturedReader(values);
        const guards = await readRouteGuards(reader, [alice, encodeAddress(bob, 42), alice]);
        expect(guards.coldkeySwap.get(alice)).toBe('none');
        expect(guards.coldkeySwap.get(bob)).toBe('announced');
        expect(guards.safeModeUntil).toBe(1_000_000);
        // One batch: safe mode plus both swap keys of each distinct account.
        expect(asked).toHaveLength(5);
    });

    it('leaves an account whose dispute does not read as a block unknown', async () => {
        const { reader } = capturedReader({
            [coldkeySwapKeys.dispute(hexToU8a(bob))]: '0x01',
            [coldkeySwapKeys.dispute(hexToU8a(publicKeyOf(alice)))]: '0x00000000',
        });
        const guards = await readRouteGuards(reader, [alice, encodeAddress(bob, 42)]);
        expect(guards.coldkeySwap.get(publicKeyOf(alice))).toBe('locked');
        expect(guards.coldkeySwap.has(bob)).toBe(false);
    });

    it('reads safe mode as off on the captured block', async () => {
        const { reader } = capturedReader(entriesOf('safeModeEnteredUntil'));
        expect((await readRouteGuards(reader, [alice])).safeModeUntil).toBeNull();
    });
});

describe('account spellings', () => {
    it('names an account by its public key, from SS58 or hex', () => {
        const key = '0x44966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f826';
        expect(publicKeyOf('5Dcdnzwe316d2tnReWmta1PuiQMeyDJUvrRYnZoMCVtNUbr6')).toBe(key);
        expect(publicKeyOf(key.toUpperCase().replace('0X', '0x'))).toBe(key);
    });
});

describe('balances and hotkey owners, read on the pinned block', () => {
    const builder = getDynamicBuilder(
        getLookupFn(unifyMetadata(decAnyMetadata(subtensorMetadata479())))
    );
    const holder = `0x${'1a'.repeat(32)}`;
    const empty = `0x${'1b'.repeat(32)}`;
    const hotkey = `0x${'1c'.repeat(32)}`;
    const coldkey = `0x${'1d'.repeat(32)}`;
    const ss58 = (key: string) => encodeAddress(hexToU8a(key), 42);

    it('reads free, reserved and frozen exactly; an account never seen holds nothing', async () => {
        const accountValue = builder.buildStorage('System', 'Account').value.enc({
            nonce: 3,
            consumers: 1,
            providers: 1,
            sufficients: 0,
            data: {
                free: 18_446_744_073_709_551_615n,
                reserved: 93_000_000n,
                frozen: 7n,
                flags: 170_141_183_460_469_231_731_687_303_715_884_105_728n,
            },
        }) as unknown as string;
        const { reader } = capturedReader({
            [storage.key('System', 'Account', ss58(holder))]: accountValue,
        });
        const read = await readAccountBalances(reader, [holder, ss58(empty)]);
        expect(read.get(holder)).toEqual({
            free: 18_446_744_073_709_551_615n,
            reserved: 93_000_000n,
            frozen: 7n,
        });
        expect(read.get(empty)).toEqual({ free: 0n, reserved: 0n, frozen: 0n });
    });

    it('a hotkey has an owner only when one is stored, never the default account', async () => {
        const ownerValue = builder
            .buildStorage('SubtensorModule', 'Owner')
            .value.enc(ss58(coldkey)) as unknown as string;
        const { reader } = capturedReader({
            [storage.key('SubtensorModule', 'Owner', ss58(hotkey))]: ownerValue,
        });
        const owners = await readHotkeyOwners(reader, [hotkey, empty]);
        expect(owners.get(hotkey)).toBe(coldkey);
        expect(owners.get(empty)).toBeNull();
    });
});
