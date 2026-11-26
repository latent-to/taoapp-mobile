/**
 * Which watched rows this phone can act for: the answer Send and Swap read, however deep the route,
 * asked only of rows with no route kept and asked again each time a page comes into view.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useEffect: (effect: () => void, deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
    };
});
let mockFocus: (() => void | (() => void)) | null = null;
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: (effect: () => void | (() => void)) => {
        mockFocus = effect;
    },
}));
const mockReaches = new Map<string, string>();
const mockReachOf = jest.fn(
    (_rows: readonly { address: string }[], _visit: number, _paused: boolean) => mockReaches
);
jest.mock('@/src/hooks/useSigningRouteReach', () => ({
    useSigningRouteReachOf: (
        rows: readonly { address: string }[],
        visit: number,
        paused: boolean
    ) => mockReachOf(rows, visit, paused),
    walletsSignature: (wallets: readonly { id: string }[]) =>
        wallets.map(wallet => wallet.id).join(','),
}));
jest.mock('@/src/lib/address-format', () => ({
    isSameAccount: (one: string, two: string) => one === two,
}));

const { useWatchedRoutes } =
    require('@/src/hooks/useWatchedRoutes') as typeof import('@/src/hooks/useWatchedRoutes');

const row = (address: string, extra: object = {}) =>
    ({
        id: address,
        address,
        source: 'viewonly',
        label: address,
        createdAt: '',
        ...extra,
    }) as never;

describe('useWatchedRoutes', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockFocus = null;
        mockReaches.clear();
        mockReachOf.mockClear();
    });

    const read = (wallets: readonly never[]) =>
        (
            mockHarness.render(() =>
                useWatchedRoutes(
                    wallets,
                    wallets.map((wallet: { address: string }) => wallet.address)
                )
            ) as { reachable: ReadonlySet<string> }
        ).reachable;

    it('holds only rows with a route proven, never one unread or unproven', () => {
        mockReaches.set('proven', 'routes');
        mockReaches.set('none', 'none');
        mockReaches.set('unproven', 'unproven');
        mockReaches.set('unread', 'unread');
        const set = read(['proven', 'none', 'unproven', 'unread'].map(a => row(a)));
        expect([...set]).toEqual(['proven']);
    });

    it('a row answers as soon as it has its answer, the set and its key alike', () => {
        mockReaches.set('one', 'routes');
        mockReaches.set('two', 'unknown');
        const rows = [row('one'), row('two')];
        const render = () =>
            mockHarness.render(() => useWatchedRoutes(rows, ['one', 'two'])) as {
                reachable: ReadonlySet<string>;
                reachableKey: string;
            };
        expect([...render().reachable]).toEqual(['one']);
        expect(render().reachableKey).toBe('one');
        mockReaches.set('two', 'routes');
        expect([...render().reachable]).toEqual(['one', 'two']);
        expect(render().reachableKey).toBe('one,two');
    });

    it('reads only rows with a route the screen names', () => {
        mockHarness.render(() =>
            useWatchedRoutes(
                [
                    row('named'),
                    row('not-named'),
                    row('key', { source: 'created' }),
                    row('delegated', { signer: { v: 1, kind: 'delegated' } }),
                ],
                ['named', 'key', 'delegated']
            )
        );
        expect(mockReachOf.mock.calls[0][0].map(entry => entry.address)).toEqual([
            'named',
            'delegated',
        ]);
    });

    it('reads again each time the screen comes into view, and not while it is out of view', () => {
        read([row('watched')]);
        const first = mockReachOf.mock.lastCall![1];
        const left = mockFocus!();
        read([row('watched')]);
        expect(mockReachOf.mock.lastCall![1]).toBe(first + 1);
        expect(mockReachOf.mock.lastCall![2]).toBe(false);
        (left as () => void)();
        read([row('watched')]);
        expect(mockReachOf.mock.lastCall![2]).toBe(true);
    });

    it('the tab root follows no focus: a page pushed over it changes nothing of its state', () => {
        const root = () =>
            mockHarness.render(() => useWatchedRoutes([row('watched')], ['watched'], false));
        root();
        const visit = mockReachOf.mock.lastCall![1];
        // Coming into view and leaving it, as every push and pop over the tabs does.
        const left = mockFocus!();
        root();
        expect(left).toBeUndefined();
        expect(mockReachOf.mock.lastCall![1]).toBe(visit);
        expect(mockReachOf.mock.lastCall![2]).toBe(false);
    });

    it('asks again when told, as coming into view does', () => {
        const out = mockHarness.render(() => useWatchedRoutes([row('watched')], ['watched'])) as {
            readAgain: () => void;
        };
        const first = mockReachOf.mock.lastCall![1];
        out.readAgain();
        mockHarness.render(() => useWatchedRoutes([row('watched')], ['watched']));
        expect(mockReachOf.mock.lastCall![1]).toBe(first + 1);
    });

    it('keeps the same set while the answer stands, so its readers do not read again', () => {
        mockReaches.set('watched', 'routes');
        const first = read([row('watched')]);
        expect(read([row('watched')])).toBe(first);
        mockReaches.set('watched', 'none');
        expect(read([row('watched')])).not.toBe(first);
    });

    it('keeps the set while the same network and keys read again, not under another network', () => {
        const reads = mockReaches as unknown as { readOn: string | null };
        reads.readOn = 'finney';
        mockReaches.set('watched', 'routes');
        expect([...read([row('watched')])]).toEqual(['watched']);
        mockReaches.set('watched', 'unknown');
        expect([...read([row('watched')])]).toEqual(['watched']);
        reads.readOn = 'testnet';
        expect([...read([row('watched')])]).toEqual([]);
        reads.readOn = null;
    });

    it('does not keep the set under other keys', () => {
        mockReaches.set('watched', 'routes');
        expect([...read([row('watched')])]).toEqual(['watched']);
        mockReaches.set('watched', 'unknown');
        expect([...read([row('watched'), row('another')])]).toEqual([]);
    });

    it('says the same of a row as the set does', () => {
        mockReaches.set('one', 'routes');
        mockReaches.set('two', 'unknown');
        const out = mockHarness.render(() =>
            useWatchedRoutes([row('one'), row('two')], ['one', 'two'])
        ) as { reachOf: (address: string) => string; reachable: ReadonlySet<string> };
        expect(out.reachOf('one')).toBe('routes');
        expect(out.reachOf('two')).toBe('unknown');
        expect(out.reachable.has('one')).toBe(true);
    });

    it('says what is known of a row, and nothing of one it does not read', () => {
        mockReaches.set('watched', 'unknown');
        const out = mockHarness.render(() => useWatchedRoutes([row('watched')], ['watched'])) as {
            reachOf: (address: string) => string | null;
        };
        expect(out.reachOf('watched')).toBe('unknown');
        expect(out.reachOf('other')).toBeNull();
    });
});
