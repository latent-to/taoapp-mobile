/**
 * The last-good caches of the Pending center: keyed by the network,
 * the session — dropped with it — and what they were read for, so another account set or another
 * reading of the same account reads anew.
 */
let mockSession: string | null = null;
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => ({
        genesisHash: '0xg',
        backendIdentity: 'https://api',
        customSessionId: mockSession,
        generation: 1,
    }),
}));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: () => undefined }));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ generation: 1 }) }));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => ({}),
    getHistoricalSubtensorClient: () => null,
}));

import { encodeAddress } from '@polkadot/util-crypto';
import { openingCacheKey, pendingCenterCacheKey } from '@/src/hooks/usePendingAccounts';
import { deriveMultisigAddress } from '@/src/lib/wallet-recovery';
import type { StoredWallet } from '@/src/types/wallet';
import { captureNetworkCacheScope, networkKeyIsFor } from '@/src/lib/network-cache-scope';

const address = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
const row = (extra: Partial<StoredWallet>): StoredWallet =>
    ({
        id: 'row',
        label: 'Row',
        source: 'viewonly',
        address: address(1),
        createdAt: '2026-10-15T00:00:00.000Z',
        ...extra,
    }) as StoredWallet;

describe('the pending caches’ keys', () => {
    beforeEach(() => {
        mockSession = null;
    });

    it('a multisig defined later is read anew, not shown from its watched reading', () => {
        const signatories = [address(2), address(3)];
        const multisig = deriveMultisigAddress(signatories, 2);
        const watched = pendingCenterCacheKey(row({ address: multisig }));
        const defined = pendingCenterCacheKey(
            row({
                address: multisig,
                signer: { v: 1, kind: 'multisig', signatories, threshold: 2 },
            } as Partial<StoredWallet>)
        );
        expect(watched).not.toBeNull();
        expect(defined).not.toBe(watched);
    });

    it('leads with its session, where its retirement finds it', () => {
        mockSession = 'session-a';
        const center = pendingCenterCacheKey(row({}))!;
        expect(center.startsWith('custom:session-a:0xg:')).toBe(true);
    });

    it('file an answer only under the chain it was read on', () => {
        const key = pendingCenterCacheKey(row({}))!;
        expect(networkKeyIsFor(key, '0xG', captureNetworkCacheScope())).toBe(true);
        expect(networkKeyIsFor(key, '0xother', captureNetworkCacheScope())).toBe(false);
        // A session changed between the render and the read files nothing either.
        mockSession = 'session-b';
        expect(networkKeyIsFor(key, '0xg', captureNetworkCacheScope())).toBe(false);
    });

    it('keep an opening read under its session too, where its retirement finds it', () => {
        mockSession = 'session-a';
        const key = openingCacheKey(captureNetworkCacheScope(), { height: 7, index: 1 }, '0xAB');
        expect(key).toBe('custom:session-a:0xg:1:https://api:7:1:0xab');
    });
});
