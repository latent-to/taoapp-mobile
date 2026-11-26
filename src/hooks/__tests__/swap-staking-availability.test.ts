import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { useSwapStakingAvailability as Hook } from '../useSwapStakingAvailability';
import type { SwapSide } from '@/src/lib/swap/types';
import { buildSwapRoute, getSwapRouteCapabilities } from '@/src/lib/swap/route';

let mockHarness: ReactHookHarness<ReturnType<typeof Hook>>;
let mockRead: jest.Mock;
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: {} }));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useContext: () => ({ getSubtokenEnabled: mockRead }),
    useState: (initial: unknown) => mockHarness.useState(initial),
    useCallback: (fn: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useMemo: (fn: () => unknown, deps: readonly unknown[]) => mockHarness.useMemo(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: readonly unknown[]) =>
        mockHarness.useEffect(fn, deps),
}));
const { useSwapStakingAvailability } = require('../useSwapStakingAvailability') as {
    useSwapStakingAvailability: typeof Hook;
};
const free: SwapSide = { kind: 'freeTao' };
const sn = (netuid: number): SwapSide => ({ kind: 'netuid', netuid });
function deferred() {
    let resolve!: (enabled: boolean) => void;
    const promise = new Promise<boolean>(done => {
        resolve = done;
    });
    return { promise, resolve };
}
let args: Parameters<typeof Hook>[0];
const render = () => mockHarness.render(() => useSwapStakingAvailability(args));

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockRead = jest.fn(async () => true);
    args = { source: free, dest: null, chainCall: null, active: true, networkGeneration: 1 };
});
afterEach(() => mockHarness.unmount());

it('skips Available TAO, queries only a newly selected subnet, and not ordinary rerenders', async () => {
    expect(render().status).toBe('ready');
    expect(mockRead).not.toHaveBeenCalled();
    args.dest = sn(1);
    expect(render().status).toBe('checking');
    expect((await mockHarness.flush()).status).toBe('ready');
    for (let i = 0; i < 5; i++) render();
    expect(mockRead.mock.calls).toEqual([[1]]);
    args.source = sn(2);
    render();
    await mockHarness.flush();
    expect(mockRead.mock.calls).toEqual([[1], [2]]);
});

it.each(['source', 'dest'] as const)(
    'blocks a disabled %s even while the other side is loading',
    async side => {
        const other = deferred();
        mockRead.mockImplementation((netuid: number) =>
            netuid === 587 ? Promise.resolve(false) : other.promise
        );
        args.source = sn(side === 'source' ? 587 : 1);
        args.dest = sn(side === 'dest' ? 587 : 1);
        render();
        expect(await mockHarness.flush()).toMatchObject({
            status: 'disabled',
            disabledNetuid: 587,
        });
        other.resolve(true);
        expect(await mockHarness.flush()).toMatchObject({
            status: 'disabled',
            disabledNetuid: 587,
        });
    }
);

it('checks Root and deduplicates the same subnet on both sides', async () => {
    args.source = sn(0);
    args.dest = sn(0);
    render();
    await mockHarness.flush();
    expect(mockRead.mock.calls).toEqual([[0]]);
});

it('never grants a new selection using a late response, including A → B → A', async () => {
    const a = deferred(),
        b = deferred(),
        a2 = deferred();
    mockRead
        .mockReturnValueOnce(a.promise)
        .mockReturnValueOnce(b.promise)
        .mockReturnValueOnce(a2.promise);
    args.dest = sn(1);
    render();
    args.dest = sn(587);
    render();
    args.dest = sn(1);
    expect(render().status).toBe('checking');
    a.resolve(true);
    b.resolve(true);
    expect((await mockHarness.flush()).status).toBe('checking');
    a2.resolve(false);
    expect((await mockHarness.flush()).status).toBe('disabled');
});

it('invalidates permission synchronously on a network change and ignores the old network response', async () => {
    const old = deferred(),
        next = deferred();
    mockRead.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    args.dest = sn(1);
    render();
    args.networkGeneration = 2;
    expect(render().status).toBe('checking');
    old.resolve(true);
    expect((await mockHarness.flush()).status).toBe('checking');
    next.resolve(false);
    expect((await mockHarness.flush()).status).toBe('disabled');
});

it('keeps a failed read distinct from disabled and retries only the failed side', async () => {
    mockRead.mockImplementation(async (netuid: number) => {
        if (netuid === 587) throw new Error('offline');
        return true;
    });
    args.source = sn(1);
    args.dest = sn(587);
    render();
    expect((await mockHarness.flush()).status).toBe('unavailable');
    mockRead.mockResolvedValue(true);
    mockHarness.output.retry();
    expect((await mockHarness.flush()).status).toBe('ready');
    expect(mockRead.mock.calls).toEqual([[1], [587], [587]]);
});

it('does not read off screen and checks again on a new visit', async () => {
    args.dest = sn(1);
    args.active = false;
    render();
    expect(mockRead).not.toHaveBeenCalled();
    args.active = true;
    render();
    await mockHarness.flush();
    args.active = false;
    render();
    args.active = true;
    expect(render().status).toBe('checking');
    await mockHarness.flush();
    expect(mockRead).toHaveBeenCalledTimes(2);
});

it('clears the denied subnet immediately when selection changes and ignores its late response', async () => {
    const pending = deferred();
    mockRead.mockResolvedValueOnce(false).mockReturnValueOnce(pending.promise);
    args.dest = sn(587);
    render();
    expect(await mockHarness.flush()).toMatchObject({ status: 'disabled', disabledNetuid: 587 });
    args.dest = sn(1);
    expect(render()).toMatchObject({ status: 'checking', disabledNetuid: null });
    args.dest = free;
    expect(render()).toMatchObject({ status: 'ready', disabledNetuid: null });
    pending.resolve(false);
    expect(await mockHarness.flush()).toMatchObject({ status: 'ready', disabledNetuid: null });
});

it('names the source first if both subnets deny, including Root zero', async () => {
    mockRead.mockResolvedValue(false);
    args.source = sn(0);
    args.dest = sn(587);
    render();
    expect(await mockHarness.flush()).toMatchObject({ status: 'disabled', disabledNetuid: 0 });
    args.source = free;
    expect(render()).toMatchObject({ status: 'disabled', disabledNetuid: 587 });
});

it.each([false, true])(
    'allows a disabled subnet limit exit (full=%s) and retains its read',
    async full => {
        mockRead.mockResolvedValue(false);
        args.source = sn(587);
        args.dest = free;
        const route = buildSwapRoute({ source: args.source, dest: args.dest, unstakeAll: full })!;
        args.chainCall = getSwapRouteCapabilities(route).chainCall;
        expect(args.chainCall).toBe(full ? 'removeStakeFullLimit' : 'removeStakeLimit');
        expect(render()).toMatchObject({ status: 'ready', disabledNetuid: null });
        expect(await mockHarness.flush()).toMatchObject({ status: 'ready', disabledNetuid: null });
        expect(mockRead.mock.calls).toEqual([[587]]);

        // The same source becomes a stake transition: its known denial applies immediately.
        args.dest = sn(1);
        args.chainCall = getSwapRouteCapabilities(
            buildSwapRoute({ source: args.source, dest: args.dest })!
        ).chainCall;
        expect(render()).toMatchObject({ status: 'disabled', disabledNetuid: 587 });
        await mockHarness.flush();
        expect(mockRead.mock.calls).toEqual([[587], [1]]);
    }
);

it('does not let a failed flag read block a limited exit but restores it for a transition', async () => {
    mockRead.mockRejectedValue(new Error('offline'));
    args.source = sn(587);
    args.dest = free;
    args.chainCall = 'removeStakeLimit';
    render();
    expect(await mockHarness.flush()).toMatchObject({ status: 'ready', disabledNetuid: null });
    args.dest = sn(1);
    args.chainCall = 'swapStakeLimit';
    expect(render()).toMatchObject({ status: 'unavailable', disabledNetuid: null });
});

it('keeps Root ordinary removal gated and ignores an old exit response after network change', async () => {
    const old = deferred();
    mockRead.mockReturnValueOnce(old.promise).mockResolvedValueOnce(false);
    args.source = sn(587);
    args.dest = free;
    args.chainCall = 'removeStakeLimit';
    expect(render().status).toBe('ready');
    args.source = sn(0);
    args.chainCall = getSwapRouteCapabilities(
        buildSwapRoute({ source: args.source, dest: args.dest })!
    ).chainCall;
    expect(args.chainCall).toBe('removeStake');
    args.networkGeneration++;
    expect(render().status).toBe('checking');
    old.resolve(true);
    expect(await mockHarness.flush()).toMatchObject({ status: 'disabled', disabledNetuid: 0 });
});

it.each([
    'addStake',
    'addStakeLimit',
    'removeStake',
    'swapStakeLimit',
    'moveStake',
    'moveStakeLimit',
] as const)('does not exempt %s from the flag gate', async chainCall => {
    mockRead.mockResolvedValue(false);
    args.source = sn(1);
    args.dest = sn(2);
    args.chainCall = chainCall;
    render();
    expect((await mockHarness.flush()).status).toBe('disabled');
});
