/**
 * The Proxy marks a screen draws come from the network in view, read again on a switch and on
 * every change the store announces; a named network, or none, when the caller says so.
 */
import { encodeAddress } from '@polkadot/util-crypto';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { ProxyMarkOf } from '@/src/hooks/useProxyMarks';

const FINNEY = `0x${'2f'.repeat(32)}`;
const TESTNET = `0x${'8f'.repeat(32)}`;
const REAL = encodeAddress(new Uint8Array(32).fill(1), 42);
const BOB = encodeAddress(new Uint8Array(32).fill(2), 42);

let mockHarness: ReactHookHarness<ProxyMarkOf>;
let mockInView = FINNEY;
let mockRows: Record<string, unknown[]> = {};
let mockListener: (() => void) | null = null;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...a: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({}) }));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => ({
        generation: 1,
        genesisHash: mockInView,
        backendIdentity: 'none',
        customSessionId: null,
        persistence: 'persistent',
    }),
}));
// A pure's controllers the chain holds, by network: its own badge's count.
let mockPures: Record<string, Record<string, unknown[]>> = {};
jest.mock('@/src/lib/proxy-relationships-store', () => ({
    relationsTokenOf: (scope: { genesisHash: string }) => ({
        durable: true,
        genesisHash: scope.genesisHash,
    }),
    relationshipsNow: (token: { genesisHash: string }) => mockRows[token.genesisHash] ?? [],
    pureControllersNow: (token: { genesisHash: string }) => mockPures[token.genesisHash] ?? {},
    subscribeRelationships: (listener: () => void) => {
        mockListener = listener;
        return () => {
            mockListener = null;
        };
    },
}));

const { useProxyMarks } =
    require('@/src/hooks/useProxyMarks') as typeof import('@/src/hooks/useProxyMarks');
const { durableTokenOf } =
    require('@/src/lib/network-cache-scope') as typeof import('@/src/lib/network-cache-scope');

const relation = {
    id: 'proxy_1',
    kind: 'proxy',
    realAddress: REAL,
    delegateAddress: BOB,
    proxyType: 'Staking',
    delay: 0,
    createdAt: '2026-10-01T00:00:00.000Z',
    verified: true,
    realPaysFee: false,
};
const real = { source: 'created' as const, address: REAL };

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockInView = FINNEY;
    mockRows = { [FINNEY]: [relation] };
    mockPures = {};
});

afterEach(() => mockHarness.unmount());

it('marks from the network in view, and from the one switched to', async () => {
    mockHarness.render(() => useProxyMarks());
    await mockHarness.flush();
    expect(mockHarness.output(real)).toEqual({ type: 'Staking', count: 1 });
    mockInView = TESTNET;
    mockHarness.render();
    expect(mockHarness.output(real)).toBeNull();
});

it('reads again when the store says its rows changed', async () => {
    mockRows = {};
    mockHarness.render(() => useProxyMarks());
    await mockHarness.flush();
    expect(mockHarness.output(real)).toBeNull();
    mockRows = { [FINNEY]: [relation] };
    mockListener?.();
    await mockHarness.flush();
    expect(mockHarness.output(real)).toEqual({ type: 'Staking', count: 1 });
});

it('marks from the network a caller names, and from none for null', async () => {
    mockInView = TESTNET;
    mockHarness.render(() => useProxyMarks(durableTokenOf(FINNEY)));
    await mockHarness.flush();
    expect(mockHarness.output(real)).toEqual({ type: 'Staking', count: 1 });
    mockHarness.render(() => useProxyMarks(null));
    await mockHarness.flush();
    expect(mockHarness.output(real)).toBeNull();
});

it('marks a pure by its controllers the chain holds, read again when they change', async () => {
    const pure = {
        source: 'viewonly' as const,
        address: REAL,
        signer: { v: 1, kind: 'pure_proxy' } as const,
    };
    mockHarness.render(() => useProxyMarks());
    await mockHarness.flush();
    // The kept row naming it as a real is not its count.
    expect(mockHarness.output(pure)).toBeNull();
    mockPures = {
        [FINNEY]: {
            [REAL]: [
                { delegate: BOB, proxyType: 'Any', delay: 0 },
                { delegate: BOB, proxyType: 'Staking', delay: 0 },
            ],
        },
    };
    mockListener?.();
    await mockHarness.flush();
    expect(mockHarness.output(pure)).toEqual({ type: 'Any', count: 2 });
});
