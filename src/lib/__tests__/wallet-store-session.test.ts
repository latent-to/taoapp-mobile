/**
 * A memory-only network's rows: held for its session in memory, never written to disk, gone when
 * the session ends — and a stored row is never changed on disk by what a session gives it.
 */
let mockStorage: Record<string, string> = {};
let mockActive: Record<string, unknown> | null = null;

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockStorage[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockStorage[key] ?? null),
        removeItem: jest.fn(async (key: string) => {
            delete mockStorage[key];
        }),
    },
}));

jest.mock('@/src/lib/network-boundaries', () => ({
    getActiveNetworkScope: () => {
        if (!mockActive) throw new Error('no network');
        return mockActive;
    },
}));

import { encodeAddress } from '@polkadot/util-crypto';
import { disposeCustomSessionCaches, type NetworkCacheScope } from '../network-cache-scope';
import {
    addWallet,
    attachSignerToWatched,
    getDurableWallets,
    getWallets,
    isSessionRow,
    keepSessionRow,
    removeWallet,
    renameWallet,
    subscribeWallets,
    updateWallet,
} from '../wallet-store';
import { deriveMultisigAddress } from '../wallet-recovery';
import type { StoredWallet } from '@/src/types/wallet';

const GENESIS = `0x${'ab'.repeat(32)}`;
const address = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
const MULTISIG = {
    v: 1,
    kind: 'multisig',
    signatories: [address(3), address(4)],
    threshold: 2,
} as const;
const MULTISIG_ADDRESS = deriveMultisigAddress(MULTISIG.signatories, MULTISIG.threshold);
const watched = (id: string, byte: number): StoredWallet => ({
    id,
    label: id,
    source: 'viewonly',
    address: address(byte),
    createdAt: '2026-10-29T00:00:00.000Z',
});

const session: NetworkCacheScope = {
    generation: 3,
    genesisHash: GENESIS,
    backendIdentity: 'none',
    customSessionId: 'custom-s',
    persistence: 'memory-only',
};

function activate(scope: NetworkCacheScope) {
    mockActive = {
        generation: scope.generation,
        expectedGenesisHash: scope.genesisHash,
        verifiedGenesisHash: scope.genesisHash,
        apiBaseUrl: null,
        persistence: scope.persistence,
        customSessionId: scope.customSessionId,
    };
}

const stored = () => JSON.parse(mockStorage['@taoapp:wallets'] ?? '[]') as StoredWallet[];

beforeEach(() => {
    mockStorage = {};
    activate(session);
});

afterEach(() => disposeCustomSessionCaches('custom-s'));

describe('a row a memory-only network adds', () => {
    it('is listed, never stored, and gone when the session ends', async () => {
        const told = jest.fn();
        const leave = subscribeWallets(told);
        await addWallet(watched('session-row', 1), { scope: session });
        expect(stored()).toEqual([]);
        expect((await getWallets()).map(row => [row.id, row.ephemeral])).toEqual([
            ['session-row', true],
        ]);
        expect(await getDurableWallets()).toEqual([]);
        disposeCustomSessionCaches('custom-s');
        expect(await getWallets()).toEqual([]);
        expect(told).toHaveBeenCalledTimes(2);
        leave();
    });

    it('is renamed and removed in the session, the stored list untouched', async () => {
        await addWallet(watched('kept', 2));
        await addWallet(watched('session-row', 1), { scope: session });
        const before = mockStorage['@taoapp:wallets'];
        await renameWallet('session-row', 'Renamed');
        expect((await getWallets()).find(row => row.id === 'session-row')?.label).toBe('Renamed');
        await removeWallet('session-row');
        expect(mockStorage['@taoapp:wallets']).toBe(before);
        expect((await getWallets()).map(row => row.id)).toEqual(['kept']);
    });

    it('is stored, without its mark, once a key is imported over it', async () => {
        await addWallet(watched('session-row', 1), { scope: session });
        await updateWallet('session-row', { source: 'imported', cryptoType: 'sr25519' });
        expect(stored().map(row => [row.id, row.source, row.ephemeral])).toEqual([
            ['session-row', 'imported', undefined],
        ]);
        disposeCustomSessionCaches('custom-s');
        expect((await getWallets()).map(row => row.id)).toEqual(['session-row']);
    });

    it('is refused when queued behind another write and its network is left meanwhile', async () => {
        const first = addWallet(watched('first', 1), { scope: session });
        const queued = addWallet(watched('second', 2), { scope: session });
        activate({ ...session, generation: 4 });
        await expect(first).rejects.toThrow('The network changed.');
        await expect(queued).rejects.toThrow('The network changed.');
        expect(await getWallets()).toEqual([]);
    });

    it('is refused once its network is no longer in view', async () => {
        activate({ ...session, generation: 4 });
        await expect(addWallet(watched('late', 1), { scope: session })).rejects.toThrow(
            'The network changed.'
        );
        expect(await getWallets()).toEqual([]);
    });

    it('is stored with a definition kept for good, a multisig', async () => {
        await addWallet(
            { ...watched('session-row', 9), address: MULTISIG_ADDRESS },
            { scope: session }
        );
        await attachSignerToWatched(
            MULTISIG_ADDRESS,
            { v: 1, kind: 'delegated' },
            { scope: session }
        );
        const kept = await attachSignerToWatched(MULTISIG_ADDRESS, MULTISIG);
        expect(kept?.ephemeral).toBeUndefined();
        expect(stored().map(row => [row.id, row.signer])).toEqual([['session-row', MULTISIG]]);
        disposeCustomSessionCaches('custom-s');
        expect((await getWallets()).map(row => row.id)).toEqual(['session-row']);
    });

    it('is a duplicate of a stored row of the same account', async () => {
        await addWallet(watched('kept', 1));
        await expect(addWallet(watched('again', 1), { scope: session })).rejects.toThrow(
            'already exists'
        );
    });
});

describe('a stored row a memory-only network acts for', () => {
    it('gains the descriptor in the session only', async () => {
        await addWallet(watched('kept', 2));
        const before = mockStorage['@taoapp:wallets'];
        const attached = await attachSignerToWatched(
            address(2),
            { v: 1, kind: 'delegated' },
            { scope: session }
        );
        expect(attached?.signer).toEqual({ v: 1, kind: 'delegated' });
        expect(mockStorage['@taoapp:wallets']).toBe(before);
        expect((await getWallets())[0].signer).toEqual({ v: 1, kind: 'delegated' });
        expect((await getDurableWallets())[0].signer).toBeUndefined();
        disposeCustomSessionCaches('custom-s');
        expect((await getWallets())[0].signer).toBeUndefined();
    });

    it('gives way to a definition kept for good, which is stored', async () => {
        await addWallet({ ...watched('kept', 9), address: MULTISIG_ADDRESS });
        await attachSignerToWatched(
            MULTISIG_ADDRESS,
            { v: 1, kind: 'delegated' },
            { scope: session }
        );
        await attachSignerToWatched(MULTISIG_ADDRESS, MULTISIG);
        expect(stored()[0].signer).toEqual(MULTISIG);
        expect((await getWallets())[0].signer).toEqual(MULTISIG);
    });

    it('is judged as the session sees it by a write kept for good', async () => {
        await addWallet(watched('kept', 2));
        await attachSignerToWatched(address(2), { v: 1, kind: 'delegated' }, { scope: session });
        const before = mockStorage['@taoapp:wallets'];
        // The session already holds a descriptor this one does not replace: nothing is written.
        expect(await attachSignerToWatched(address(2), { v: 1, kind: 'delegated' })).toBeNull();
        expect(mockStorage['@taoapp:wallets']).toBe(before);
    });

    it('is written on disk as before on a durable network', async () => {
        await addWallet(watched('kept', 2));
        const finney = { ...session, customSessionId: null, persistence: 'persistent' as const };
        activate(finney);
        await attachSignerToWatched(address(2), { v: 1, kind: 'delegated' }, { scope: finney });
        expect(stored()[0].signer).toEqual({ v: 1, kind: 'delegated' });
    });
});

describe('a session’s row kept for good', () => {
    const identity = { id: 'from-file', createdAt: '2026-01-01T00:00:00.000Z', label: 'Kept' };

    it('is stored plain under the identity given, what the session proved left to it', async () => {
        await addWallet(watched('session-row', 5), { scope: session });
        await attachSignerToWatched(address(5), { v: 1, kind: 'delegated' }, { scope: session });
        const kept = await keepSessionRow('session-row', { ...identity, pinned: false });
        expect(kept).toMatchObject({ ...identity, pinned: false, signer: { kind: 'delegated' } });
        expect(kept?.ephemeral).toBeUndefined();
        expect(stored()).toEqual([{ ...watched('from-file', 5), ...identity, pinned: false }]);
        expect(isSessionRow('session-row')).toBe(false);
        expect((await getWallets()).map(row => [row.id, row.signer?.kind])).toEqual([
            ['from-file', 'delegated'],
        ]);
        // The session over, the row stays, a plain watched one.
        disposeCustomSessionCaches('custom-s');
        expect((await getWallets()).map(row => [row.id, row.signer])).toEqual([
            ['from-file', undefined],
        ]);
    });

    it('is not kept once it is no session’s row, or its address is stored', async () => {
        expect(await keepSessionRow('nowhere', identity)).toBeNull();
        await addWallet(watched('stored', 6));
        expect(await keepSessionRow('stored', identity)).toBeNull();
        expect(stored().map(row => row.id)).toEqual(['stored']);
    });
});
