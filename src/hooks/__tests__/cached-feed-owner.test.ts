import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { FeedState } from '@/src/lib/cached-feed';

let mockHarness: ReactHookHarness<FeedState<string[]>>;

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
        useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
    };
});

// The screen is in view: the focus effect runs as an effect of its callback.
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: (callback: () => void) => mockHarness.useEffect(() => callback(), [callback]),
}));

jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: 0 }),
}));

const { createCachedFeed } =
    require('@/src/lib/cached-feed') as typeof import('@/src/lib/cached-feed');
const { useCachedFeed } =
    require('@/src/hooks/useCachedFeed') as typeof import('@/src/hooks/useCachedFeed');
const { captureNetworkCacheScope } =
    require('@/src/lib/network-cache-scope') as typeof import('@/src/lib/network-cache-scope');

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(ok => {
        resolve = ok;
    });
    return { promise, resolve };
}

describe('a cached feed on screen', () => {
    afterEach(() => mockHarness.unmount());

    it('fetches for the owner a request was made for, when the owner changes before it runs', async () => {
        // The disk is slow: both requests wait on it before they fetch.
        const disk = deferred<null>();
        const feed = createCachedFeed<string[]>({
            name: 'owner-race',
            schema: 1,
            persistence: 'disk',
            isData: (value): value is string[] => Array.isArray(value),
            isScopeActive: () => true,
            lastGoodFor: () => ({ load: () => disk.promise, store: async () => undefined }),
        });
        const fetch = jest.fn(async (owner: string) => [`history of ${owner}`]);
        let owner = '5Alice';
        mockHarness = new ReactHookHarness();

        mockHarness.render(() => useCachedFeed(feed, owner, fetch));
        await mockHarness.flush();
        // Another account is chosen while Alice's kept copy is still being read.
        owner = '5Bob';
        mockHarness.render();
        await mockHarness.flush();

        disk.resolve(null);
        await mockHarness.flush();
        await mockHarness.flush();

        const scope = captureNetworkCacheScope();
        expect(fetch.mock.calls.map(([asked]) => asked).sort()).toEqual(['5Alice', '5Bob']);
        expect(feed.read(feed.keyFor(scope, '5Alice')).data).toEqual(['history of 5Alice']);
        expect(feed.read(feed.keyFor(scope, '5Bob')).data).toEqual(['history of 5Bob']);
    });
});
