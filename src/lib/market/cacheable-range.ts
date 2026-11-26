/**
 * A range's start, floored to the bucket its series is read in. The API caches an answer by
 * its exact parameters, so a start to the millisecond is a new question on every read; floored,
 * every phone asking within one bucket asks the same question and is answered from the cache.
 * The floor reaches back at most one bucket, which the chart draws as its first point. The
 * range's end is left to the API, which reads to now.
 */
export function bucketedRangeStart(startIso: string, bucketMinutes: number): string {
    const bucketMs = bucketMinutes * 60_000;
    return new Date(Math.floor(Date.parse(startIso) / bucketMs) * bucketMs).toISOString();
}
