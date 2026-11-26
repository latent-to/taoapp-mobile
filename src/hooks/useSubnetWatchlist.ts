/**
 * The subnet watchlist as a screen sees it: loaded whenever the screen comes
 * into focus, toggled through the one serialized store write, reloadable on
 * demand (pull to refresh).
 */
import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { loadSubnetWatchlist, sameWatchlist, toggleSubnetWatchlist } from '@/src/lib/watchlist';

export function useSubnetWatchlist({
    reloadKey,
    alertOnLoadError,
}: {
    /** A change here reloads even without a focus change — e.g. the network generation. */
    reloadKey?: unknown;
    /** Whether a failed load tells the person. */
    alertOnLoadError: boolean;
}) {
    const [watchlist, setWatchlist] = useState<number[]>([]);

    // A reload that brings the same list keeps the old array, so nothing
    // derived from it recomputes on every visit.
    const apply = useCallback((items: number[]) => {
        setWatchlist(previous => (sameWatchlist(previous, items) ? previous : items));
    }, []);

    const reportLoadError = useCallback(() => {
        if (alertOnLoadError) Alert.alert('Watchlist unavailable', 'Please try again.');
    }, [alertOnLoadError]);

    // Every load and every toggle takes a number when it starts. A load's answer
    // counts only if nothing started after it — a slow read must not put back the
    // list a star tap just changed.
    const latestRequest = useRef(0);
    // A toggle answers for the network it started on; after a switch it is stale.
    const reloadKeyRef = useRef(reloadKey);
    reloadKeyRef.current = reloadKey;

    const loadLatest = useCallback(
        async (stillWanted: () => boolean = () => true) => {
            const request = ++latestRequest.current;
            try {
                const items = await loadSubnetWatchlist();
                if (stillWanted() && request === latestRequest.current) apply(items);
            } catch {
                if (stillWanted() && request === latestRequest.current) reportLoadError();
            }
        },
        [apply, reportLoadError]
    );

    const reload = useCallback(() => loadLatest(), [loadLatest]);

    useFocusEffect(
        useCallback(() => {
            let active = true;
            void loadLatest(() => active);
            return () => {
                active = false;
            };
            // reloadKey is a trigger, not a value the effect reads.
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [loadLatest, reloadKey])
    );

    // The same serialized toggle for every list — one store, no racing taps.
    const toggleWatch = useCallback(async (netuid: number) => {
        ++latestRequest.current;
        const startedOn = reloadKeyRef.current;
        const result = await toggleSubnetWatchlist(netuid);
        if (reloadKeyRef.current !== startedOn) return;
        if (result.ok) setWatchlist(result.netuids);
        else Alert.alert('Watchlist not saved', 'Please try again.');
    }, []);

    return { watchlist, toggleWatch, reload };
}
