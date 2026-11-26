let mockActive: {
    generation: number;
    expectedGenesisHash: string;
    verifiedGenesisHash: string | null;
    apiBaseUrl: string | null;
    persistence: 'persistent' | 'memory-only';
    customSessionId: string | null;
};
jest.mock('@/src/lib/network-boundaries', () => ({
    getActiveNetworkScope: () => mockActive,
}));

import { createTradeScopeGuard } from '@/src/lib/wallet/trade-scope';

const ALICE = '5Alice';
const BOB = '5Bob';

beforeEach(() => {
    mockActive = {
        generation: 1,
        expectedGenesisHash: '0xfinney',
        verifiedGenesisHash: '0xfinney',
        apiBaseUrl: 'https://api.tao.app',
        persistence: 'persistent',
        customSessionId: null,
    };
});

describe('createTradeScopeGuard', () => {
    it('lets an action through on the account and network its row was opened on', () => {
        const guard = createTradeScopeGuard();
        guard.open(ALICE);
        expect(guard.allows(ALICE)).toBe(true);
    });

    it('stops an action after the account changed', () => {
        const guard = createTradeScopeGuard();
        guard.open(ALICE);
        expect(guard.allows(BOB)).toBe(false);
    });

    it('stops an action after the network moved on, however it moved', () => {
        const moves: Array<() => void> = [
            () => (mockActive.generation += 1),
            () => (mockActive.verifiedGenesisHash = '0xtestnet'),
            () => (mockActive.apiBaseUrl = null),
            () => (mockActive.customSessionId = 'node-1'),
            () => (mockActive.persistence = 'memory-only'),
        ];
        for (const move of moves) {
            const guard = createTradeScopeGuard();
            guard.open(ALICE);
            move();
            expect(guard.allows(ALICE)).toBe(false);
        }
    });

    it('lets an action through when the chain was verified between the open and the act', () => {
        mockActive.verifiedGenesisHash = null;
        const guard = createTradeScopeGuard();
        guard.open(ALICE);
        mockActive.verifiedGenesisHash = mockActive.expectedGenesisHash;
        expect(guard.allows(ALICE)).toBe(true);
    });

    it('spends its hold: a second action is judged on its own, not on the first open', () => {
        const guard = createTradeScopeGuard();
        guard.open(ALICE);
        mockActive.generation += 1;
        expect(guard.allows(ALICE)).toBe(false);
        expect(guard.allows(ALICE)).toBe(true);
    });

    it('treats an action with nothing held as taken where it was offered', () => {
        expect(createTradeScopeGuard().allows(BOB)).toBe(true);
    });

    it('forgets a hold when the list moves on', () => {
        const guard = createTradeScopeGuard();
        guard.open(ALICE);
        guard.forget();
        expect(guard.allows(BOB)).toBe(true);
    });
});
