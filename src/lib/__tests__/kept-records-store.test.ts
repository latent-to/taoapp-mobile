/**
 * Removing what past backups kept: a kept record goes by `forgetAccountRecords`, its imported
 * call data staying behind as unowned data, and `dropUnownedPackage` removes what the unowned
 * judgement counts, re-reading the wallet list inside the queue and telling every subscriber.
 * `countUnownedPackage` is the same judgement without the write, so the page can never disagree
 * with the sweep.
 */

let mockStorage: Record<string, string> = {};
let mockWallets: { address: string }[] = [];
let mockWalletsUnreadable = false;
let mockDevOn: string[] = [];
let mockSwitchesUnreadable = false;

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockStorage[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockStorage[key] ?? null),
    },
}));
jest.mock('@/src/lib/wallet-store', () => ({
    getWallets: jest.fn(async () => mockWallets),
    assertWalletListReads: jest.fn(async () => {
        if (mockWalletsUnreadable) throw new SyntaxError('unreadable list');
    }),
}));
jest.mock('@/src/lib/dev-accounts', () => ({
    switchedOnDevAddresses: jest.fn(async () => {
        if (mockSwitchesUnreadable) throw new Error('unreadable switches');
        return mockDevOn;
    }),
}));
let mockActive: Record<string, unknown> | null = null;
jest.mock('@/src/lib/network-boundaries', () => ({
    getActiveNetworkScope: () => {
        if (!mockActive) throw new Error('no network');
        return mockActive;
    },
}));

import { encodeAddress } from '@polkadot/util-crypto';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import type { NetworkCacheScope } from '../network-cache-scope';
import { keptRecordFacts } from '../removal-facts';
import { type RecoveryPackage } from '../wallet-recovery';
import {
    forgetAccountRecords,
    isFreshOwnMark,
    keepOwnPreimage,
    loadRecoveryPackage,
    subscribeRecoveryPackage,
    countUnownedPackage,
    dropUnownedPackage,
    WALLET_RECOVERY_KEY,
} from '../wallet-recovery-store';

const FINNEY = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
const TESTNET = TAO_NETWORK_PROFILES.testnet.expectedGenesisHash;
const addr = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
const stored = addr(1);
const record = addr(2);
// A call whose hash the store accepts: hash(bytes) must match, so use keepOwnPreimage's own
// hashing by storing precomputed pairs below instead of writing through the gate.
const hash = (byte: number) => `0x${byte.toString(16).padStart(2, '0').repeat(32)}`;

const seed = (pkg: RecoveryPackage) => {
    mockStorage[WALLET_RECOVERY_KEY] = JSON.stringify(pkg);
};

const basePackage = (): RecoveryPackage => ({
    schema: 1,
    accounts: {
        [record]: {
            address: record,
            id: 'kept',
            label: 'Kept multisig',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: 'multisig', signatories: [addr(5), addr(6)], threshold: 2 },
        },
    },
    quarantine: [{ source: 'backup', genesis: null, path: 'x', issue: 'malformed', raw: 1 }],
    networks: {
        [FINNEY]: {
            pureMetas: {},
            multisigPreimages: {
                [`${record}:${hash(1)}`]: '0x01',
                [`${stored}:${hash(2)}`]: '0x02',
            },
            announcementPreimages: { [hash(9)]: '0x09' },
            blob: {
                pendingAnnouncements: [
                    { id: 'runs', delegateAddress: record, callHash: hash(9) },
                    { id: 'fronted', delegateAddress: stored, multisigAddress: record },
                ],
            },
        },
    },
});

const scope = (): NetworkCacheScope => ({
    generation: 7,
    genesisHash: FINNEY,
    backendIdentity: 'none',
    customSessionId: null,
    persistence: 'persistent',
});

beforeEach(() => {
    mockStorage = {};
    mockWallets = [{ address: stored }];
    mockWalletsUnreadable = false;
    mockDevOn = [];
    mockSwitchesUnreadable = false;
    mockActive = {
        generation: 7,
        expectedGenesisHash: FINNEY,
        verifiedGenesisHash: FINNEY,
        apiBaseUrl: null,
        persistence: 'persistent',
        customSessionId: null,
    };
});

describe('removing a kept record', () => {
    it('takes the definition and its rows, and leaves its imported call data', async () => {
        seed(basePackage());
        await expect(forgetAccountRecords(record, 'durable')).resolves.toBe(true);
        const pkg = await loadRecoveryPackage();
        expect(pkg.accounts).toEqual({});
        const slice = pkg.networks[FINNEY];
        // Brought by a file: it stays, unowned, until the person sweeps it.
        expect(slice.multisigPreimages[`${record}:${hash(1)}`]).toBe('0x01');
        // The row it runs goes; the row it only fronts stays.
        expect((slice.blob.pendingAnnouncements as { id: string }[]).map(row => row.id)).toEqual([
            'fronted',
        ]);
        expect(slice.announcementPreimages).toEqual({ [hash(9)]: '0x09' });
    });

    it('resolves false, writing nothing, on an unreadable file', async () => {
        mockStorage[WALLET_RECOVERY_KEY] = '{broken';
        await expect(forgetAccountRecords(record, 'durable')).resolves.toBe(false);
        expect(mockStorage[WALLET_RECOVERY_KEY]).toBe('{broken');
    });
});

describe('isFreshOwnMark', () => {
    const call = '0x05030004';
    const { callHashOf } = jest.requireActual('../wallet-recovery') as {
        callHashOf: (hex: string) => string;
    };
    const mark = (multisig: string) => `m:${multisig}:${callHashOf(call)}`;
    const keep = (at: NetworkCacheScope, multisig: string) =>
        keepOwnPreimage(at, { kind: 'multisig', multisig, callHash: callHashOf(call) }, call);

    it('reads a mark kept on the durable network, on that genesis alone', async () => {
        seed(basePackage());
        await keep(scope(), addr(10));
        expect(isFreshOwnMark(FINNEY, mark(addr(10)))).toBe(true);
        expect(isFreshOwnMark(TESTNET, mark(addr(10)))).toBe(false);
    });
});

describe('what the confirmation says against what the removal does', () => {
    it('counts exactly what goes and what stays', async () => {
        const pkg = basePackage();
        const slice = pkg.networks[FINNEY];
        slice.multisigPreimages[`${record}:${hash(4)}`] = '0x04';
        const blob = slice.blob as Record<string, unknown>;
        blob.taoappOwnPreimages = [`m:${record}:${hash(4)}`];
        blob.pendingOperations = [
            { id: 'setup', kind: 'pure_proxy_setup', data: { pureAddress: record } },
            { id: 'later', kind: 'later_kind', data: { pureAddress: record } },
        ];
        seed(pkg);
        const facts = keptRecordFacts(record, pkg, [], {}, isFreshOwnMark);
        // Said to go: its own call data, the row it runs, the setup naming it.
        expect(facts.callDataOwn).toBe(1);
        expect(facts.namedRows).toBe(2);
        // Said to stay: the call data it did not write.
        expect(facts.callDataImported).toBe(1);

        await forgetAccountRecords(record, 'durable');
        const after = (await loadRecoveryPackage()).networks[FINNEY];
        expect(after.multisigPreimages[`${record}:${hash(4)}`]).toBeUndefined();
        expect(after.multisigPreimages[`${record}:${hash(1)}`]).toBe('0x01');
        expect((after.blob.pendingAnnouncements as { id: string }[]).map(row => row.id)).toEqual([
            'fronted',
        ]);
        expect((after.blob.pendingOperations as { id: string }[]).map(row => row.id)).toEqual([
            'later',
        ]);
    });
});

describe('dropUnownedPackage', () => {
    it('refuses while the wallet list does not read: nothing is judged ownerless by it', async () => {
        seed(basePackage());
        const before = mockStorage[WALLET_RECOVERY_KEY];
        mockWalletsUnreadable = true;
        await expect(countUnownedPackage()).rejects.toThrow('unreadable list');
        await expect(dropUnownedPackage(true)).rejects.toThrow('unreadable list');
        expect(mockStorage[WALLET_RECOVERY_KEY]).toBe(before);
    });

    it('re-reads the wallet list inside its write: an account added meanwhile keeps its data', async () => {
        const added = addr(12);
        const pkg = basePackage();
        pkg.networks[FINNEY].multisigPreimages[`${added}:${hash(3)}`] = '0x03';
        seed(pkg);
        await expect(countUnownedPackage()).resolves.toEqual({ orphaned: 1, unreadable: 1 });
        mockWallets = [{ address: stored }, { address: added }];
        await expect(dropUnownedPackage(false)).resolves.toEqual({ orphaned: 0, unreadable: 0 });
        const slice = (await loadRecoveryPackage()).networks[FINNEY];
        expect(slice.multisigPreimages[`${added}:${hash(3)}`]).toBe('0x03');
    });

    it('a dev account switched on keeps its data, shown or not', async () => {
        const alice = addr(13);
        const pkg = basePackage();
        pkg.networks[FINNEY].multisigPreimages[`${alice}:${hash(5)}`] = '0x05';
        seed(pkg);
        await expect(countUnownedPackage()).resolves.toEqual({ orphaned: 1, unreadable: 1 });
        mockDevOn = [alice];
        await expect(countUnownedPackage()).resolves.toEqual({ orphaned: 0, unreadable: 1 });
        await dropUnownedPackage(true);
        const slice = (await loadRecoveryPackage()).networks[FINNEY];
        expect(slice.multisigPreimages[`${alice}:${hash(5)}`]).toBe('0x05');
    });

    it('refuses while the dev account switches do not read, writing nothing', async () => {
        seed(basePackage());
        const before = mockStorage[WALLET_RECOVERY_KEY];
        mockSwitchesUnreadable = true;
        await expect(countUnownedPackage()).rejects.toThrow('unreadable switches');
        await expect(dropUnownedPackage(true)).rejects.toThrow('unreadable switches');
        expect(mockStorage[WALLET_RECOVERY_KEY]).toBe(before);
    });

    it('takes quarantine only when asked, and tells subscribers only when something left', async () => {
        seed(basePackage());
        const told = jest.fn();
        const stop = subscribeRecoveryPackage(told);
        await expect(countUnownedPackage()).resolves.toEqual({ orphaned: 0, unreadable: 1 });
        await expect(dropUnownedPackage(false)).resolves.toEqual({ orphaned: 0, unreadable: 0 });
        expect(told).not.toHaveBeenCalled();
        expect((await loadRecoveryPackage()).quarantine).toHaveLength(1);
        await expect(dropUnownedPackage(true)).resolves.toEqual({ orphaned: 0, unreadable: 1 });
        stop();
        expect(told).toHaveBeenCalled();
        const pkg = await loadRecoveryPackage();
        expect(pkg.quarantine).toEqual([]);
        expect(pkg.networks[FINNEY].multisigPreimages[`${record}:${hash(1)}`]).toBe('0x01');
    });

    it('a record forgotten first leaves its data unowned for the next sweep', async () => {
        seed(basePackage());
        await forgetAccountRecords(record, 'durable');
        // What it left: its imported call data and the row it fronted.
        const counts = await dropUnownedPackage(false);
        expect(counts.orphaned).toBe(2);
        const slice = (await loadRecoveryPackage()).networks[FINNEY];
        expect(slice.blob.pendingAnnouncements).toEqual([]);
        // The stored account's call data is untouched; row-less announcement bytes stay.
        expect(slice.multisigPreimages).toEqual({ [`${stored}:${hash(2)}`]: '0x02' });
        expect(slice.announcementPreimages).toEqual({ [hash(9)]: '0x09' });
    });

    it('takes the unreadable bucket only when asked, and refuses an unreadable file', async () => {
        const pkg = basePackage();
        // An entry no reading can attribute.
        (pkg.networks[FINNEY].blob as Record<string, unknown>).pendingOperations = [
            { id: 'mystery', kind: 'later_kind', data: {} },
        ];
        seed(pkg);
        await expect(dropUnownedPackage(false)).resolves.toEqual({ orphaned: 0, unreadable: 0 });
        let slice = (await loadRecoveryPackage()).networks[FINNEY];
        expect((slice.blob.pendingOperations as { id: string }[]).map(row => row.id)).toEqual([
            'mystery',
        ]);
        await expect(dropUnownedPackage(true)).resolves.toEqual({ orphaned: 0, unreadable: 2 });
        slice = (await loadRecoveryPackage()).networks[FINNEY];
        expect(slice.blob.pendingOperations).toEqual([]);

        mockStorage[WALLET_RECOVERY_KEY] = '{broken';
        await expect(dropUnownedPackage(false)).rejects.toThrow();
    });

    it('a stale own mark protects nothing: the bytes go once the hour passes', async () => {
        jest.useFakeTimers();
        try {
            const call = '0x05030004';
            const { callHashOf } = jest.requireActual('../wallet-recovery') as {
                callHashOf: (hex: string) => string;
            };
            const gone = addr(7);
            const pkg = basePackage();
            pkg.networks[FINNEY].multisigPreimages[`${gone}:${callHashOf(call)}`] = call;
            (pkg.networks[FINNEY].blob as Record<string, unknown>).taoappOwnPreimages = [
                `m:${gone}:${callHashOf(call)}`,
            ];
            seed(pkg);
            // Freshen the mark through the gate, then let the hour pass.
            await keepOwnPreimage(
                scope(),
                { kind: 'multisig', multisig: gone, callHash: callHashOf(call) },
                call
            );
            await expect(dropUnownedPackage(false)).resolves.toEqual({
                orphaned: 0,
                unreadable: 0,
            });
            let slice = (await loadRecoveryPackage()).networks[FINNEY];
            expect(slice.multisigPreimages[`${gone}:${callHashOf(call)}`]).toBe(call);
            jest.advanceTimersByTime(61 * 60 * 1000);
            await expect(dropUnownedPackage(false)).resolves.toEqual({
                orphaned: 1,
                unreadable: 0,
            });
            slice = (await loadRecoveryPackage()).networks[FINNEY];
            expect(slice.multisigPreimages[`${gone}:${callHashOf(call)}`]).toBeUndefined();
            expect(slice.blob.taoappOwnPreimages).toEqual([]);
        } finally {
            jest.useRealTimers();
        }
    });
});
