/**
 * One figure a form waits on — a network fee — priced for the shape of what is on it.
 *
 * `key` names that shape; the estimate runs when it changes, and each answer is kept per
 * key, so going back to a shape already priced shows its figure at once. Only a figure is
 * kept, never a failure: `retry` asks again for the same key. `isCurrent` says whether the
 * figure shown was priced for the key on the form now — the estimate lands a render after
 * the form changes, and anything that freezes figures must wait for it.
 *
 * An estimate that throws is a missing figure, not a crash: the form refuses to go on
 * without one. A connection that comes back asks again for what could not be read: a
 * figure already priced is shown from the cache, a missing one is priced anew.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { logChainFailure } from '@/src/lib/subtensor-ws-client';

export interface KeyedEstimate<T> {
    /** Null means the figure could not be established — never treat it as zero. */
    value: T | null;
    loading: boolean;
    /** The key `value` was priced for. */
    key: string;
    isCurrent: boolean;
    /** Prices the same key again after an estimate that could not be established. */
    retry: () => void;
}

interface Reading<T> {
    value: T | null;
    loading: boolean;
    key: string;
    /**
     * Whether the reading was taken switched on. An off reading keeps the key it was off
     * for, and switched back on under that same key it is not an answer — only the start
     * of the question, which the effect asks a render later.
     */
    enabled: boolean;
}

export function useKeyedEstimate<T>(args: {
    key: string;
    /** Off: nothing is priced, and the figure reads as missing. */
    enabled: boolean;
    /** Read when the key changes; resolves null when the figure cannot be established. */
    estimate: () => Promise<T | null>;
    /** Names the estimate in the log when it throws. */
    label: string;
    /** The node's connection; a change of it re-asks a figure that was not established. */
    connected: boolean;
}): KeyedEstimate<T> {
    const { key, enabled, label, connected } = args;
    const [reading, setReading] = useState<Reading<T>>({
        value: null,
        loading: false,
        key: '',
        enabled: false,
    });
    const cache = useRef(new Map<string, T>());
    const [attempt, setAttempt] = useState(0);
    const retry = useCallback(() => setAttempt(count => count + 1), []);
    // The estimate of the render that asked, not of a later one.
    const estimateRef = useRef(args.estimate);
    estimateRef.current = args.estimate;

    useEffect(() => {
        if (!enabled) {
            setReading({ value: null, loading: false, key, enabled });
            return;
        }
        const cached = cache.current.get(key);
        if (cached !== undefined) {
            setReading({ value: cached, loading: false, key, enabled });
            return;
        }

        let cancelled = false;
        setReading({ value: null, loading: true, key, enabled });
        void (async () => {
            try {
                const value = await estimateRef.current();
                if (cancelled) return;
                if (value !== null) cache.current.set(key, value);
                setReading({ value, loading: false, key, enabled });
            } catch (error) {
                logChainFailure(`[${label}] could not price it:`, error);
                if (!cancelled) setReading({ value: null, loading: false, key, enabled });
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [key, enabled, attempt, label, connected]);

    // A key already priced is answered in this render, not after the effect: the effect runs
    // after the frame is drawn, and a form waiting on the figure would dim for that frame.
    const priced = enabled ? cache.current.get(key) : undefined;
    if (priced !== undefined) {
        return { value: priced, loading: false, key, isCurrent: true, retry };
    }
    const { value, loading } = reading;
    return {
        value,
        loading,
        key: reading.key,
        isCurrent: reading.key === key && reading.enabled === enabled,
        retry,
    };
}
