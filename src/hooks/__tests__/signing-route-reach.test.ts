/**
 * Whether a key here reaches an account through a route: proven on chain, kept per
 * network and account, and asked again — never kept as "no route" — when it could not be told.
 */
import { encodeAddress } from '@polkadot/util-crypto';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: {}, generation: 1 }),
}));
jest.mock('@/src/backendless/features', () => ({ offers: () => true }));
let mockWallets: unknown[] = [];
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ wallets: mockWallets }) }));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => ({
        genesisHash: '0xg',
        backendIdentity: 'b',
        customSessionId: null,
    }),
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({ getActiveSubtensorClient: () => ({}) }));
const mockProve = jest.fn();
jest.mock('@/src/lib/routed-signing', () => ({
    proveRoutes: (...args: unknown[]) => mockProve(...args),
}));

const {
    useSigningRouteReach,
    useSigningRouteReachOf,
    routeSignsAtOnce,
    routeSignsAlone,
    signsAtOnceBy,
    routeDelayOf,
} =
    require('@/src/hooks/useSigningRouteReach') as typeof import('@/src/hooks/useSigningRouteReach');

const account = (address: string) =>
    ({ id: address, address, source: 'viewonly', label: 'w', createdAt: '' }) as never;
/** A proxy hop of a route, by its delay. */
const proxyHop = (delay: number) => ({ kind: 'proxy', delay });
/** One route of one proxy hop: immediate at no delay, announcing at one. */
const route = (delay: number, block: unknown = null) => ({
    hops: [proxyHop(delay)],
    modes: [delay === 0 ? 'immediate' : 'announce'],
    block,
});
/** The routes a proof holds, as `proveRoutes` judges them: at once, else announcing. */
const routesSigning = (atOnce: boolean) => [route(atOnce ? 0 : 1)];
/** The block of a route whose proxy type refused the stand-in call. */
const FILTERED = {
    kind: 'refused',
    stage: 0,
    verdict: { allowed: false, reason: 'filtered', at: 'System.remark' },
};
/** A proof as `proveRoutes` gives it: a route that signs at once, folded. */
const PROVEN = {
    proven: true,
    routes: routesSigning(true),
    fold: { account: '', signsAtOnce: true, signsAlone: true, edges: [] },
    truncated: false,
};
const A = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const B = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

describe('whether a route reaches the account', () => {
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
        mockHarness = new ReactHookHarness();
        mockProve.mockReset();
    });
    afterEach(() => {
        mockHarness.unmount();
        jest.useRealTimers();
    });

    it('says routes once proven, and none when the chain shows none', async () => {
        mockProve.mockResolvedValueOnce(PROVEN);
        expect(mockHarness.render(() => useSigningRouteReach(account(A)))).toBe('unknown');
        expect(await mockHarness.flush()).toBe('routes');
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockProve.mockResolvedValueOnce({ proven: false, refusal: 'no-route' });
        mockHarness.render(() => useSigningRouteReach(account(B)));
        expect(await mockHarness.flush()).toBe('none');
    });

    it('derives reach from the fold and clears it after every not-proven read', async () => {
        const fold = {
            account: A,
            signsAtOnce: true,
            signsAlone: true,
            edges: [{ kind: 'live', mode: 'immediate', leafChain: 0, node: null }],
        };
        mockProve.mockResolvedValueOnce({
            proven: true,
            routes: [route(0)],
            fold,
            truncated: false,
        });
        mockHarness.render(() => useSigningRouteReachOf([account(A)], 1));
        await mockHarness.flush();
        expect(routeSignsAtOnce(A, [])).toBe(true);
        expect(routeSignsAlone(A, [])).toBe(true);
        for (const [visit, answer] of [
            [2, { proven: false, refusal: 'no-route' }],
            [3, { proven: false, refusal: 'search-truncated' }],
            [4, { proven: false, refusal: 'filters-unavailable' }],
        ] as const) {
            mockProve.mockResolvedValueOnce(answer);
            mockHarness.render(() => useSigningRouteReachOf([account(A)], visit));
            await mockHarness.flush();
            expect(routeSignsAtOnce(A, [])).toBeNull();
            expect(routeSignsAlone(A, [])).toBeNull();
        }
        // The fold is the authority: stale parallel route summaries cannot overrule it.
        mockProve.mockResolvedValueOnce({
            proven: true,
            routes: [route(0)],
            fold: {
                ...fold,
                signsAtOnce: false,
                signsAlone: false,
                edges: [{ ...fold.edges[0], mode: 'announce' }],
            },
            truncated: false,
        });
        mockHarness.render(() => useSigningRouteReachOf([account(A)], 5));
        await mockHarness.flush();
        expect(routeSignsAtOnce(A, [])).toBe(false);
        expect(routeSignsAlone(A, [])).toBe(false);
    });

    it('finds a side’s row as Pending does: a watched row signs at once only once reachable', async () => {
        mockProve.mockResolvedValueOnce({
            proven: true,
            routes: [route(0)],
            fold: { account: A, signsAtOnce: true, signsAlone: true, edges: [] },
            truncated: false,
        });
        mockWallets = [account(A)];
        mockHarness.render(() => useSigningRouteReachOf([account(A)], 1));
        await mockHarness.flush();
        mockWallets = [];
        const { publicKeyOf } = jest.requireActual('@/src/lib/proxy-relations');
        // A route of several hops proves it, but Pending does not sign for the row: no verb.
        expect(signsAtOnceBy([account(A)], new Set())(publicKeyOf(A))).toBe(false);
        expect(signsAtOnceBy([account(A)], new Set([A]))(publicKeyOf(A))).toBe(true);
    });

    it('signs now: a key here; any other row only by a route read that does not wait', async () => {
        const { publicKeyOf } = jest.requireActual('@/src/lib/proxy-relations');
        const key = { ...(account(B) as object), source: 'created' } as never;
        const stored = {
            ...(account(A) as object),
            signer: { v: 1, kind: 'delegated' },
        } as never;
        const read = async (signsAtOnce: boolean, visit: number) => {
            mockProve.mockResolvedValueOnce({
                proven: true,
                routes: routesSigning(signsAtOnce),
                fold: { account: A, signsAtOnce, signsAlone: signsAtOnce, edges: [] },
                truncated: false,
            });
            mockHarness.render(() => useSigningRouteReachOf([account(A)], visit));
            await mockHarness.flush();
        };
        const rows = [account(A), key];
        mockWallets = rows;
        await read(true, 1);
        expect(signsAtOnceBy(rows, new Set())(publicKeyOf(B))).toBe(true);
        expect(signsAtOnceBy(rows, new Set())(publicKeyOf(A))).toBe(false);
        expect(signsAtOnceBy(rows, new Set([A]))(publicKeyOf(A))).toBe(true);
        await read(false, 2);
        expect(signsAtOnceBy(rows, new Set([A]))(publicKeyOf(A))).toBe(false);
        // A stored route is held to the same answer: unread, it does not sign at once.
        mockWallets = [stored];
        expect(signsAtOnceBy([stored], new Set())(publicKeyOf(A))).toBe(false);
        mockWallets = [];
    });

    it('signs no veto or run through a route whose proxy type refused the stand-in call', async () => {
        const { publicKeyOf } = jest.requireActual('@/src/lib/proxy-relations');
        // A Staking proxy reaches the account but refuses `System.remark`, and with it
        // `Proxy.reject_announcement`, `remove_announcement` and `proxy_announced`.
        const filtered = route(0, FILTERED);
        const stored = {
            ...(account(A) as object),
            signer: { v: 1, kind: 'delegated' },
        } as never;
        const read = async (routes: unknown[], visit: number) => {
            mockProve.mockResolvedValueOnce({
                proven: true,
                routes,
                fold: { account: A, signsAtOnce: true, signsAlone: true, edges: [] },
                truncated: false,
            });
            mockHarness.render(() => useSigningRouteReachOf([account(A)], visit));
            await mockHarness.flush();
        };
        mockWallets = [stored];
        try {
            await read([filtered], 1);
            expect(routeSignsAtOnce(A, [stored])).toBe(false);
            expect(routeSignsAlone(A, [stored])).toBe(false);
            expect(signsAtOnceBy([stored], new Set())(publicKeyOf(A))).toBe(false);
            // An Any proxy beside it lets them through: signed at once, as before.
            await read([filtered, route(0)], 2);
            expect(routeSignsAtOnce(A, [stored])).toBe(true);
            expect(routeSignsAlone(A, [stored])).toBe(true);
            expect(signsAtOnceBy([stored], new Set())(publicKeyOf(A))).toBe(true);
            // Blocked for another reason, a route keeps its shape's answer: only the filter says no.
            await read([route(0, { kind: 'payer-unknown', stage: 0 })], 3);
            expect(routeSignsAtOnce(A, [stored])).toBe(true);
        } finally {
            mockWallets = [];
        }
    });

    it('finds the soonest delay on a route that waits, only of what was read whole', async () => {
        const edge = (kind: string, delay: number, node: unknown = null) => ({
            kind,
            mode: delay === 0 ? 'immediate' : 'announce',
            hop: proxyHop(delay),
            node,
        });
        const read = async (routes: unknown[], edges: unknown[], visit: number) => {
            const atOnce = (routes as { modes: string[] }[]).some(
                judged => !judged.modes.includes('announce')
            );
            mockProve.mockResolvedValueOnce({
                proven: true,
                routes,
                fold: { account: A, signsAtOnce: atOnce, signsAlone: false, edges },
                truncated: false,
            });
            mockHarness.render(() => useSigningRouteReachOf([account(A)], visit));
            await mockHarness.flush();
            return routeDelayOf(A, []);
        };
        const blocked = { kind: 'veto-would-wait' };
        expect(await read([route(5, blocked)], [edge('blocked', 5)], 1)).toBe(5);
        // At any depth, the soonest of the routes that wait.
        const deep = (delay: number) => ({
            hops: [proxyHop(0), proxyHop(delay)],
            modes: ['immediate', 'announce'],
            block: blocked,
        });
        expect(
            await read(
                [deep(7), deep(3)],
                [edge('dead-end', 1), edge('blocked', 0, { edges: [] })],
                2
            )
        ).toBe(3);
        // A branch the search did not reach may sign at once: nothing to say.
        expect(
            await read([route(5, blocked)], [edge('blocked', 5), edge('unread', 1)], 3)
        ).toBeNull();
        expect(
            await read(
                [deep(3)],
                [edge('blocked', 0, { edges: [edge('blocked', 3), edge('unread', 1)] })],
                4
            )
        ).toBeNull();
        // A route that signs at once does not wait.
        expect(await read([route(0), route(5)], [edge('live', 0), edge('live', 5)], 5)).toBeNull();
        // Unless its proxy type lets nothing of the kind through: the way that waits is the way.
        expect(
            await read([route(0, FILTERED), route(5)], [edge('blocked', 0), edge('live', 5)], 6)
        ).toBe(5);
        // A delayed proxy whose type lets nothing of the kind through is no way at all.
        expect(await read([route(5, FILTERED)], [edge('blocked', 5)], 7)).toBeNull();
    });

    it('reads again, rather than keep "none", when the rules could not be read', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        mockProve
            .mockResolvedValueOnce({ proven: false, refusal: 'filters-unavailable' })
            .mockResolvedValueOnce(PROVEN);
        const C = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
        mockHarness.render(() => useSigningRouteReach(account(C)));
        // Failed, never answered: unread — no endless "checking" — and read again.
        expect(await mockHarness.flush()).toBe('unread');
        await jest.advanceTimersByTimeAsync(15_000);
        expect(await mockHarness.flush()).toBe('routes');
        expect(mockProve).toHaveBeenCalledTimes(2);
        warn.mockRestore();
    });

    it('says a search cut short is unproven: no route to sign by, nor proof there is none', async () => {
        mockProve.mockResolvedValueOnce({ proven: false, refusal: 'search-truncated' });
        const D = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
        mockHarness.render(() => useSigningRouteReach(account(D)));
        expect(await mockHarness.flush()).toBe('unproven');
    });

    it('asks a failed read again alone, after a pause that grows', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const E = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';
        mockProve.mockResolvedValue({ proven: false, refusal: 'filters-unavailable' });
        mockHarness.render(() => useSigningRouteReach(account(E)));
        await mockHarness.flush();
        expect(mockProve).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(15_000);
        await mockHarness.flush();
        expect(mockProve).toHaveBeenCalledTimes(2);
        // The second pause is twice the first.
        await jest.advanceTimersByTimeAsync(15_000);
        await mockHarness.flush();
        expect(mockProve).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(15_000);
        await mockHarness.flush();
        expect(mockProve).toHaveBeenCalledTimes(3);
        warn.mockRestore();
    });

    it('reads again on a new visit, and hears an answer another reader brought', async () => {
        const F = '5CiPPseXPECbkjWCa6MnjNokrgYjMqmKndv2rSnekmSK2DjL';
        mockProve.mockResolvedValueOnce({ proven: false, refusal: 'no-route' });
        let visit = 1;
        const read = () =>
            (
                mockHarness.render(() =>
                    useSigningRouteReachOf([account(F)], visit)
                ) as ReadonlyMap<string, string>
            ).get(F);
        read();
        expect(await mockHarness.flush()).toBeDefined();
        expect(read()).toBe('none');
        expect(mockProve).toHaveBeenCalledTimes(1);
        // Same visit: not asked again.
        mockHarness.render();
        await mockHarness.flush();
        expect(mockProve).toHaveBeenCalledTimes(1);
        // Another reader, elsewhere, finds the route: this one hears it.
        const other = new ReactHookHarness();
        const mine = mockHarness;
        mockHarness = other;
        mockProve.mockResolvedValueOnce(PROVEN);
        other.render(() => useSigningRouteReachOf([account(F)], 'elsewhere'));
        await other.flush();
        other.unmount();
        mockHarness = mine;
        expect(read()).toBe('routes');
        // A new visit asks the chain again.
        mockProve.mockResolvedValueOnce(PROVEN);
        visit = 2;
        read();
        await mockHarness.flush();
        expect(mockProve).toHaveBeenCalledTimes(3);
    });
});

describe('how the proofs are read', () => {
    // A failed read waits to be asked again: leaving ends the wait.
    afterEach(() => mockHarness.unmount());

    it('keeps what the last answer read of how its routes sign when a read again fails', async () => {
        mockHarness = new ReactHookHarness();
        mockProve.mockResolvedValueOnce({
            proven: true,
            routes: routesSigning(true),
            fold: { signsAtOnce: true, signsAlone: true, edges: [] },
        });
        mockHarness.render(() => useSigningRouteReachOf([account(B)], 'first'));
        await mockHarness.flush();
        expect(routeSignsAtOnce(B, [])).toBe(true);
        mockProve.mockRejectedValueOnce(new Error('offline'));
        mockHarness.render(() => useSigningRouteReachOf([account(B)], 'second'));
        await mockHarness.flush();
        expect(routeSignsAtOnce(B, [])).toBe(true);
    });

    it('is heard when the same answer signs another way, not when nothing changed', async () => {
        const address = encodeAddress(new Uint8Array(32).fill(9), 42);
        const readAgain = async (
            signsAtOnce: boolean,
            visit: string,
            routes: unknown[] = routesSigning(signsAtOnce)
        ) => {
            let renders = 0;
            mockProve.mockResolvedValueOnce({
                proven: true,
                routes,
                fold: { signsAtOnce, signsAlone: signsAtOnce, edges: [] },
            });
            mockHarness.render(() => {
                renders += 1;
                return useSigningRouteReachOf([account(address)], visit);
            });
            const before = renders;
            await mockHarness.flush();
            return renders - before;
        };
        mockHarness = new ReactHookHarness();
        await readAgain(true, 'first');
        const nothingChanged = await readAgain(true, 'second');
        const delaySet = await readAgain(false, 'third');
        expect(routeSignsAtOnce(address, [])).toBe(false);
        expect(delaySet).toBeGreaterThan(nothingChanged);
        // Only its delay changed: heard as well.
        const delayChanged = await readAgain(false, 'fourth', [route(9)]);
        expect(routeDelayOf(address, [])).toBe(9);
        expect(delayChanged).toBeGreaterThan(nothingChanged);
    });

    it('keeps how its routes sign when the rules could not be read', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const address = encodeAddress(new Uint8Array(32).fill(10), 42);
        mockHarness = new ReactHookHarness();
        mockProve.mockResolvedValueOnce({
            proven: true,
            routes: routesSigning(true),
            fold: { signsAtOnce: true, signsAlone: true, edges: [] },
        });
        mockHarness.render(() => useSigningRouteReachOf([account(address)], 'first'));
        await mockHarness.flush();
        mockProve.mockResolvedValueOnce({ proven: false, refusal: 'filters-unavailable' });
        mockHarness.render(() => useSigningRouteReachOf([account(address)], 'second'));
        await mockHarness.flush();
        expect(routeSignsAtOnce(address, [])).toBe(true);
        warn.mockRestore();
    });

    it('reads nothing while paused', async () => {
        mockHarness = new ReactHookHarness();
        mockProve.mockClear();
        const key = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
        mockHarness.render(() => useSigningRouteReachOf([account(key)], 'paused', true));
        await mockHarness.flush();
        expect(mockProve).not.toHaveBeenCalled();
    });

    it('reads at most three proofs at once', async () => {
        mockHarness = new ReactHookHarness();
        mockProve.mockClear();
        const releases: (() => void)[] = [];
        mockProve.mockImplementation(
            () =>
                new Promise(resolve => {
                    releases.push(() => resolve({ proven: false, refusal: 'no-route' }));
                })
        );
        const many = [1, 2, 3, 4, 5].map(byte => encodeAddress(new Uint8Array(32).fill(byte), 42));
        mockHarness.render(() => useSigningRouteReachOf(many.map(account), 'many'));
        await Promise.resolve();
        await Promise.resolve();
        expect(mockProve).toHaveBeenCalledTimes(3);
        while (releases.length > 0) {
            releases.shift()!();
            await new Promise(resolve => setImmediate(resolve));
        }
        expect(mockProve).toHaveBeenCalledTimes(5);
        mockProve.mockReset();
    });
});
