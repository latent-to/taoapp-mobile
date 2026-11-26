/**
 * TAO USD Price Context
 *
 * Provides global access to TAO price in USD throughout the app.
 * Fetches price data and updates periodically.
 */

import React, {
    useMemo,
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
} from 'react';
import {
    fetchCurrentTaoMetricsStrict,
    resolveTaoApiEndpointIdentity,
} from '@/src/lib/tao-api-service';
import {
    TAO_USD_POLL_MS,
    validateCurrentTaoMetrics,
    type StrictTaoUsdObservation,
} from '@/src/lib/watch-price-source';
import { useAppForeground } from '@/src/hooks/useAppForeground';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { executeActiveNetworkCapability } from '@/src/lib/network-boundaries';
import { createLastGoodCache } from '@/src/lib/last-good-cache';
import { captureNetworkCacheScope, isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';
import {
    isTaoUsdPriceCachePayload,
    resolveOwnedSourceValue,
    taoUsdCacheScope,
    taoUsdOwnerKey,
    taoUsdPriceCacheKey,
    type OwnedSourceRecord,
    type TaoUsdPriceCachePayload,
} from '@/src/lib/last-good-source-cache';
import { offers } from '@/src/backendless/features';

interface TaoUsdPriceContextType {
    taoUsdPrice: number;
    taoUsdPriceObservation: StrictTaoUsdObservation | null;
    readyGeneration: number | null;
    error: string | null;
    errorGeneration: number | null;
    refreshPrice: () => Promise<void>;
}

const TaoUsdPriceContext = createContext<TaoUsdPriceContextType | undefined>(undefined);

interface TaoUsdPriceProviderProps {
    children: React.ReactNode;
}

export function TaoUsdPriceProvider({ children }: TaoUsdPriceProviderProps) {
    const { capabilities, generation } = useNetwork();
    const [liveTaoUsdRecord, setLiveTaoUsdRecord] =
        useState<OwnedSourceRecord<TaoUsdPriceCachePayload> | null>(null);
    const [restoredTaoUsdRecord, setRestoredTaoUsdRecord] =
        useState<OwnedSourceRecord<TaoUsdPriceCachePayload> | null>(null);
    const [readyGeneration, setReadyGeneration] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [errorGeneration, setErrorGeneration] = useState<number | null>(null);
    const generationRef = useRef(generation);
    const refreshOwnerRef = useRef(0);
    const restoreOwnerRef = useRef(0);
    generationRef.current = generation;

    const captureTaoUsdCacheScope = useCallback(() => {
        const scope = captureNetworkCacheScope();
        return taoUsdCacheScope(scope, resolveTaoApiEndpointIdentity());
    }, []);

    const refreshPrice = useCallback(async () => {
        const requestGeneration = generation;
        const requestOwner = ++refreshOwnerRef.current;
        const requestScope = captureNetworkCacheScope();
        const requestKeyScope = taoUsdCacheScope(requestScope, resolveTaoApiEndpointIdentity());
        const requestOwnerKey = taoUsdOwnerKey(requestKeyScope);
        const isCurrentRequest = () =>
            generationRef.current === requestGeneration && refreshOwnerRef.current === requestOwner;
        if (!offers(capabilities, 'usd')) {
            setLiveTaoUsdRecord(null);
            setError(null);
            setErrorGeneration(null);
            setReadyGeneration(requestGeneration);
            return;
        }
        try {
            const metrics = await executeActiveNetworkCapability(
                'taoUsd',
                fetchCurrentTaoMetricsStrict
            );
            if (!isCurrentRequest()) return;
            const observation = validateCurrentTaoMetrics(metrics);
            setLiveTaoUsdRecord({
                ownerKey: requestOwnerKey,
                data: { priceUsd: metrics.price, observation },
                observedAt: observation.observedAt,
            });
            setError(null);
            setErrorGeneration(null);
            setReadyGeneration(requestGeneration);
            const cache = createLastGoodCache({
                key: taoUsdPriceCacheKey(requestKeyScope),
                scope: requestScope,
                isData: isTaoUsdPriceCachePayload,
            });
            void cache
                .store({
                    priceUsd: metrics.price,
                    observation,
                })
                .catch(cacheError => {
                    console.warn('[TaoUsdPrice] Cache store failed:', cacheError);
                });
        } catch (error) {
            if (!isCurrentRequest()) return;
            console.error('[TaoUsdPrice] Error fetching TAO price:', error);
            setError(error instanceof Error ? error.message : 'TAO price is unavailable.');
            setErrorGeneration(requestGeneration);
            // Keep current price on error, don't reset to 0
        }
    }, [capabilities, generation]);

    useEffect(() => {
        setReadyGeneration(null);
        setError(null);
        setErrorGeneration(null);
        setLiveTaoUsdRecord(null);
        setRestoredTaoUsdRecord(null);
        const restoreOwner = ++restoreOwnerRef.current;
        if (!offers(capabilities, 'usd')) {
            setReadyGeneration(generation);
            return;
        }
        const restoreScope = captureNetworkCacheScope();
        const restoreKeyScope = taoUsdCacheScope(restoreScope, resolveTaoApiEndpointIdentity());
        const restoreOwnerKey = taoUsdOwnerKey(restoreKeyScope);
        const cache = createLastGoodCache({
            key: taoUsdPriceCacheKey(restoreKeyScope),
            scope: restoreScope,
            isData: isTaoUsdPriceCachePayload,
        });
        void cache
            .load()
            .then(restored => {
                if (
                    restoreOwnerRef.current !== restoreOwner ||
                    generationRef.current !== generation ||
                    !isNetworkCacheScopeActive(restoreScope)
                ) {
                    return;
                }
                setRestoredTaoUsdRecord(
                    restored
                        ? {
                              ownerKey: restoreOwnerKey,
                              data: restored.data,
                              observedAt: restored.observedAt,
                          }
                        : null
                );
            })
            .catch(cacheError => {
                console.warn('[TaoUsdPrice] Cache restore failed:', cacheError);
            });
        refreshPrice();

        const interval = setInterval(refreshPrice, TAO_USD_POLL_MS);
        return () => clearInterval(interval);
    }, [capabilities, generation, refreshPrice]);

    useAppForeground(refreshPrice);

    const currentOwnerKey = taoUsdOwnerKey(captureTaoUsdCacheScope());
    const taoUsdPayload = resolveOwnedSourceValue({
        liveRecord: readyGeneration === generation ? liveTaoUsdRecord : null,
        restoredRecord: restoredTaoUsdRecord,
        currentOwnerKey,
    });
    const taoUsdPrice = taoUsdPayload?.priceUsd ?? 0;
    const taoUsdPriceObservation = taoUsdPayload?.observation ?? null;

    // Nine files read this, and it changes on a two-minute timer. Held steady, the tick
    // only reaches the consumers whose numbers actually moved.
    const value: TaoUsdPriceContextType = useMemo(
        () => ({
            taoUsdPrice,
            taoUsdPriceObservation,
            readyGeneration,
            error,
            errorGeneration,
            refreshPrice,
        }),
        [taoUsdPrice, taoUsdPriceObservation, readyGeneration, error, errorGeneration, refreshPrice]
    );

    return <TaoUsdPriceContext.Provider value={value}>{children}</TaoUsdPriceContext.Provider>;
}

export function useTaoUsdPrice(): TaoUsdPriceContextType {
    const context = useContext(TaoUsdPriceContext);
    if (context === undefined) {
        throw new Error('useTaoUsdPrice must be used within a TaoUsdPriceProvider');
    }
    return context;
}
