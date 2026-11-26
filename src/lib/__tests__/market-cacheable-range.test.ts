import { bucketedRangeStart } from '../market/cacheable-range';

describe('bucketedRangeStart', () => {
    it('floors a start to its bucket, so every read within the bucket asks the same', () => {
        expect(bucketedRangeStart('2026-10-15T04:36:46.789Z', 60)).toBe('2026-10-15T04:00:00.000Z');
        expect(bucketedRangeStart('2026-10-15T04:59:59.999Z', 60)).toBe('2026-10-15T04:00:00.000Z');
        expect(bucketedRangeStart('2026-10-28T12:34:56.000Z', 10)).toBe('2026-10-28T12:30:00.000Z');
    });

    it('keeps a start already on its bucket', () => {
        expect(bucketedRangeStart('2026-10-15T04:00:00.000Z', 60)).toBe('2026-10-15T04:00:00.000Z');
    });

    it('floors a multi-day bucket on the epoch grid the API buckets on', () => {
        // 2880 min = 2 days; 2026-10-16 is day 20742 since the epoch, an even day.
        expect(bucketedRangeStart('2026-10-17T13:00:00.000Z', 2880)).toBe(
            '2026-10-16T00:00:00.000Z'
        );
    });
});
