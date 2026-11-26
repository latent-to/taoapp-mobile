import { hexToU8a } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import {
    forgetRoutesThrough,
    readRemovedDefault,
    readRoutePreference,
    rememberRoute,
} from '../route-preferences';
import type { NetworkCacheScope } from '../network-cache-scope';
import { key } from './fixtures/proxy-test-kit';

const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        getItem: jest.fn(async (k: string) => mockStore.get(k) ?? null),
        setItem: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
        getAllKeys: jest.fn(async () => [...mockStore.keys()]),
    },
}));
const mockScope = { persistence: 'persistent', genesisHash: `0x${'8f'.repeat(32)}` };
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => mockScope,
    canWriteNetworkCacheScope: () => true,
    genesisCacheKey: (_scope: unknown, part: string, version: string) => `0x:${part}:${version}`,
}));

const ss58 = (hex: string) => encodeAddress(hexToU8a(hex), 42);
const REAL = key('forget real');
const OTHER = key('forget other');
const DELEGATE = key('forget delegate');
const THIRD = key('forget third');
const through = (real: string, delegate: string, delay: number) => ({
    v: 2 as const,
    prefix: [{ kind: 'proxy' as const, real, delegate, proxyType: 'Any', delay }],
    mode: 'immediate' as const,
    updatedAt: 1,
});
const scope = mockScope as unknown as NetworkCacheScope;
const relation = { real: ss58(REAL), delegate: DELEGATE, proxyType: 'Any' };

describe('ending a relation here takes the defaults through it', () => {
    beforeEach(() => mockStore.clear());

    it('goes with no marker: the person ended it', async () => {
        await rememberRoute(ss58(REAL), through(REAL, DELEGATE, 0));
        await forgetRoutesThrough(scope, relation);
        await expect(readRoutePreference(ss58(REAL))).resolves.toBeNull();
        await expect(readRemovedDefault(ss58(REAL))).resolves.toBeNull();
    });

    it('whatever the delay it was remembered with, as hops compare', async () => {
        await rememberRoute(ss58(REAL), through(REAL, DELEGATE, 10));
        await forgetRoutesThrough(scope, relation);
        await expect(readRoutePreference(ss58(REAL))).resolves.toBeNull();
    });

    it('leaves a default through another delegate, or of another account', async () => {
        await rememberRoute(ss58(REAL), through(REAL, THIRD, 0));
        await rememberRoute(ss58(OTHER), through(OTHER, DELEGATE, 0));
        await forgetRoutesThrough(scope, relation);
        await expect(readRoutePreference(ss58(REAL))).resolves.not.toBeNull();
        await expect(readRoutePreference(ss58(OTHER))).resolves.not.toBeNull();
    });
});
