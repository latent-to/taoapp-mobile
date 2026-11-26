/** The global TAO/USD source's refresh cadence. */
export const TAO_USD_POLL_MS = 120_000;

export interface StrictTaoUsdObservation {
    priceUsd: number;
    change24hPercent: number;
    /** When the value was observed by the iPhone, not a chain timestamp. */
    observedAt: number;
}

export function validateCurrentTaoMetrics(
    value: unknown,
    observedAt: number = Date.now()
): StrictTaoUsdObservation {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('Malformed current TAO metrics response');
    }
    const metrics = value as Record<string, unknown>;
    if (typeof metrics.price !== 'number' || !Number.isFinite(metrics.price) || metrics.price < 0) {
        throw new Error('Malformed current TAO price');
    }
    if (
        typeof metrics.percent_change_24h !== 'number' ||
        !Number.isFinite(metrics.percent_change_24h)
    ) {
        throw new Error('Malformed current TAO 24h change');
    }
    if (typeof metrics.timestamp !== 'string' || !Number.isFinite(Date.parse(metrics.timestamp))) {
        throw new Error('Malformed current TAO timestamp');
    }
    if (!Number.isSafeInteger(observedAt) || observedAt < 0) {
        throw new Error('Invalid TAO observation timestamp');
    }
    return {
        priceUsd: metrics.price,
        change24hPercent: metrics.percent_change_24h,
        observedAt,
    };
}
