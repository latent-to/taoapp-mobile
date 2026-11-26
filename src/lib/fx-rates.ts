/**
 * Daily USD→X exchange rates, from one request that carries every currency the table
 * knows. The TAO price stays the app's single market feed (TAO/USD, backend); a fiat
 * figure is that price times one of these rates, so every screen prices TAO identically
 * whatever the currency.
 *
 * Source: the Exchange Rate API open endpoint (https://www.exchangerate-api.com — rates
 * by Exchange Rate API, credited in the fiat-currency help topic). Rates refresh daily;
 * no key, one request for all codes.
 *
 * Cache: its own versioned envelope over the shared storage, deliberately NOT keyed by
 * genesis (Network Cache Invariant): an exchange rate is not chain- or backend-derived
 * and is the same number on every network, so scoping it would only split one truth
 * into copies. Wallet secrets and preferences are likewise network-free.
 */
import { FIAT_CURRENCIES } from '@/src/lib/fiat-currencies';
import { getData, storeData } from '@/src/lib/storage';

const FX_RATES_URL = 'https://open.er-api.com/v6/latest/USD';
const FX_FETCH_TIMEOUT_MS = 8_000;

/** Daily rates: two missed daily updates before a cached rate loses entry authority. */
export const FX_ENTRY_FRESH_MS = 48 * 60 * 60 * 1000;

const FX_CACHE_SCHEMA_VERSION = 1;
const FX_CACHE_STORAGE_KEY = `fx_rates_cache_v${FX_CACHE_SCHEMA_VERSION}`;

export interface FxRatesPayload {
    /** USD→code multipliers for the table's codes only, each finite and positive. */
    rates: Record<string, number>;
    /** When the source published these rates (or, lacking that, when the phone read them). */
    observedAt: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isUsableRate = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0;

export function isFxRatesPayload(value: unknown): value is FxRatesPayload {
    if (!isRecord(value)) return false;
    if (
        typeof value.observedAt !== 'number' ||
        !Number.isSafeInteger(value.observedAt) ||
        value.observedAt < 0
    ) {
        return false;
    }
    if (!isRecord(value.rates)) return false;
    return Object.values(value.rates).every(isUsableRate);
}

/** Only a recent rate may size an amount; display may hold a stale one and say so. */
export function isFxObservationFresh(observedAt: number, now: number = Date.now()): boolean {
    if (!Number.isSafeInteger(observedAt) || !Number.isSafeInteger(now)) return false;
    const age = now - observedAt;
    return age >= 0 && age <= FX_ENTRY_FRESH_MS;
}

/**
 * The table's rates out of a source response: USD is exactly 1 by definition (never the
 * source's own echo), other codes are taken only when usable. A response without a usable
 * rates object is no payload at all.
 *
 * The rates are as old as the source says it published them (`time_last_update_unix`),
 * not as young as the read: a cache in front of the source can hand out yesterday's
 * figures for days, and each read must not make them fresh again. A publish time missing,
 * or ahead of the phone's clock, falls back to the read time.
 */
export function parseFxRatesResponse(raw: unknown, readAt: number): FxRatesPayload | null {
    if (!isRecord(raw) || !isRecord(raw.rates)) return null;
    const rates: Record<string, number> = { usd: 1 };
    for (const { code } of FIAT_CURRENCIES) {
        if (code === 'usd') continue;
        const rate = raw.rates[code.toUpperCase()];
        if (isUsableRate(rate)) rates[code] = rate;
    }
    const published = raw.time_last_update_unix;
    const publishedAt =
        typeof published === 'number' && Number.isSafeInteger(published) && published > 0
            ? published * 1000
            : null;
    const observedAt =
        publishedAt !== null && publishedAt <= readAt && Number.isSafeInteger(publishedAt)
            ? publishedAt
            : readAt;
    return { rates, observedAt };
}

async function requestFxRates(): Promise<FxRatesPayload> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FX_FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(FX_RATES_URL, { signal: controller.signal });
        if (!response.ok) throw new Error(`Exchange rates unavailable (${response.status})`);
        const payload = parseFxRatesResponse(await response.json(), Date.now());
        if (!payload) throw new Error('Exchange rates response is not usable');
        return payload;
    } finally {
        clearTimeout(timer);
    }
}

let inFlight: Promise<FxRatesPayload> | null = null;

/** One request however many screens ask at once; a failure frees the next attempt. */
export function fetchFxRates(): Promise<FxRatesPayload> {
    if (!inFlight) {
        inFlight = requestFxRates().finally(() => {
            inFlight = null;
        });
    }
    return inFlight;
}

interface FxCacheEnvelope {
    schemaVersion: typeof FX_CACHE_SCHEMA_VERSION;
    payload: FxRatesPayload;
}

export async function loadCachedFxRates(): Promise<FxRatesPayload | null> {
    const raw = await getData<unknown>(FX_CACHE_STORAGE_KEY);
    if (!isRecord(raw) || raw.schemaVersion !== FX_CACHE_SCHEMA_VERSION) return null;
    return isFxRatesPayload(raw.payload) ? raw.payload : null;
}

export async function storeCachedFxRates(payload: FxRatesPayload): Promise<void> {
    const envelope: FxCacheEnvelope = { schemaVersion: FX_CACHE_SCHEMA_VERSION, payload };
    await storeData(FX_CACHE_STORAGE_KEY, envelope);
}
