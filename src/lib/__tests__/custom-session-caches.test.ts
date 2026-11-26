/**
 * Custom-session cache entries are ephemeral by the network cache invariant: retiring the
 * endpoint must drop them, not leave them unreachable in memory for the process lifetime.
 */

import {
    deleteCustomSessionEntries,
    disposeCustomSessionCaches,
    registerCustomSessionCache,
    registerNetworkKeyedCaches,
} from '@/src/lib/network-cache-scope';

describe('custom session caches', () => {
    it('drops only the retired session entries and keeps every other owner', () => {
        const cache = new Map<string, number>([
            ['custom:session-a:0xaa:3:https://api:ohlc:1', 1],
            ['custom:session-a:0xaa:4:https://api:ohlc:1', 2],
            ['custom:session-b:0xbb:3:https://api:ohlc:1', 3],
            ['0xfinney:https://api:ohlc:1', 4],
        ]);
        const pending = new Map<string, string>([
            ['custom:session-a:0xaa:3:https://api:about:1', 'a'],
            ['0xfinney:https://api:about:1', 'finney'],
        ]);

        deleteCustomSessionEntries('session-a', cache, pending);

        expect([...cache.keys()]).toEqual([
            'custom:session-b:0xbb:3:https://api:ohlc:1',
            '0xfinney:https://api:ohlc:1',
        ]);
        expect([...pending.keys()]).toEqual(['0xfinney:https://api:about:1']);
    });

    it('disposes every registered cache when a session is retired', () => {
        const disposed: string[] = [];
        registerCustomSessionCache(sessionId => disposed.push(`first:${sessionId}`));
        registerCustomSessionCache(sessionId => disposed.push(`second:${sessionId}`));

        disposeCustomSessionCaches('session-a');

        expect(disposed).toEqual(['first:session-a', 'second:session-a']);
    });

    it('drops the retired session from caches keyed by networkCacheKey', () => {
        const centers = new Map<string, number>([
            ['custom:session-a:0xaa:1:https://api:0x01:account:1', 1],
            ['custom:session-b:0xaa:1:https://api:0x01:account:1', 2],
            ['0xfinney:https://api:0x01:account:1', 3],
        ]);
        const failed = new Set<string>([
            'custom:session-a:0xaa:1:https://api:0x02',
            '0xfinney:https://api:0x02',
        ]);
        registerNetworkKeyedCaches(centers, failed);

        disposeCustomSessionCaches('session-a');

        expect([...centers.keys()]).toEqual([
            'custom:session-b:0xaa:1:https://api:0x01:account:1',
            '0xfinney:https://api:0x01:account:1',
        ]);
        expect([...failed]).toEqual(['0xfinney:https://api:0x02']);
    });
});
