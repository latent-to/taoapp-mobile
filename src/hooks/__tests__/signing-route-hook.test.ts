/**
 * The route section of a Send or a Swap: planned a moment after the last edit, the pick
 * planned again, and the stored default read for the chooser — which alone writes it.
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
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});
let mockGeneration = 1;
let mockWallets: unknown[] = [];
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockGeneration }),
}));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ wallets: mockWallets }) }));
const mockPlan = jest.fn();
jest.mock('@/src/hooks/useAccountSigning', () => ({
    useAccountSigning: () => ({ planRoute: mockPlan }),
}));
let mockRemoved: { reason: 'gone' | 'changed'; at: number } | null = null;
const mockClearRemoved = jest.fn(async () => true);
let mockStored: unknown = null;
const mockPreferenceListeners = new Set<() => void>();
const mockRemember = jest.fn(async () => true);
const mockForget = jest.fn(async () => true);
jest.mock('@/src/lib/route-preferences', () => ({
    readRoutePreference: async () => mockStored,
    readRemovedDefault: async () => mockRemoved,
    clearRemovedDefault: (...args: unknown[]) => mockClearRemoved(...(args as [])),
    rememberRoute: (...args: unknown[]) => mockRemember(...(args as [])),
    forgetRoute: (...args: unknown[]) => mockForget(...(args as [])),
    subscribeRoutePreferences: (listener: () => void) => {
        mockPreferenceListeners.add(listener);
        return () => mockPreferenceListeners.delete(listener);
    },
}));

jest.mock('react-native', () => ({
    ...jest.requireActual('react-native'),
    StyleSheet: { create: (x: unknown) => x },
    View: 'View',
    Text: 'Text',
    ScrollView: 'ScrollView',
}));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/proxy/RouteLine', () => ({ routeSpoken: () => 'The stored route' }));

jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => ({ radius: { card: 24, control: 16 }, screenPadding: 24, sectionGap: 16 }),
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { text: {}, background: {}, border: {} } }),
    spacing: {},
    textStyles: () => ({ body: {}, label: {}, caption: {} }),
}));

const { useSigningRoute } =
    require('@/src/hooks/useSigningRoute') as typeof import('@/src/hooks/useSigningRoute');

const T = `0x${'11'.repeat(32)}`;
const P = `0x${'22'.repeat(32)}`;
const hop = { kind: 'proxy' as const, real: T, delegate: P, proxyType: 'Staking', delay: 0 };
const ownRoute = { hops: [], accounts: [T], leaf: T, modes: [], block: null };
const proxyRoute = { hops: [hop], accounts: [T, P], leaf: P, modes: ['immediate'], block: null };
const account = { id: 'target', address: '5Target' } as never;
const intent = { moduleName: 'Balances', callName: 'transfer_keep_alive', args: {} };

const direct = { ok: false, refusal: { kind: 'direct' }, routes: [ownRoute, proxyRoute] };
const viaProxy = {
    ok: true,
    plan: { route: proxyRoute, routes: [ownRoute, proxyRoute] },
};

function render(over: object = {}) {
    return mockHarness.render(() =>
        useSigningRoute({
            account,
            intent,
            intentSpendRao: 5n,
            enabled: true,
            labelOf: () => 'x',
            ...over,
        })
    ) as ReturnType<typeof useSigningRoute>;
}

async function settle() {
    await mockHarness.flush();
    await jest.advanceTimersByTimeAsync(400);
    return (await mockHarness.flush()) as ReturnType<typeof useSigningRoute>;
}

describe('network-scoped preference hosts', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockGeneration = 1;
        mockStored = null;
        mockRemoved = null;
        mockWallets = [];
    });
    afterEach(() => {
        mockHarness.unmount();
        mockGeneration = 1;
        mockWallets = [];
    });

    it('the step face rereads the same address on a network change', async () => {
        const { useStepRouteFace } = require('@/src/hooks/useStepRouteFace');
        const review = { kind: 'routed', request: {}, plan: viaProxy.plan };
        mockStored = { v: 2, prefix: [hop], updatedAt: 1 };
        mockHarness.render(
            () => useStepRouteFace({ account, review, liveCount: 2, labelOf: () => 'x' }).face
        );
        expect(await mockHarness.flush()).toEqual({ kind: 'slider', icon: true });
        mockGeneration = 2;
        mockStored = null;
        mockRemoved = { reason: 'gone', at: 1 };
        mockHarness.render();
        const face = (await mockHarness.flush()) as { kind: string; reason: string };
        expect(face.kind).toBe('choose');
        expect(face.reason).toContain('gone from the chain');
    });

    it('the default route of an account is reread on a network change', async () => {
        const { useDefaultRoute } = require('@/src/hooks/useDefaultRoute');
        const address = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
        mockGeneration = 1;
        mockStored = { v: 2, prefix: [hop], updatedAt: 1 };
        mockRemoved = null;
        // Before the store answers nothing is said: never "None" for a default it holds.
        const first = mockHarness.render(() => useDefaultRoute(address)) as { read: boolean };
        expect(first.read).toBe(false);
        expect(await mockHarness.flush()).toMatchObject({ read: true, preference: mockStored });
        mockGeneration = 2;
        mockStored = null;
        mockRemoved = { reason: 'gone', at: 1 };
        mockHarness.render();
        expect(await mockHarness.flush()).toMatchObject({
            read: true,
            preference: null,
            removed: { reason: 'gone' },
        });
    });
});

describe('the route section of a review', () => {
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
        mockHarness = new ReactHookHarness();
        mockStored = null;
        mockRemoved = null;
        mockClearRemoved.mockClear();
        jest.clearAllMocks();
    });
    afterEach(() => {
        mockHarness.unmount();
        jest.useRealTimers();
    });

    it('plans the intent a moment after the last edit, with what it spends', async () => {
        mockPlan.mockResolvedValue(direct);
        render();
        expect(mockPlan).not.toHaveBeenCalled();
        const out = await settle();
        expect(mockPlan).toHaveBeenCalledWith({ target: '5Target', intent, intentSpendRao: 5n });
        expect(out.selectedKey).toBe('');
        expect(out.choices.map(choice => choice.key === '')).toEqual([true, false]);
    });

    it('is settling until the remembered route is read, and while a remembered one is planned', async () => {
        mockPlan.mockResolvedValue(direct);
        let out = render();
        // Nothing read yet: what signs is not known, so nothing is signed.
        expect(out.settling).toBe(true);
        out = await settle();
        expect(out.settling).toBe(false);
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockStored = { v: 2, prefix: [hop], updatedAt: 1 };
        mockPlan.mockResolvedValue(viaProxy);
        out = render();
        expect(out.settling).toBe(true);
        out = await settle();
        expect(out.settling).toBe(false);
    });

    it('a key account with several routes requires a choice except in the site host', async () => {
        mockPlan.mockResolvedValue(direct);
        render();
        let out = await settle();
        expect(out.face).toEqual({ kind: 'choose', reason: null });
        out.chooseOwnKey();
        out = await settle();
        expect(out.face).toEqual({ kind: 'slider', icon: true });
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        render({ ownKeyDefault: true });
        out = await settle();
        expect(out.face).toEqual({ kind: 'slider', icon: true });
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockPlan.mockResolvedValue({ ...direct, routes: [ownRoute] });
        render();
        out = await settle();
        expect(out.face).toEqual({ kind: 'slider', icon: false });
    });

    it('a default blocked for this call stays stored but does not arm the slider', async () => {
        const Q = `0x${'33'.repeat(32)}`;
        const other = { ...hop, delegate: Q };
        mockStored = { v: 2, prefix: [hop], updatedAt: 1 };
        mockPlan.mockResolvedValue({
            ok: false,
            refusal: { kind: 'direct' },
            routes: [
                ownRoute,
                {
                    ...proxyRoute,
                    block: { kind: 'refused', verdict: { allowed: false, reason: 'filtered' } },
                },
                { ...proxyRoute, hops: [other], accounts: [T, Q], leaf: Q },
            ],
        });
        render();
        const out = await settle();
        // The button says why the default waits.
        expect(out.face).toEqual({
            kind: 'choose',
            reason: 'Your default can’t sign this: Its proxy type does not allow this.',
        });
    });

    it('offers a diagnostic tree when there are branches but no judged route', async () => {
        mockPlan.mockResolvedValue({
            ok: false,
            refusal: { kind: 'resolve', refusal: 'no-route' },
            routes: [],
            fold: { account: T, edges: [{ account: P, kind: 'dead-end' }] },
        });
        render();
        const out = await settle();
        expect(out.face.kind).toBe('unavailable');
        expect(out.fold?.edges).toHaveLength(1);
    });

    it('plans nothing while off', async () => {
        render({ enabled: false });
        await settle();
        expect(mockPlan).not.toHaveBeenCalled();
    });

    it('plans the pick again and writes nothing itself: the chooser keeps the default', async () => {
        mockPlan.mockResolvedValueOnce(direct).mockResolvedValue(viaProxy);
        let out = render();
        out = await settle();
        out.choose(out.choices[1]);
        out = await settle();
        expect(mockPlan).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [hop] }));
        expect(out.selectedKey).toBe(out.choices[1].key);
        expect(out.chosenPrefix).toEqual([hop]);
        expect(mockRemember).not.toHaveBeenCalled();
        expect(mockForget).not.toHaveBeenCalled();
    });

    it('replans a changed default but preserves an explicit one-off pick', async () => {
        mockPlan.mockResolvedValue(direct);
        render();
        let out = await settle();
        const before = mockPlan.mock.calls.length;
        mockStored = { v: 2, prefix: [hop], updatedAt: 1 };
        mockPlan.mockResolvedValue(viaProxy);
        for (const notify of mockPreferenceListeners) notify();
        out = await settle();
        expect(mockPlan).toHaveBeenCalledTimes(before + 1);
        expect(out.result).toBe(viaProxy);
        out.chooseOwnKey();
        out = await settle();
        const pickedCalls = mockPlan.mock.calls.length;
        mockStored = null;
        for (const notify of mockPreferenceListeners) notify();
        await settle();
        expect(mockPlan).toHaveBeenCalledTimes(pickedCalls);
        expect(mockPlan).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [] }));
    });

    it('keeps the chosen prefix beside the completed chain it signs', async () => {
        const tail = { ...hop, real: P, delegate: `0x${'33'.repeat(32)}`, proxyType: 'Any' };
        const completed = {
            ...proxyRoute,
            hops: [hop, tail],
            accounts: [T, P, tail.delegate],
            leaf: tail.delegate,
        };
        mockPlan.mockResolvedValue({ ok: true, plan: { route: completed, routes: [completed] } });
        render();
        let out = await settle();
        out.choosePrefix([hop]);
        out = await settle();
        expect(mockPlan).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [hop, tail] }));
        expect(out.chosenPrefix).toEqual([hop]);
    });

    it('says the stored default and whether it signs this call', async () => {
        mockStored = { v: 2, prefix: [hop], updatedAt: 1 };
        mockPlan.mockResolvedValue(viaProxy);
        let out = render();
        out = await settle();
        expect(out.stored).toEqual(mockStored);
        expect(out.defaultLive).toBe(true);
        expect(out.repeatHops).toBeNull();
    });

    it('says a plan that failed, and reads again on retry', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        mockPlan.mockRejectedValueOnce(new Error('node gone')).mockResolvedValue(direct);
        let out = render();
        out = await settle();
        expect(out.failed).toBe(true);
        out.retry();
        out = await settle();
        expect(out.failed).toBe(false);
        expect(out.result).toBe(direct);
        warn.mockRestore();
    });

    it('a new amount costs one render, not two, when there is no failure to clear', async () => {
        mockPlan.mockResolvedValue(direct);
        let renders = 0;
        const draw = (spend: bigint) =>
            mockHarness.render(() => {
                renders += 1;
                return useSigningRoute({
                    account,
                    intent,
                    intentSpendRao: spend,
                    enabled: true,
                    labelOf: () => 'x',
                });
            });
        draw(5n);
        await settle();
        renders = 0;
        draw(6n);
        expect(renders).toBe(1);
        const out = await settle();
        expect(out.result).toBe(direct);
    });

    it('keeps the last plan on screen while the next one is read, and signs only a current one', async () => {
        mockPlan.mockResolvedValue(viaProxy);
        let out = render();
        out = await settle();
        expect(out.result).toBe(viaProxy);
        // The amount changes: the plan in hand is not this intent's, but it stays shown.
        out = render({ intentSpendRao: 6n });
        expect(out.result).toBeNull();
        expect(out.shown).toBe(viaProxy);
        expect(out.selectedKey).toBe(out.choices[1].key);
        expect(out.loading).toBe(true);
    });

    it('a host whose default is the own key plans past the stored route', async () => {
        mockStored = { v: 2, prefix: [hop], updatedAt: 1 };
        mockPlan.mockResolvedValue(direct);
        render({ ownKeyDefault: true });
        const result = await settle();
        // The stored default never plans itself: the planner is told there is none.
        expect(mockPlan).toHaveBeenCalledWith(expect.objectContaining({ preference: null }));
        // Nothing picked yet: the host keeps the own key and the site's own series.
        expect(result.chosenHops).toBeNull();
        // The pick still goes to the planner as everywhere.
        result.choosePrefix([hop]);
        mockPlan.mockResolvedValue(viaProxy);
        const picked = await settle();
        expect(picked.chosenHops).toEqual([hop]);
        expect(mockPlan).toHaveBeenLastCalledWith(
            expect.objectContaining({ chosen: [hop], preference: null })
        );
        // Back to the own key: the pick is [] — a choice, not the unset default.
        picked.chooseOwnKey();
        const own = await settle();
        expect(own.chosenHops).toEqual([]);
    });

    it('hands the flow’s own rule to the planner, so its default is one the flow takes', async () => {
        mockPlan.mockResolvedValue(viaProxy);
        render({
            refuse: (route: { modes: string[] }) =>
                route.modes.includes('announce') ? 'A swap that waits must keep its limit.' : null,
        });
        await settle();
        expect(mockPlan).toHaveBeenCalledTimes(1);
        const { allows } = mockPlan.mock.calls[0][0];
        expect(allows({ modes: ['announce'] })).toBe(false);
        expect(allows({ modes: ['immediate'] })).toBe(true);
    });

    it('a vanished pick requires another choice instead of silently falling back', async () => {
        mockPlan
            .mockResolvedValueOnce(direct)
            .mockResolvedValueOnce({
                ok: false,
                refusal: { kind: 'chosen-gone' },
                routes: [ownRoute],
            })
            .mockResolvedValue(direct);
        let out = render();
        out = await settle();
        out.choose(out.choices[1]);
        out = await settle();
        out = await settle();
        expect(mockPlan).toHaveBeenCalledTimes(2);
        expect(out.result).toMatchObject({ ok: false, refusal: { kind: 'chosen-gone' } });
        expect(out.face).toMatchObject({ kind: 'choose' });
    });

    it('offers a marked repeat only when the repeat itself can be signed', async () => {
        const pending = {
            ok: false,
            refusal: { kind: 'already-pending', multisig: P },
            routes: [proxyRoute],
        };
        mockPlan
            .mockResolvedValueOnce(pending)
            .mockResolvedValueOnce({ ok: false, refusal: { kind: 'blocked' } });
        let out = render();
        out = await settle();
        out = (await mockHarness.flush()) as typeof out;
        expect(out.repeatable).toBe(false);
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockPlan
            .mockReset()
            .mockResolvedValueOnce(pending)
            .mockResolvedValueOnce(viaProxy)
            .mockResolvedValue(viaProxy);
        out = render();
        out = await settle();
        out = (await mockHarness.flush()) as typeof out;
        expect(out.repeatable).toBe(true);
        // The probe asked about the same call, marked.
        expect(mockPlan.mock.calls[1][0].intent).toMatchObject({
            moduleName: 'Utility',
            callName: 'batch_all',
        });
        out.repeat();
        out = await settle();
        expect(out.intent).toMatchObject({ moduleName: 'Utility', callName: 'batch_all' });
        expect(out.repeatable).toBe(false);
    });

    it('names the route a refused plan stood on as the planner takes it, the flow’s rule included', async () => {
        const waiting = { ...proxyRoute, modes: ['announce'] };
        const broad = { ...proxyRoute, hops: [{ ...hop, proxyType: 'Any' }] };
        mockPlan.mockResolvedValue({
            ok: false,
            refusal: { kind: 'costs', blocks: [] },
            routes: [waiting, broad],
        });
        const out = (await (async () => {
            render({
                refuse: (route: { modes: string[] }) =>
                    route.modes.includes('announce') ? 'A swap that waits.' : null,
            });
            return settle();
        })()) as ReturnType<typeof useSigningRoute>;
        expect(out.selectedKey).toBe(JSON.stringify(broad.hops));
        // One plan, no second one chasing a refused default.
        expect(mockPlan).toHaveBeenCalledTimes(1);
    });

    it('keeps the last plan on screen when a read fails, and never offers it to sign', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        mockPlan.mockResolvedValueOnce(viaProxy).mockRejectedValue(new Error('node gone'));
        let out = render();
        out = await settle();
        out.retry();
        out = await settle();
        expect(out.failed).toBe(true);
        expect(out.shown).toBe(viaProxy);
        expect(out.result).toBeNull();
        warn.mockRestore();
    });

    it('asks for the repeat on the route the call already waits on, and keeps to it', async () => {
        // The narrow route holds the call; the broad one would take the marked batch instead.
        const broad = { ...proxyRoute, hops: [{ ...hop, proxyType: 'Any' }] };
        const pending = {
            ok: false,
            refusal: { kind: 'already-pending', multisig: P },
            routes: [proxyRoute, broad],
        };
        mockPlan
            .mockResolvedValueOnce(pending)
            .mockResolvedValueOnce(viaProxy)
            .mockResolvedValue(viaProxy);
        let out = render();
        out = await settle();
        out = (await mockHarness.flush()) as typeof out;
        expect(mockPlan.mock.calls[1][0]).toMatchObject({ chosen: proxyRoute.hops });
        expect(out.repeatable).toBe(true);
        out.repeat();
        out = await settle();
        expect(mockPlan).toHaveBeenLastCalledWith(
            expect.objectContaining({
                chosen: proxyRoute.hops,
                intent: expect.objectContaining({ callName: 'batch_all' }),
            })
        );
        expect(out.intent).toMatchObject({ callName: 'batch_all' });
    });

    it('lets the repeat’s route go with its mark: the next call starts from the default', async () => {
        const broad = { ...proxyRoute, hops: [{ ...hop, proxyType: 'Any' }] };
        const pending = {
            ok: false,
            refusal: { kind: 'already-pending', multisig: P },
            routes: [proxyRoute, broad],
        };
        mockPlan
            .mockResolvedValueOnce(pending)
            .mockResolvedValueOnce(viaProxy)
            .mockResolvedValue(viaProxy);
        let out = render();
        out = await settle();
        out = (await mockHarness.flush()) as typeof out;
        out.repeat();
        await settle();
        // Another call: no mark, and no route held for it.
        mockPlan.mockResolvedValue(direct);
        out = render({ intent: { ...intent, args: { value: 3 } } });
        out = await settle();
        expect(mockPlan).toHaveBeenLastCalledWith(
            expect.not.objectContaining({ chosen: expect.anything() })
        );
        expect(out.intent).toMatchObject({ callName: 'transfer_keep_alive' });
    });

    it('a pick made while a repeat is held is taken at once, and the repeat goes', async () => {
        const broad = { ...proxyRoute, hops: [{ ...hop, proxyType: 'Any' }] };
        const pending = {
            ok: false,
            refusal: { kind: 'already-pending', multisig: P },
            routes: [proxyRoute, broad],
        };
        const viaEither = { ok: true, plan: { route: proxyRoute, routes: [proxyRoute, broad] } };
        mockPlan
            .mockResolvedValueOnce(pending)
            .mockResolvedValueOnce(viaEither)
            .mockResolvedValue(viaEither);
        let out = render();
        out = await settle();
        out = (await mockHarness.flush()) as typeof out;
        out.repeat();
        out = await settle();
        expect(out.intent).toMatchObject({ callName: 'batch_all' });
        const calls = mockPlan.mock.calls.length;
        out.choose(out.choices.find(choice => choice.key === JSON.stringify(broad.hops))!);
        out = await settle();
        expect(mockPlan.mock.calls.length).toBe(calls + 1);
        expect(mockPlan).toHaveBeenLastCalledWith(
            expect.objectContaining({ chosen: broad.hops, intent })
        );
        expect(out.intent).toBe(intent);
    });
});

describe('the removed-default marker', () => {
    it('reaches the face and is cleared by an explicit choice, not by rendering', async () => {
        mockRemoved = { reason: 'gone', at: 1 };
        mockPlan.mockResolvedValue(viaProxy);
        let out = render();
        out = await settle();
        expect(out.removed).toMatchObject({ reason: 'gone' });
        expect(mockClearRemoved).not.toHaveBeenCalled();
        const picked = out.choices.find(choice => choice.hops.length > 0) ?? {
            hops: [hop],
        };
        out.choose(picked as never);
        out = (await mockHarness.flush()) as typeof out;
        expect(out.removed).toBeNull();
        expect(mockClearRemoved).toHaveBeenCalledWith('5Target');
    });
});
