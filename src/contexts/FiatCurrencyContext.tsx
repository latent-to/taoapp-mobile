/**
 * The fiat currency the app speaks, with the one USD→X rate that turns the TAO/USD feed
 * into it. USD is the identity: rate exactly 1/1, always fresh, no network touched — the
 * default path is byte-for-byte the app as it was.
 *
 * For any other currency the rate arrives from the daily fx source (fx-rates.ts), opens
 * from its last-good cache immediately, and refreshes silently. Display may hold a stale
 * rate (the cache rule every page follows); the authority to size a typed amount expires
 * with `isFxObservationFresh`, judged where amounts are entered (useTaoUsdEntry).
 *
 * Until the chosen code is read from disk there is no rate at all — not the USD fallback's
 * 1/1: a saved EUR must never be spoken, typed or sent to the watch as dollars first.
 */
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useAppForeground } from '@/src/hooks/useAppForeground';
import { fiatMeta, type FiatMeta } from '@/src/lib/fiat-currencies';
import { fiatCurrencyStore } from '@/src/lib/fiat-preference';
import {
    fetchFxRates,
    loadCachedFxRates,
    storeCachedFxRates,
    type FxRatesPayload,
} from '@/src/lib/fx-rates';
import { usePreference, usePreferenceLoaded } from '@/src/lib/preference-store';
import { ONE, ratioOfNumber, type Ratio } from '@/src/lib/swap/rational';
import { offers } from '@/src/backendless/features';

/**
 * Rates published this long ago still show, but the next trigger asks the source again.
 * Counted from the source's publish time on a daily schedule: a day and an hour, so a
 * read just after a publish is not followed by a fetch on every foreground.
 */
const FX_REFRESH_AFTER_MS = 25 * 60 * 60 * 1000;
/** One more try after a failed fetch, so a flaky moment does not cost a whole foreground. */
const FX_RETRY_AFTER_MS = 60 * 1000;

interface FiatCurrencyContextType {
    /** Lower-case code of the chosen currency; `'usd'` until the disk says otherwise. */
    code: string;
    /**
     * Whether the choice has been read from disk. Until it has, `code` is only the fallback:
     * anything that names the currency outside the gated screens (the watch) waits for it.
     */
    isHydrated: boolean;
    meta: FiatMeta;
    /** USD→currency as an exact fraction; exactly 1/1 for USD; null with no usable rate. */
    fxRatio: Ratio | null;
    /** The same rate for the float display paths; null with no usable rate. */
    fxNumber: number | null;
    /**
     * When the rate was published; null for USD, which has no source to age. Freshness is
     * judged from this at the moment of use (useTaoUsdEntry), never cached as a flag.
     */
    fxObservedAt: number | null;
    /** Saves the choice; false when the disk refused (the caller says so, once). */
    setCode: (code: string) => Promise<boolean>;
}

const FiatCurrencyContext = createContext<FiatCurrencyContextType | undefined>(undefined);

/**
 * Whether the rates on hand serve `code` well enough to skip asking: present, carrying the
 * code, and neither old nor from a clock that has since moved back.
 */
function needsRates(payload: FxRatesPayload | null, code: string, now: number): boolean {
    if (payload === null || payload.rates[code] === undefined) return true;
    const age = now - payload.observedAt;
    return age < 0 || age > FX_REFRESH_AFTER_MS;
}

export function FiatCurrencyProvider({ children }: { children: React.ReactNode }) {
    const storedCode = usePreference(fiatCurrencyStore);
    const hydrated = usePreferenceLoaded(fiatCurrencyStore);
    const { capabilities } = useNetwork();
    // Where the network has no TAO/USD price there is nothing for a rate to multiply.
    const ratesWanted = hydrated && storedCode !== 'usd' && offers(capabilities, 'usd');
    const [payload, setPayload] = useState<FxRatesPayload | null>(null);
    const [cacheSettled, setCacheSettled] = useState(false);
    const payloadRef = useRef<FxRatesPayload | null>(null);
    payloadRef.current = payload;
    const codeRef = useRef(storedCode);
    codeRef.current = storedCode;

    const mounted = useRef(true);
    const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const clearRetry = () => {
        if (retryTimer.current !== null) clearTimeout(retryTimer.current);
        retryTimer.current = null;
    };
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            clearRetry();
        };
    }, []);

    /**
     * One fetch, and on failure exactly one retry: `retrying` marks the second attempt, so
     * its own failure arms nothing — the next natural trigger (a currency change, a
     * foreground) asks again. A response without the chosen code is a failure too: it
     * must not replace the last good rate that code still has.
     */
    const refreshRates = useCallback(async (retrying = false) => {
        if (!retrying) clearRetry();
        try {
            const fetched = await fetchFxRates();
            if (!mounted.current) return;
            // Judged against the choice as it stands when the answer lands, not when it was
            // asked: a switch made mid-flight must not let a response without the new code
            // replace the rate that code still has on hand.
            const chosen = codeRef.current;
            if (chosen !== 'usd' && fetched.rates[chosen] === undefined) {
                throw new Error(`Exchange rates carry no ${chosen.toUpperCase()}`);
            }
            setPayload(fetched);
            void storeCachedFxRates(fetched).catch(cacheError => {
                console.warn('[FiatCurrency] Cache store failed:', cacheError);
            });
        } catch (error) {
            if (!mounted.current) return;
            console.warn('[FiatCurrency] Rates refresh failed:', error);
            if (retrying || retryTimer.current !== null) return;
            retryTimer.current = setTimeout(() => {
                retryTimer.current = null;
                // The choice may have gone back to USD meanwhile: no rate to want then.
                if (codeRef.current !== 'usd') void refreshRates(true);
            }, FX_RETRY_AFTER_MS);
        }
    }, []);

    // The cache is read once per launch so a switch away from USD opens on last figures;
    // whether to ask the source is decided only once it has answered.
    useEffect(() => {
        let cancelled = false;
        void loadCachedFxRates()
            .then(cached => {
                if (cancelled || cached === null) return;
                // A fetch that already landed is newer than this read.
                setPayload(current => current ?? cached);
            })
            .catch(cacheError => {
                console.warn('[FiatCurrency] Cache restore failed:', cacheError);
            })
            .finally(() => {
                if (!cancelled) setCacheSettled(true);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        if (!ratesWanted || !cacheSettled) return;
        if (needsRates(payloadRef.current, storedCode, Date.now())) void refreshRates();
    }, [ratesWanted, cacheSettled, storedCode, refreshRates]);

    useAppForeground(() => {
        if (!ratesWanted || !cacheSettled) return;
        if (needsRates(payloadRef.current, codeRef.current, Date.now())) void refreshRates();
    });

    const setCode = useCallback((next: string) => fiatCurrencyStore.set(next), []);

    // The value hangs on primitives, so a payload that leaves the chosen rate as it was —
    // a USD user's cache landing, a refresh to the same figure — reaches no consumer.
    const meta = fiatMeta(storedCode);
    const isUsd = meta.code === 'usd';
    const rate = !hydrated ? undefined : isUsd ? 1 : payload?.rates[meta.code];
    const observedAt = !hydrated || isUsd || rate === undefined ? null : payload!.observedAt;
    const fxRatio = useMemo<Ratio | null>(
        () => (rate === undefined ? null : rate === 1 && isUsd ? ONE : ratioOfNumber(rate)),
        [rate, isUsd]
    );
    const value = useMemo<FiatCurrencyContextType>(
        () => ({
            code: meta.code,
            isHydrated: hydrated,
            meta,
            fxRatio,
            fxNumber: rate ?? null,
            fxObservedAt: observedAt,
            setCode,
        }),
        [meta, hydrated, fxRatio, rate, observedAt, setCode]
    );

    return <FiatCurrencyContext.Provider value={value}>{children}</FiatCurrencyContext.Provider>;
}

export function useFiatCurrency(): FiatCurrencyContextType {
    const context = useContext(FiatCurrencyContext);
    if (context === undefined) {
        throw new Error('useFiatCurrency must be used within a FiatCurrencyProvider');
    }
    return context;
}
