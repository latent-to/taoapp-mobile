import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { createCustomNetworkProfile } from '../custom-rpc';
import { customSessionIdOf } from '../network-boundaries';
import {
    canReadNetworkCacheScope,
    canWriteNetworkCacheScope,
    genesisCacheKey,
    networkCacheKey,
    type NetworkCacheScope,
} from '../network-cache-scope';

describe('network-scoped async publication', () => {
    it('keys a node proven Finney as Finney, and an unproven one by its session', () => {
        const direct = {
            account: true,
            receive: true,
            send: true,
            stake: true,
            trade: true,
            shield: true,
            proxyFilters: true,
        };
        const node = (provenAs: 'finney' | null) =>
            createCustomNetworkProfile({
                sessionId: 'session-a',
                endpoint: 'ws://127.0.0.1:9944',
                verifiedGenesisHash: TAO_NETWORK_PROFILES.finney.expectedGenesisHash,
                generation: 4,
                direct,
                provenAs,
            });
        const scopeOf = (profile: ReturnType<typeof node>): NetworkCacheScope => ({
            generation: 4,
            genesisHash: profile.expectedGenesisHash,
            backendIdentity: profile.apiBaseUrl ?? 'none',
            customSessionId: customSessionIdOf(profile),
            persistence: profile.persistence,
        });
        const finney: NetworkCacheScope = {
            generation: 1,
            genesisHash: TAO_NETWORK_PROFILES.finney.expectedGenesisHash,
            backendIdentity: TAO_NETWORK_PROFILES.finney.apiBaseUrl ?? 'none',
            customSessionId: null,
            persistence: 'persistent',
        };
        expect(genesisCacheKey(scopeOf(node('finney')), 'recovery')).toBe(
            genesisCacheKey(finney, 'recovery')
        );
        expect(networkCacheKey(scopeOf(node('finney')), 'history')).toBe(
            networkCacheKey(finney, 'history')
        );
        expect(scopeOf(node('finney')).persistence).toBe('persistent');
        expect(genesisCacheKey(scopeOf(node(null)), 'recovery')).not.toBe(
            genesisCacheKey(finney, 'recovery')
        );
        expect(scopeOf(node(null)).persistence).toBe('memory-only');
    });

    it('isolates Custom sessions and generations even when genesis matches Finney', () => {
        const customScope = (customSessionId: string, generation: number): NetworkCacheScope => ({
            generation,
            genesisHash: '0xfinney',
            backendIdentity: 'none',
            customSessionId,
            persistence: 'memory-only',
        });
        const knownScope: NetworkCacheScope = {
            generation: 1,
            genesisHash: '0xfinney',
            backendIdentity: 'api',
            customSessionId: null,
            persistence: 'persistent',
        };
        const customA = customScope('session-a', 7);
        const customB = customScope('session-b', 8);
        const customANextGeneration = customScope('session-a', 9);

        expect(networkCacheKey(customA, 'request')).not.toBe(networkCacheKey(customB, 'request'));
        expect(genesisCacheKey(customA, 'metadata')).not.toBe(
            genesisCacheKey(customANextGeneration, 'metadata')
        );
        expect(genesisCacheKey(customA, 'watchlist')).not.toBe(
            genesisCacheKey(knownScope, 'watchlist')
        );
    });

    it('allows active reads before verification but blocks persistent writes', () => {
        const scope: NetworkCacheScope = {
            generation: 1,
            genesisHash: '0xfinney',
            backendIdentity: 'api',
            customSessionId: null,
            persistence: 'persistent',
        };
        const isScopeActive = jest.fn(() => true);
        const isScopeVerified = jest.fn(() => false);

        expect(canReadNetworkCacheScope(scope, isScopeActive)).toBe(true);
        expect(
            canWriteNetworkCacheScope({
                scope,
                isScopeActive,
                isScopeVerified,
            })
        ).toBe(false);
    });

    it('writes persistent caches only once verification matches', () => {
        const scope: NetworkCacheScope = {
            generation: 2,
            genesisHash: '0xtestnet',
            backendIdentity: 'api',
            customSessionId: null,
            persistence: 'persistent',
        };
        let verified = false;
        const canWrite = () =>
            canWriteNetworkCacheScope({
                scope,
                isScopeActive: () => true,
                isScopeVerified: () => verified,
            });

        expect(canWrite()).toBe(false);
        verified = true;
        expect(canWrite()).toBe(true);
    });

    it('keeps memory-only custom writes active-scoped and verification-independent', () => {
        const scope: NetworkCacheScope = {
            generation: 7,
            genesisHash: '0xcustom',
            backendIdentity: 'none',
            customSessionId: 'session-7',
            persistence: 'memory-only',
        };
        expect(
            canWriteNetworkCacheScope({
                scope,
                isScopeActive: () => true,
                isScopeVerified: () => false,
            })
        ).toBe(true);
        expect(
            canWriteNetworkCacheScope({
                scope,
                isScopeActive: () => false,
                isScopeVerified: () => true,
            })
        ).toBe(false);
    });
});
