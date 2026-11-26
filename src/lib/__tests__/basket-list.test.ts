import { encodeAddress, decodeAddress, blake2AsU8a } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import {
    basketBuyKeys,
    BASKET_NAV_RUNTIME_METHOD,
    fetchBasketList,
    isBasketList,
    shapeBasketList,
    type BasketList,
} from '../basket-buy';
import { BETA_BASKET_API_ID, CLAIM_PREVIEWS_RUNTIME_METHOD } from '../root-claim';
import { createLastGoodCache } from '../last-good-cache';
import { createCachedFeed } from '../cached-feed';
import type { NetworkCacheScope } from '../network-cache-scope';
import { SubtensorWSClient } from '../subtensor-ws-client';

const BLOCK = `0x${'ab'.repeat(32)}`;
const ADDRESS = encodeAddress(new Uint8Array(32).fill(90), 42);
const keys = Array.from({ length: 9 }, (_, i) => encodeAddress(new Uint8Array(32).fill(i + 1), 42));
const storageKey = (prefix: string, address: string) => {
    const raw = decodeAddress(address);
    return prefix + u8aToHex(blake2AsU8a(raw, 128)).slice(2) + u8aToHex(raw).slice(2);
};
const u64 = (v: bigint) => {
    const out = Buffer.alloc(8);
    out.writeBigUInt64LE(v);
    return `0x${out.toString('hex')}`;
};
const flush = () => new Promise<void>(r => setImmediate(r));
function setup(root = keys, funds = keys) {
    return {
        getStorageKeysPaged: jest.fn(async (prefix: string, count: number, cursor: string) =>
            (prefix === basketBuyKeys.rootUidsPrefix() ? root : funds)
                .map(k => storageKey(prefix, k))
                .sort()
                .filter(k => k > cursor)
                .slice(0, count)
        ),
        getStorageRaw: jest.fn(async (_key: string): Promise<string | null> => null),
        callRuntime: jest.fn(async (method: string, _args: string) =>
            method === CLAIM_PREVIEWS_RUNTIME_METHOD ? '0x00' : u64(1n)
        ),
    };
}

describe('the lightweight basket directory', () => {
    it('reads only the intersection, uses redeemable rather than accrued amounts, and keeps exact NAV', async () => {
        const reader = setup([keys[0], keys[1], keys[2]], [keys[0], keys[1], keys[3]]);
        const preview = Buffer.alloc(84);
        Buffer.from(decodeAddress(keys[0])).copy(preview, 0);
        preview.writeBigUInt64LE(100n, 40); // accrued
        preview.writeBigUInt64LE(93n, 48); // redeemable, after dust
        reader.callRuntime.mockImplementation(async (method, args) => {
            if (method === CLAIM_PREVIEWS_RUNTIME_METHOD) return `0x04${preview.toString('hex')}`;
            return args === u8aToHex(decodeAddress(keys[0]))
                ? u64(0n)
                : u64(18_446_744_073_709_551_615n);
        });
        const result = await fetchBasketList(reader, ADDRESS, BLOCK);
        expect(result).toEqual({
            kind: 'ready',
            blockHash: BLOCK,
            seeding: false,
            baskets: [
                { hotkey: keys[1], navRao: '18446744073709551615', positionRao: null },
                { hotkey: keys[0], navRao: '0', positionRao: '93' },
            ],
        });
        expect(
            reader.callRuntime.mock.calls.filter(([m]) => m === BASKET_NAV_RUNTIME_METHOD)
        ).toHaveLength(2);
        expect(reader.callRuntime).toHaveBeenCalledWith(
            CLAIM_PREVIEWS_RUNTIME_METHOD,
            u8aToHex(decodeAddress(ADDRESS))
        );
    });

    it('bounds concurrency at four and preserves tie order when responses arrive backwards', async () => {
        const reader = setup();
        const pending: (() => void)[] = [];
        let active = 0,
            peak = 0;
        reader.callRuntime.mockImplementation(
            () =>
                new Promise(resolve => {
                    active++;
                    peak = Math.max(peak, active);
                    pending.push(() => {
                        active--;
                        resolve(u64(5n));
                    });
                })
        );
        const run = fetchBasketList(reader, null, BLOCK);
        await flush();
        expect(pending).toHaveLength(4);
        while (pending.length) {
            pending
                .splice(0)
                .reverse()
                .forEach(resolve => resolve());
            await flush();
        }
        const result = await run;
        const ordered = keys
            .map(k => ({ k, key: storageKey(basketBuyKeys.sharesPrefix(), k) }))
            .sort((a, b) => (a.key < b.key ? -1 : 1))
            .map(x => x.k);
        expect(peak).toBe(4);
        expect(result.kind === 'ready' && result.baskets.map(r => r.hotkey)).toEqual(ordered);
        expect(reader.callRuntime.mock.calls.every(([m]) => m === BASKET_NAV_RUNTIME_METHOD)).toBe(
            true
        );
    });

    it.each(['0x', '0x00', '0x000000000000000000', '0xzz00000000000000'])(
        'rejects malformed NAV %s',
        async hex => {
            const reader = setup([keys[0]], [keys[0]]);
            reader.callRuntime.mockResolvedValue(hex);
            await expect(fetchBasketList(reader, null, BLOCK)).rejects.toThrow('NAV layout');
        }
    );

    it('fails the whole read and does not schedule another chunk after a NAV failure', async () => {
        const reader = setup();
        reader.callRuntime.mockRejectedValueOnce(new Error('offline'));
        await expect(fetchBasketList(reader, null, BLOCK)).rejects.toThrow('offline');
        await flush();
        expect(reader.callRuntime).toHaveBeenCalledTimes(4);
    });

    it('does not treat a failed personal preview as an absent position', async () => {
        const reader = setup([], []);
        reader.callRuntime.mockRejectedValue(new Error('preview failed'));
        await expect(fetchBasketList(reader, ADDRESS, BLOCK)).rejects.toThrow('preview failed');
    });

    it('paginates past 1000 keys and values none of the off-Root funds', async () => {
        const funds = Array.from({ length: 1001 }, (_, i) => {
            const b = new Uint8Array(32);
            new DataView(b.buffer).setUint32(0, i + 1);
            return encodeAddress(b, 42);
        });
        const reader = setup([], funds);
        await expect(fetchBasketList(reader, null, BLOCK)).resolves.toMatchObject({
            kind: 'ready',
            baskets: [],
        });
        expect(
            reader.getStorageKeysPaged.mock.calls.filter(
                ([p]) => p === basketBuyKeys.sharesPrefix()
            )
        ).toHaveLength(2);
        expect(reader.callRuntime).not.toHaveBeenCalled();
    });

    it('rejects repeated or foreign storage keys instead of hanging or publishing partial data', async () => {
        const reader = setup();
        reader.getStorageKeysPaged.mockImplementation(async prefix => {
            const key = storageKey(prefix, keys[0]);
            return [key, key];
        });
        await expect(fetchBasketList(reader, null, BLOCK)).rejects.toThrow('cursor');
        reader.getStorageKeysPaged.mockResolvedValue(['0x01']);
        await expect(fetchBasketList(reader, null, BLOCK)).rejects.toThrow('storage key');
    });

    it('keeps the existing zero-value filtering and seeding state', async () => {
        const reader = setup();
        reader.callRuntime.mockResolvedValue(u64(0n));
        reader.getStorageRaw.mockResolvedValue('0x01');
        await expect(fetchBasketList(reader, null, BLOCK)).resolves.toEqual({
            kind: 'ready',
            blockHash: BLOCK,
            seeding: true,
            baskets: [],
        });
    });
});

describe('basket list cache payload', () => {
    const snapshot: BasketList = {
        kind: 'ready',
        blockHash: BLOCK,
        seeding: false,
        baskets: shapeBasketList(
            [{ hotkey: keys[0], navRao: 18_446_744_073_709_551_615n }],
            new Map([[keys[0], 9_007_199_254_740_993n]]),
            new Set([keys[0]])
        ),
    };
    it('round-trips amounts above Number precision through the actual last-good serializer', async () => {
        let raw: unknown = null;
        const cache = createLastGoodCache({
            key: 'test-baskets',
            scope: {
                generation: 1,
                genesisHash: BLOCK,
                backendIdentity: 'none',
                customSessionId: null,
                persistence: 'persistent',
            },
            isData: isBasketList,
            isScopeActive: () => true,
            isScopeVerified: () => true,
            loadRaw: async () => raw,
            saveRaw: async (_key, value) => {
                raw = JSON.parse(JSON.stringify(value));
            },
        });
        await cache.store(snapshot);
        expect((await cache.load())?.data).toEqual(snapshot);
    });
    it.each([1, 1n, '-1', '1.5', '1e9', '', '01', '18446744073709551616'])(
        'rejects invalid persisted rao %s',
        amount => {
            expect(
                isBasketList({
                    ...snapshot,
                    baskets: [{ hotkey: keys[0], navRao: amount, positionRao: null }],
                })
            ).toBe(false);
        }
    );
    it('rejects incomplete snapshots and accepts supported/unavailable states', () => {
        expect(isBasketList(snapshot)).toBe(true);
        expect(isBasketList({ kind: 'unavailable' })).toBe(true);
        expect(isBasketList({ ...snapshot, blockHash: '' })).toBe(false);
        expect(isBasketList({ ...snapshot, baskets: [null] })).toBe(false);
    });
});

describe('basket list client binding', () => {
    function clientFor(apis = [[BETA_BASKET_API_ID, 5]]) {
        const client = new SubtensorWSClient();
        const reader = setup([keys[0]], [keys[0]]);
        const call = jest.fn(async (method: string, params: any[]) => {
            if (method === 'chain_getBlockHash') return BLOCK;
            if (method === 'state_getRuntimeVersion') return { apis };
            if (method === 'state_getKeysPaged')
                return reader.getStorageKeysPaged(params[0], params[1], params[2]);
            if (method === 'state_getStorage') return null;
            if (method === 'state_call') return reader.callRuntime(params[0], params[1]);
            throw new Error(`Unexpected RPC ${method}`);
        });
        (client as any).call = call;
        (client as any).getCallIndices = jest.fn(
            async () => new Map([['SubtensorModule.stake_into_basket', {}]])
        );
        return { client, call };
    }
    it('pins runtime API, NAV, previews, seed and membership reads to the same block', async () => {
        const { client, call } = clientFor();
        await client.getBasketList(ADDRESS);
        for (const [method, params] of call.mock.calls) {
            if (method !== 'chain_getBlockHash') expect(params.at(-1)).toBe(BLOCK);
        }
        expect(
            call.mock.calls.some(
                ([m, p]) => m === 'state_call' && p[0] === BASKET_NAV_RUNTIME_METHOD
            )
        ).toBe(true);
        expect(
            call.mock.calls.some(
                ([m, p]) => m === 'state_call' && p[0].includes('get_all_validator_baskets')
            )
        ).toBe(false);
    });
    it('keeps the unsupported-runtime gate and makes no basket reads', async () => {
        const { client, call } = clientFor([]);
        await expect(client.getBasketList(null)).resolves.toEqual({ kind: 'unavailable' });
        expect(call.mock.calls.map(([m]) => m)).toEqual([
            'chain_getBlockHash',
            'state_getRuntimeVersion',
        ]);
    });
    it('leaves existing transaction readers unpinned by default', async () => {
        const { client, call } = clientFor();
        const reader = (client as any).rootClaimReader();
        await reader.callRuntime('test', '0x');
        await reader.getStorageRaw('0xkey');
        expect(call).toHaveBeenCalledWith('state_call', ['test', '0x']);
        expect(call).toHaveBeenCalledWith('state_getStorage', ['0xkey']);
    });
});

it('drains the failing NAV chunk before allowing a retry', async () => {
    const reader = setup();
    let release!: () => void;
    const pending = new Promise<string>(resolve => {
        release = () => resolve(u64(1n));
    });
    reader.callRuntime.mockRejectedValueOnce(new Error('NAV failed')).mockReturnValue(pending);
    let settled = false;
    const run = fetchBasketList(reader, null, BLOCK).catch(e => {
        settled = true;
        return e.message;
    });
    await flush();
    expect(settled).toBe(false);
    expect(reader.callRuntime).toHaveBeenCalledTimes(4);
    release();
    await expect(run).resolves.toBe('NAV failed');
    expect(reader.callRuntime).toHaveBeenCalledTimes(4);
});

it('stops after the active NAV chunk and drains it when a personal preview fails', async () => {
    const reader = setup();
    let rejectPreview!: (e: Error) => void;
    const preview = new Promise<string>((_r, reject) => {
        rejectPreview = reject;
    });
    let release!: () => void;
    const nav = new Promise<string>(resolve => {
        release = () => resolve(u64(1n));
    });
    reader.callRuntime.mockImplementation(method =>
        method === CLAIM_PREVIEWS_RUNTIME_METHOD ? preview : nav
    );
    let settled = false;
    const run = fetchBasketList(reader, ADDRESS, BLOCK).catch(() => {
        settled = true;
    });
    await flush();
    expect(reader.callRuntime).toHaveBeenCalledTimes(5);
    rejectPreview(new Error('offline'));
    await flush();
    expect(settled).toBe(false);
    release();
    await run;
    expect(settled).toBe(true);
    expect(reader.callRuntime).toHaveBeenCalledTimes(5);
});

it.each(['root', 'funds', 'seed', 'preview'] as const)(
    'drains key scans and holds the feed slot after a %s failure',
    async failure => {
        const reader = setup([], []);
        let rejectRead!: (error: Error) => void;
        const failed = new Promise<never>((_resolve, reject) => {
            rejectRead = reject;
        });
        let releasePage!: (page: string[]) => void;
        const pendingPage = new Promise<string[]>(resolve => {
            releasePage = resolve;
        });
        const rootPrefix = basketBuyKeys.rootUidsPrefix();
        const fundPrefix = basketBuyKeys.sharesPrefix();
        const pendingPrefix = failure === 'funds' ? rootPrefix : fundPrefix;
        reader.getStorageKeysPaged.mockImplementation((prefix, _count, cursor) => {
            if (cursor !== prefix) return Promise.resolve([]);
            if (
                (failure === 'root' && prefix === rootPrefix) ||
                (failure === 'funds' && prefix === fundPrefix)
            )
                return failed;
            return prefix === pendingPrefix ? pendingPage : Promise.resolve([]);
        });
        if (failure === 'seed') reader.getStorageRaw.mockReturnValue(failed);
        if (failure === 'preview') reader.callRuntime.mockReturnValue(failed);
        const scope: NetworkCacheScope = {
            generation: 1,
            genesisHash: BLOCK,
            backendIdentity: 'none',
            customSessionId: null,
            persistence: 'persistent',
        };
        const feed = createCachedFeed<BasketList>({
            name: 'basket-drain-test',
            schema: 1,
            persistence: 'memory',
            isData: isBasketList,
            isScopeActive: current => current === scope,
        });
        const fetch = jest.fn(() => fetchBasketList(reader, ADDRESS, BLOCK));
        const request = { key: feed.keyFor(scope, ADDRESS), scope, fetch, force: true };
        let settled = false;
        const run = feed.sync(request).then(() => {
            settled = true;
        });
        let retry: Promise<void> | undefined;
        try {
            await flush();
            rejectRead(new Error(`${failure} failed`));
            await flush();
            retry = feed.sync(request);
            await flush();
            expect(settled).toBe(false);
            expect(feed.read(request.key)).toMatchObject({ loading: true, data: null });
            expect(fetch).toHaveBeenCalledTimes(1);
            expect(reader.getStorageKeysPaged).toHaveBeenCalledTimes(2);
            // A complete page would normally schedule another RPC. Failure must stop it.
            releasePage(
                Array.from(
                    { length: 1000 },
                    (_, i) => pendingPrefix + (i + 1).toString(16).padStart(96, '0')
                )
            );
            await Promise.all([run, retry]);
            expect(reader.getStorageKeysPaged).toHaveBeenCalledTimes(2);
            expect(
                reader.callRuntime.mock.calls.some(
                    ([method]) => method === BASKET_NAV_RUNTIME_METHOD
                )
            ).toBe(false);
            expect(feed.read(request.key)).toMatchObject({
                loading: false,
                failed: true,
                data: null,
            });
            // Once all old reads drain, a fresh retry is allowed and can recover.
            reader.getStorageKeysPaged.mockResolvedValue([]);
            reader.getStorageRaw.mockResolvedValue(null);
            reader.callRuntime.mockResolvedValue('0x00');
            await feed.sync(request);
            expect(fetch).toHaveBeenCalledTimes(2);
            expect(feed.read(request.key)).toMatchObject({
                loading: false,
                failed: false,
                data: { kind: 'ready', baskets: [] },
            });
        } finally {
            releasePage([]);
            await Promise.all([run, retry]);
        }
    }
);
