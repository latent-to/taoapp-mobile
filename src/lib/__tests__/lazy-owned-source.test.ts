import {
    resolveOwnedLazyList,
    resetOwnedLazyLoadState,
    shouldPublishOwnedLazyResult,
} from '../market/lazy-owned-source';

describe('lazy owned source guards', () => {
    it('publishes only when request, generation, owner and scope all match', () => {
        expect(
            shouldPublishOwnedLazyResult({
                requestId: 3,
                activeRequestId: 3,
                requestGeneration: 11,
                activeGeneration: 11,
                requestOwnerKey: 'owner-a',
                currentOwnerKey: 'owner-a',
                scopeActive: true,
            })
        ).toBe(true);

        expect(
            shouldPublishOwnedLazyResult({
                requestId: 2,
                activeRequestId: 3,
                requestGeneration: 11,
                activeGeneration: 11,
                requestOwnerKey: 'owner-a',
                currentOwnerKey: 'owner-a',
                scopeActive: true,
            })
        ).toBe(false);
        expect(
            shouldPublishOwnedLazyResult({
                requestId: 3,
                activeRequestId: 3,
                requestGeneration: 10,
                activeGeneration: 11,
                requestOwnerKey: 'owner-a',
                currentOwnerKey: 'owner-a',
                scopeActive: true,
            })
        ).toBe(false);
        expect(
            shouldPublishOwnedLazyResult({
                requestId: 3,
                activeRequestId: 3,
                requestGeneration: 11,
                activeGeneration: 11,
                requestOwnerKey: 'owner-a',
                currentOwnerKey: 'owner-b',
                scopeActive: true,
            })
        ).toBe(false);
        expect(
            shouldPublishOwnedLazyResult({
                requestId: 3,
                activeRequestId: 3,
                requestGeneration: 11,
                activeGeneration: 11,
                requestOwnerKey: 'owner-a',
                currentOwnerKey: 'owner-a',
                scopeActive: false,
            })
        ).toBe(false);
    });

    it('owner-qualifies visible lazy lists synchronously', () => {
        expect(resolveOwnedLazyList(null, 'owner-a')).toEqual([]);
        expect(
            resolveOwnedLazyList(
                { ownerKey: 'owner-b', data: [{ netuid: 1 }], observedAt: Date.now() },
                'owner-a'
            )
        ).toEqual([]);
        expect(
            resolveOwnedLazyList(
                { ownerKey: 'owner-a', data: [{ netuid: 1 }], observedAt: Date.now() },
                'owner-a'
            )
        ).toEqual([{ netuid: 1 }]);
    });

    it('resets lazy state on owner/generation change', () => {
        expect(resetOwnedLazyLoadState()).toEqual({
            loaded: false,
            loading: false,
            error: null,
        });
    });
});
