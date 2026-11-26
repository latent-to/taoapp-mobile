import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { useSourceLockAvailability as Hook } from '../useSourceLockAvailability';
import type { StakeLockSnapshot } from '@/src/lib/stake-locks';

let mockHarness: ReactHookHarness<ReturnType<typeof Hook>>;
let mockRead: jest.Mock;
let mockStakes: jest.Mock;
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: {} }));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useContext: () => ({ getStakeLockSnapshot: mockRead, getStakeInfoStrict: mockStakes }),
    useState: (initial: unknown) => mockHarness.useState(initial),
    useCallback: (fn: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useMemo: (fn: () => unknown, deps: readonly unknown[]) => mockHarness.useMemo(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: readonly unknown[]) =>
        mockHarness.useEffect(fn, deps),
}));
const { useSourceLockAvailability } = require('../useSourceLockAvailability') as {
    useSourceLockAvailability: typeof Hook;
};
const data: StakeLockSnapshot = {
    kind: 'data',
    availability: new Map(),
    collateral: [],
    locks: [],
    perpetualFlags: new Map(),
    nominatorMinFactor: 0n,
    rootHold: null,
    unlockRateBlocks: 1n,
};
let args: Parameters<typeof Hook>[0];
const render = () => mockHarness.render(() => useSourceLockAvailability(args));
function deferred() {
    let resolve!: (data: StakeLockSnapshot) => void;
    const promise = new Promise<StakeLockSnapshot>(done => {
        resolve = done;
    });
    return { promise, resolve };
}
beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockRead = jest.fn(async () => data);
    mockStakes = jest.fn(async () => [{ netuid: 7, hotkey: 'h', stakeRao: 5n }]);
    args = { owner: 'owner-a', netuid: 7, networkGeneration: 1 };
});
afterEach(() => mockHarness.unmount());
it('reads once per owner/subnet/generation/attempt and retries the whole read', async () => {
    expect(render().status).toBe('checking');
    expect((await mockHarness.flush()).status).toBe('ready');
    render();
    render();
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(mockRead).toHaveBeenCalledWith('owner-a', [{ netuid: 7, hotkey: 'h', stakeRao: 5n }]);
    mockHarness.output.bump();
    expect((await mockHarness.flush()).status).toBe('ready');
    expect(mockRead).toHaveBeenCalledTimes(2);
    expect(mockStakes).toHaveBeenCalledTimes(2);
});
it('switches accounts synchronously and ignores a late response from another owner, including A→B→A', async () => {
    const a = deferred(),
        b = deferred(),
        a2 = deferred();
    mockRead
        .mockReturnValueOnce(a.promise)
        .mockReturnValueOnce(b.promise)
        .mockReturnValueOnce(a2.promise);
    render();
    await mockHarness.flush();
    args.owner = 'owner-b';
    expect(render().status).toBe('checking');
    await mockHarness.flush();
    args.owner = 'owner-a';
    expect(render().status).toBe('checking');
    await mockHarness.flush();
    a.resolve(data);
    b.resolve(data);
    expect((await mockHarness.flush()).status).toBe('checking');
    a2.resolve(data);
    expect((await mockHarness.flush()).status).toBe('ready');
});
it('invalidates an already ready account immediately, and a changed netuid/generation too', async () => {
    render();
    await mockHarness.flush();
    args.owner = 'target-coldkey';
    expect(render()).toMatchObject({ status: 'checking', data: null, stakes: null });
    await mockHarness.flush();
    args.netuid = 0;
    expect(render().status).toBe('checking');
    await mockHarness.flush();
    args.networkGeneration++;
    expect(render().status).toBe('checking');
});
it('turns probe absence off but keeps metadata/network failures failed and retries everything', async () => {
    mockRead.mockResolvedValueOnce({ kind: 'unsupported' });
    render();
    expect((await mockHarness.flush()).status).toBe('idle');
    mockRead.mockRejectedValueOnce(new Error('metadata failed'));
    mockHarness.output.retry();
    expect((await mockHarness.flush()).status).toBe('failed');
    mockHarness.output.retry();
    expect((await mockHarness.flush()).status).toBe('ready');
    expect(mockStakes).toHaveBeenCalledTimes(3);
});
it('does not read free TAO and never publishes late alpha data onto it', async () => {
    const old = deferred();
    mockRead.mockReturnValue(old.promise);
    render();
    await mockHarness.flush();
    args.netuid = null;
    expect(render().status).toBe('idle');
    old.resolve(data);
    expect((await mockHarness.flush()).status).toBe('idle');
    expect(mockRead).toHaveBeenCalledTimes(1);
});
it('fails closed on a failed gross stake read', async () => {
    mockStakes.mockRejectedValue(new Error('offline'));
    render();
    expect((await mockHarness.flush()).status).toBe('failed');
    expect(mockRead).not.toHaveBeenCalled();
});

it('keeps the same read across re-renders, and ignores a late subnet answer', async () => {
    render();
    await mockHarness.flush();
    render();
    await mockHarness.flush();
    expect(mockRead).toHaveBeenCalledTimes(1);
    const old = deferred(),
        next = deferred();
    mockRead.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    args.netuid = 8;
    render();
    await mockHarness.flush();
    args.netuid = 9;
    expect(render().status).toBe('checking');
    await mockHarness.flush();
    old.resolve(data);
    expect((await mockHarness.flush()).status).toBe('checking');
    next.resolve(data);
    expect((await mockHarness.flush()).status).toBe('ready');
});

it('keeps what it read out of sight, and back in sight reads again behind those figures', async () => {
    args.active = true;
    render();
    expect((await mockHarness.flush()).status).toBe('ready');
    args.active = false;
    expect(render()).toMatchObject({ status: 'ready', stakes: [{ netuid: 7 }] });
    await mockHarness.flush();
    expect(mockRead).toHaveBeenCalledTimes(1);

    const again = deferred();
    mockRead.mockReturnValueOnce(again.promise);
    args.active = true;
    expect(render().status).toBe('ready');
    await mockHarness.flush();
    expect(mockRead).toHaveBeenCalledTimes(2);
    expect(mockHarness.output.status).toBe('ready');
    again.resolve(data);
    expect((await mockHarness.flush()).status).toBe('ready');
});

it('reads nothing out of sight, and reads once back in sight', async () => {
    args.active = false;
    expect(render().status).toBe('checking');
    await mockHarness.flush();
    expect(mockRead).not.toHaveBeenCalled();
    args.active = true;
    render();
    expect((await mockHarness.flush()).status).toBe('ready');
    expect(mockRead).toHaveBeenCalledTimes(1);
});
