import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

const mockToggle = jest.fn();
const mockLoad = jest.fn();
jest.mock('@/src/lib/watchlist', () => ({
    ...jest.requireActual('@/src/lib/watchlist'),
    loadSubnetWatchlist: () => mockLoad(),
    toggleSubnetWatchlist: (netuid: number) => mockToggle(netuid),
}));
jest.mock('@react-navigation/native', () => ({
    // Focus is the mount in this harness: the effect runs when its callback changes.
    useFocusEffect: (effect: () => void | (() => void)) => mockHarness.useEffect(effect, [effect]),
}));

let mockHarness: ReactHookHarness<ReturnType<typeof useSubnetWatchlist>>;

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

const { useSubnetWatchlist } =
    require('@/src/hooks/useSubnetWatchlist') as typeof import('@/src/hooks/useSubnetWatchlist');
const { Alert } = require('react-native') as { Alert: { alert: jest.Mock } };

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe('subnet watchlist hook', () => {
    beforeEach(() => {
        mockToggle.mockReset();
        mockLoad.mockReset();
        Alert.alert.mockClear();
    });
    afterEach(() => mockHarness.unmount());

    it('keeps the same array when a reload brings the same list', async () => {
        mockLoad.mockImplementation(async () => [1, 2]);
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useSubnetWatchlist({ alertOnLoadError: false }));
        await mockHarness.flush();
        const first = mockHarness.output.watchlist;
        expect(first).toEqual([1, 2]);

        await mockHarness.output.reload();
        await mockHarness.flush();

        expect(mockHarness.output.watchlist).toBe(first);
    });

    it('never lets a slow load put back the list a star tap just changed', async () => {
        const slow = deferred<number[]>();
        mockLoad.mockImplementation(() => slow.promise);
        mockToggle.mockResolvedValue({ ok: true, netuids: [7], isWatched: true });
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useSubnetWatchlist({ alertOnLoadError: false }));

        await mockHarness.output.toggleWatch(7);
        await mockHarness.flush();
        slow.resolve([]);
        await mockHarness.flush();

        expect(mockHarness.output.watchlist).toEqual([7]);
    });

    it('drops a toggle that answers after the network changed', async () => {
        const toggle = deferred<{ ok: true; netuids: number[]; isWatched: boolean }>();
        mockToggle.mockReturnValue(toggle.promise);
        let generation = 1;
        const lists: Record<number, number[]> = { 1: [3], 2: [9] };
        mockLoad.mockImplementation(async () => lists[generation]);
        mockHarness = new ReactHookHarness();
        mockHarness.render(() =>
            useSubnetWatchlist({ reloadKey: generation, alertOnLoadError: true })
        );
        await mockHarness.flush();

        const pending = mockHarness.output.toggleWatch(4);
        generation = 2;
        mockHarness.render();
        await mockHarness.flush();
        toggle.resolve({ ok: true, netuids: [3, 4], isWatched: true });
        await pending;
        await mockHarness.flush();

        expect(mockHarness.output.watchlist).toEqual([9]);
    });

    it('keeps the list and says so when a star tap could not be saved', async () => {
        mockLoad.mockImplementation(async () => [3]);
        mockToggle.mockResolvedValue({
            ok: false,
            netuids: [],
            isWatched: false,
            error: new Error('x'),
        });
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useSubnetWatchlist({ alertOnLoadError: false }));
        await mockHarness.flush();

        await mockHarness.output.toggleWatch(7);
        await mockHarness.flush();

        expect(mockHarness.output.watchlist).toEqual([3]);
        expect(Alert.alert).toHaveBeenCalledWith('Watchlist not saved', 'Please try again.');
    });

    it('stays quiet about a stale load that fails after a newer star tap', async () => {
        const slow = deferred<number[]>();
        mockLoad.mockImplementation(() => slow.promise);
        mockToggle.mockResolvedValue({ ok: true, netuids: [7], isWatched: true });
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useSubnetWatchlist({ alertOnLoadError: true }));

        await mockHarness.output.toggleWatch(7);
        await mockHarness.flush();
        slow.reject(new Error('storage unavailable'));
        await mockHarness.flush();

        expect(Alert.alert).not.toHaveBeenCalledWith('Watchlist unavailable', 'Please try again.');
        expect(mockHarness.output.watchlist).toEqual([7]);
    });

    it('tells the person about a failed load only where the screen asks for it', async () => {
        mockLoad.mockImplementation(async () => {
            throw new Error('storage unavailable');
        });
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useSubnetWatchlist({ alertOnLoadError: false }));
        await mockHarness.flush();
        expect(Alert.alert).not.toHaveBeenCalled();
        mockHarness.unmount();

        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useSubnetWatchlist({ alertOnLoadError: true }));
        await mockHarness.flush();
        expect(Alert.alert).toHaveBeenCalledWith('Watchlist unavailable', 'Please try again.');
    });
});
