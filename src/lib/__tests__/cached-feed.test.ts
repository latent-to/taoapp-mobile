import { awaitsFirstData, createCachedFeed, EMPTY_FEED_STATE } from '../cached-feed';
import type { LastGoodCache, LastGoodValue } from '../last-good-cache';
import { disposeCustomSessionCaches, type NetworkCacheScope } from '../network-cache-scope';

const finney: NetworkCacheScope = {
    generation: 1,
    genesisHash: 'genesis-finney',
    backendIdentity: 'https://api.tao.app',
    customSessionId: null,
    persistence: 'persistent',
};
const testnet: NetworkCacheScope = { ...finney, generation: 2, genesisHash: 'genesis-test' };

const isList = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every(item => typeof item === 'string');

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((ok, fail) => {
        resolve = ok;
        reject = fail;
    });
    return { promise, resolve, reject };
}

function fakeDisk(stored: LastGoodValue<string[]> | null = null) {
    const saved: string[][] = [];
    const cache: LastGoodCache<string[]> = {
        load: jest.fn(async () => stored),
        store: jest.fn(async (data: string[]) => {
            saved.push(data);
        }),
    };
    return { cache, saved };
}

function setup({
    persistence = 'memory',
    memoryLimit,
    disk = fakeDisk(),
    active = new Set<NetworkCacheScope>([finney, testnet]),
}: {
    persistence?: 'disk' | 'memory';
    memoryLimit?: number;
    disk?: ReturnType<typeof fakeDisk>;
    active?: Set<NetworkCacheScope>;
} = {}) {
    let clock = 1_000_000;
    const feed = createCachedFeed<string[]>({
        name: 'test',
        schema: 1,
        persistence,
        isData: isList,
        staleAfterMs: 30_000,
        memoryLimit,
        now: () => clock,
        isScopeActive: scope => active.has(scope),
        lastGoodFor: () => disk.cache,
    });
    return {
        feed,
        disk,
        active,
        tick: (ms: number) => {
            clock += ms;
        },
        now: () => clock,
    };
}

describe('a cached feed', () => {
    it('keys data by network, backend, feed, schema and owner', () => {
        const { feed } = setup();
        const keys = new Set([
            feed.keyFor(finney, '5Alice'),
            feed.keyFor(finney, '5Bob'),
            feed.keyFor(testnet, '5Alice'),
            feed.keyFor({ ...finney, backendIdentity: 'https://other' }, '5Alice'),
        ]);
        expect(keys.size).toBe(4);
    });

    it('says it is loading at once, then shows what arrived', async () => {
        const { feed } = setup();
        const key = feed.keyFor(finney, '5Alice');
        const answer = deferred<string[]>();
        const run = feed.sync({ key, scope: finney, fetch: () => answer.promise });
        expect(feed.read(key)).toMatchObject({ data: null, loading: true });
        answer.resolve(['a']);
        await run;
        expect(feed.read(key)).toMatchObject({ data: ['a'], loading: false, failed: false });
    });

    it('asks the network once for a key, however many ask at once', async () => {
        const { feed } = setup();
        const key = feed.keyFor(finney, '5Alice');
        const fetch = jest.fn(async () => ['a']);
        await Promise.all([
            feed.sync({ key, scope: finney, fetch }),
            feed.sync({ key, scope: finney, fetch }),
            feed.sync({ key, scope: finney, fetch, force: true }),
        ]);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('refreshes only what is stale, unless forced', async () => {
        const { feed, tick } = setup();
        const key = feed.keyFor(finney, '5Alice');
        const fetch = jest.fn(async () => ['a']);
        await feed.sync({ key, scope: finney, fetch });
        tick(29_000);
        await feed.sync({ key, scope: finney, fetch });
        expect(fetch).toHaveBeenCalledTimes(1);
        await feed.sync({ key, scope: finney, fetch, force: true });
        expect(fetch).toHaveBeenCalledTimes(2);
        tick(30_000);
        await feed.sync({ key, scope: finney, fetch });
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('keeps what is shown when a refresh fails, and says so until one succeeds', async () => {
        const { feed } = setup();
        const key = feed.keyFor(finney, '5Alice');
        await feed.sync({ key, scope: finney, fetch: async () => ['a'] });
        await feed.sync({
            key,
            scope: finney,
            fetch: async () => {
                throw new Error('offline');
            },
            force: true,
        });
        expect(feed.read(key)).toMatchObject({ data: ['a'], failed: true, loading: false });
        await feed.sync({ key, scope: finney, fetch: async () => ['b'], force: true });
        expect(feed.read(key)).toMatchObject({ data: ['b'], failed: false });
    });

    it('holds a key once it was asked for, even while nothing arrived', async () => {
        const { feed } = setup();
        const key = feed.keyFor(finney, '5Alice');
        expect(feed.holds(key)).toBe(false);
        await feed.sync({
            key,
            scope: finney,
            fetch: async () => {
                throw new Error('offline');
            },
        });
        expect(feed.read(key).data).toBeNull();
        expect(feed.holds(key)).toBe(true);
    });

    it('reads as on its way until a first load fails, and again at once on Retry', async () => {
        const { feed } = setup();
        const key = feed.keyFor(finney, '5Alice');
        expect(awaitsFirstData(feed.read(key))).toBe(true);
        await feed.sync({
            key,
            scope: finney,
            fetch: async () => {
                throw new Error('offline');
            },
        });
        // Failed with nothing to show: the list says so, not a skeleton.
        expect(awaitsFirstData(feed.read(key))).toBe(false);
        const answer = deferred<string[]>();
        const retry = feed.sync({ key, scope: finney, fetch: () => answer.promise, force: true });
        expect(awaitsFirstData(feed.read(key))).toBe(true);
        answer.resolve([]);
        await retry;
        // Loaded, even if empty: it is the list's empty state from here.
        expect(awaitsFirstData(feed.read(key))).toBe(false);
    });

    it('fetches again after being expired, however recent its copy, and keeps it shown', async () => {
        const { feed } = setup();
        const key = feed.keyFor(finney, '5Alice');
        await feed.sync({ key, scope: finney, fetch: async () => ['a'] });
        const again = jest.fn(async () => ['b']);
        await feed.sync({ key, scope: finney, fetch: again });
        expect(again).not.toHaveBeenCalled();

        feed.expire(key);
        expect(feed.read(key).data).toEqual(['a']);
        await feed.sync({ key, scope: finney, fetch: again });
        expect(again).toHaveBeenCalledTimes(1);
        expect(feed.read(key).data).toEqual(['b']);
        // Nothing held: nothing to expire.
        feed.expire(feed.keyFor(finney, '5Nobody'));
        expect(feed.holds(feed.keyFor(finney, '5Nobody'))).toBe(false);
    });

    it('publishes nothing from a request whose network went away', async () => {
        const { feed, active } = setup();
        const key = feed.keyFor(finney, '5Alice');
        const answer = deferred<string[]>();
        const run = feed.sync({ key, scope: finney, fetch: () => answer.promise });
        active.delete(finney);
        answer.resolve(['old-finney-row']);
        await run;
        expect(feed.read(key)).toMatchObject({ data: null, loading: false, failed: false });
    });

    it('runs its own request when the network came back while one from before was on its way', async () => {
        const { feed, active } = setup();
        // Finney left and came back: the same key, a new session.
        const back: NetworkCacheScope = { ...finney, generation: 3 };
        const key = feed.keyFor(finney, '5Alice');
        expect(feed.keyFor(back, '5Alice')).toBe(key);
        const before = deferred<string[]>();
        const oldRun = feed.sync({ key, scope: finney, fetch: () => before.promise });
        active.delete(finney);
        active.add(back);

        const now = deferred<string[]>();
        const newRun = feed.sync({ key, scope: back, fetch: () => now.promise });
        // The request from before settles first: it neither publishes nor stops the new one.
        before.resolve(['old-session-row']);
        await oldRun;
        expect(feed.read(key)).toMatchObject({ data: null, loading: true });

        now.resolve(['row']);
        await newRun;
        expect(feed.read(key)).toMatchObject({ data: ['row'], loading: false, failed: false });
    });

    it('restores the disk copy again in a session after one whose restore came too late', async () => {
        const disk = fakeDisk({ data: ['kept'], observedAt: 1_000_000 });
        const { feed, active } = setup({ persistence: 'disk', disk });
        const back: NetworkCacheScope = { ...finney, generation: 3 };
        const key = feed.keyFor(finney, '5Alice');
        const oldRun = feed.sync({ key, scope: finney, fetch: async () => ['live'] });
        // The network leaves before the disk answers: nothing is shown from that session.
        active.delete(finney);
        await oldRun;
        expect(feed.read(key).data).toBeNull();

        active.add(back);
        const never = jest.fn(async () => ['live']);
        await feed.sync({ key, scope: back, fetch: never });
        // Fresh on disk: shown, and not fetched over.
        expect(feed.read(key).data).toEqual(['kept']);
        expect(never).not.toHaveBeenCalled();
    });

    it('restores the last good copy from disk, then refreshes it when stale', async () => {
        const disk = fakeDisk({ data: ['kept'], observedAt: 1_000_000 - 60_000 });
        const { feed } = setup({ persistence: 'disk', disk });
        const key = feed.keyFor(finney, '5Alice');
        const answer = deferred<string[]>();
        const run = feed.sync({ key, scope: finney, fetch: () => answer.promise });
        await Promise.resolve();
        await Promise.resolve();
        expect(feed.read(key)).toMatchObject({ data: ['kept'], loading: true });
        answer.resolve(['live']);
        await run;
        expect(feed.read(key).data).toEqual(['live']);
        expect(disk.saved).toEqual([['live']]);
    });

    it('reaches the network on a forced ask that lands while a fresh disk copy is read', async () => {
        const disk = fakeDisk({ data: ['kept'], observedAt: 1_000_000 });
        const { feed } = setup({ persistence: 'disk', disk });
        const key = feed.keyFor(finney, '5Alice');
        const quiet = jest.fn(async () => ['quiet']);
        const pulled = jest.fn(async () => ['pulled']);
        // A quiet refresh starts reading the disk; a pull lands before it knows the copy is fresh.
        const opening = feed.sync({ key, scope: finney, fetch: quiet });
        const pull = feed.sync({ key, scope: finney, fetch: pulled, force: true });
        await Promise.all([opening, pull]);
        expect(quiet).not.toHaveBeenCalled();
        expect(pulled).toHaveBeenCalledTimes(1);
        expect(feed.read(key).data).toEqual(['pulled']);
    });

    it('meets a forced ask with a request already on its way to the network', async () => {
        const { feed } = setup();
        const key = feed.keyFor(finney, '5Alice');
        const answer = deferred<string[]>();
        const fetchOnce = jest.fn(() => answer.promise);
        const opening = feed.sync({ key, scope: finney, fetch: fetchOnce });
        await Promise.resolve();
        await Promise.resolve();
        const pulled = jest.fn(async () => ['pulled']);
        const pull = feed.sync({ key, scope: finney, fetch: pulled, force: true });
        answer.resolve(['live']);
        await Promise.all([opening, pull]);
        expect(fetchOnce).toHaveBeenCalledTimes(1);
        expect(pulled).not.toHaveBeenCalled();
        expect(feed.read(key).data).toEqual(['live']);
    });

    it('does not fetch over a fresh copy from disk', async () => {
        const disk = fakeDisk({ data: ['kept'], observedAt: 1_000_000 - 1_000 });
        const { feed } = setup({ persistence: 'disk', disk });
        const key = feed.keyFor(finney, '5Alice');
        const fetch = jest.fn(async () => ['live']);
        await feed.sync({ key, scope: finney, fetch });
        expect(fetch).not.toHaveBeenCalled();
        expect(feed.read(key)).toMatchObject({ data: ['kept'], loading: false });
    });

    it('never lets the disk copy replace newer live data', async () => {
        const load = deferred<LastGoodValue<string[]> | null>();
        const disk = fakeDisk();
        disk.cache.load = () => load.promise;
        const { feed } = setup({ persistence: 'disk', disk });
        const key = feed.keyFor(finney, '5Alice');
        // A forced refresh is in the air; the disk answers late with an older copy.
        const run = feed.sync({ key, scope: finney, fetch: async () => ['live'], force: true });
        load.resolve({ data: ['kept'], observedAt: 1 });
        await run;
        expect(feed.read(key).data).toEqual(['live']);
    });

    it('keeps at most the limit of owners in memory, never one that is shown', async () => {
        const { feed } = setup({ memoryLimit: 2 });
        const keys = ['1', '2', '3'].map(owner => feed.keyFor(finney, owner));
        const unsubscribe = feed.subscribe(keys[0], () => undefined);
        for (const key of keys) {
            await feed.sync({ key, scope: finney, fetch: async () => [key] });
        }
        expect(feed.read(keys[0]).data).toEqual([keys[0]]);
        expect(feed.read(keys[1])).toBe(EMPTY_FEED_STATE);
        expect(feed.read(keys[2]).data).toEqual([keys[2]]);
        unsubscribe();
    });

    it('tells a key’s listeners when it changes', async () => {
        const { feed } = setup();
        const key = feed.keyFor(finney, '5Alice');
        const heard = jest.fn();
        const unsubscribe = feed.subscribe(key, heard);
        await feed.sync({ key, scope: finney, fetch: async () => ['a'] });
        expect(heard).toHaveBeenCalled();
        unsubscribe();
    });

    it('forgets a custom session’s data with the session', async () => {
        const custom: NetworkCacheScope = {
            ...finney,
            customSessionId: 'session-1',
            persistence: 'memory-only',
        };
        const { feed } = setup({ active: new Set([custom]) });
        const key = feed.keyFor(custom, '5Alice');
        await feed.sync({ key, scope: custom, fetch: async () => ['a'] });
        expect(feed.read(key).data).toEqual(['a']);
        disposeCustomSessionCaches('session-1');
        expect(feed.read(key)).toBe(EMPTY_FEED_STATE);
    });
});

describe('forgetting an owner (account deletion)', () => {
    const flush = () => new Promise<void>(resolve => setImmediate(resolve));

    it('fences a fetch already in flight: nothing reaches memory or disk', async () => {
        const disk = fakeDisk();
        const { feed } = setup({ persistence: 'disk', disk });
        const key = feed.keyFor(finney, '5Alice');
        const answer = deferred<string[]>();
        const run = feed.sync({ key, scope: finney, fetch: () => answer.promise });
        await flush();

        feed.forgetOwner('5Alice');
        answer.resolve(['late']);
        await run;

        expect(feed.read(key)).toEqual(EMPTY_FEED_STATE);
        expect(feed.holds(key)).toBe(false);
        expect(disk.saved).toEqual([]);
    });

    it('fences a restore already in flight: the disk copy is not republished', async () => {
        const stored = deferred<LastGoodValue<string[]> | null>();
        const disk = {
            saved: [] as string[][],
            cache: {
                load: jest.fn(() => stored.promise),
                store: jest.fn(async () => undefined),
            } as LastGoodCache<string[]>,
        };
        const { feed } = setup({ persistence: 'disk', disk: disk as never });
        const key = feed.keyFor(finney, '5Alice');
        const run = feed.sync({ key, scope: finney, fetch: async () => ['live'] });
        await flush();

        feed.forgetOwner('5Alice');
        stored.resolve({ data: ['from-disk'], observedAt: 999 });
        await run;

        expect(feed.read(key)).toEqual(EMPTY_FEED_STATE);
        expect(feed.holds(key)).toBe(false);
    });

    it('leaves other owners alone and lets the forgotten one start clean later', async () => {
        const { feed } = setup();
        const alice = feed.keyFor(finney, '5Alice');
        const bob = feed.keyFor(finney, '5Bob');
        await feed.sync({ key: alice, scope: finney, fetch: async () => ['a'] });
        await feed.sync({ key: bob, scope: finney, fetch: async () => ['b'] });

        feed.forgetOwner('5Alice');
        expect(feed.holds(alice)).toBe(false);
        expect(feed.read(bob).data).toEqual(['b']);

        await feed.sync({ key: alice, scope: finney, fetch: async () => ['fresh'] });
        expect(feed.read(alice).data).toEqual(['fresh']);
    });

    it('does not let a waiter revive a forgotten key through the force path', async () => {
        const disk = fakeDisk({ data: ['kept'], observedAt: 1_000_000 });
        const { feed } = setup({ persistence: 'disk', disk });
        const key = feed.keyFor(finney, '5Alice');
        // First ask finds the disk copy fresh and never fetches.
        const first = feed.sync({ key, scope: finney, fetch: async () => ['net-1'] });
        const fetches: string[][] = [];
        // A forced ask waits on it, then would normally re-ask to reach the network.
        const forced = feed.sync({
            key,
            scope: finney,
            force: true,
            fetch: async () => {
                fetches.push(['net-2']);
                return ['net-2'];
            },
        });
        feed.forgetOwner('5Alice');
        await first;
        await forced;
        expect(fetches).toEqual([]);
        expect(feed.holds(key)).toBe(false);
    });

    it('fences the failure path too: a rejection after forgetting leaves no trace', async () => {
        const { feed } = setup();
        const key = feed.keyFor(finney, '5Alice');
        const answer = deferred<string[]>();
        const run = feed.sync({ key, scope: finney, fetch: () => answer.promise });
        await flush();

        feed.forgetOwner('5Alice');
        answer.reject(new Error('late failure'));
        await run;

        expect(feed.read(key)).toEqual(EMPTY_FEED_STATE);
        expect(feed.holds(key)).toBe(false);
    });

    it('gives a forgotten disk key a clean new life: fresh fetch, fresh disk handle', async () => {
        const disk = fakeDisk();
        const { feed } = setup({ persistence: 'disk', disk });
        const key = feed.keyFor(finney, '5Alice');
        await feed.sync({ key, scope: finney, fetch: async () => ['old'] });
        expect(disk.saved).toEqual([['old']]);

        feed.forgetOwner('5Alice');
        await feed.sync({ key, scope: finney, fetch: async () => ['fresh'] });
        expect(feed.read(key).data).toEqual(['fresh']);
        expect(disk.saved).toEqual([['old'], ['fresh']]);
    });
});
