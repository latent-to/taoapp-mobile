/**
 * The historical stake series of a custom session go with the session: retiring its endpoint
 * drops them (the Network Cache Invariant), and leaves every other network's series alone.
 */
import { HistoricalStakeCache } from '@/src/lib/historical-stake-cache';
import { disposeCustomSessionCaches, type NetworkCacheScope } from '@/src/lib/network-cache-scope';

const scope = (customSessionId: string | null): NetworkCacheScope => ({
    generation: 3,
    genesisHash: customSessionId ? '0xcustom' : '0xfinney',
    backendIdentity: 'none',
    customSessionId,
    persistence: customSessionId ? 'memory-only' : 'persistent',
});
const series = [{ netuid: 1 }] as never[];

describe('historical stake series of a custom session', () => {
    it('are dropped when the session is retired, and only they', () => {
        HistoricalStakeCache.set('5Cold', series, scope('session-a'));
        HistoricalStakeCache.set('5Cold', series, scope('session-b'));
        HistoricalStakeCache.set('5Cold', series, scope(null));

        disposeCustomSessionCaches('session-a');

        expect(HistoricalStakeCache.get('5Cold', scope('session-a'))).toBeNull();
        expect(HistoricalStakeCache.get('5Cold', scope('session-b'))).toEqual(series);
        expect(HistoricalStakeCache.get('5Cold', scope(null))).toEqual(series);
    });
});
