/**
 * An account's default route as the store holds it, following every write and every network
 * switch. Nothing is said before the store answers: "None" while reading would be a
 * guess, so `read` stays false until it has.
 */
import { useEffect, useState } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import {
    readRemovedDefault,
    readRoutePreference,
    subscribeRoutePreferences,
    type RemovedDefault,
    type RoutePreference,
} from '@/src/lib/route-preferences';

export function useDefaultRoute(address: string | null) {
    const { generation } = useNetwork();
    const [state, setState] = useState<{
        preference: RoutePreference | null;
        removed: RemovedDefault | null;
        read: boolean;
    }>({ preference: null, removed: null, read: false });
    useEffect(() => {
        setState({ preference: null, removed: null, read: false });
        if (!address) return undefined;
        let active = true;
        const read = () =>
            void Promise.all([readRoutePreference(address), readRemovedDefault(address)])
                .then(([preference, removed]) => {
                    if (active) setState({ preference, removed, read: true });
                })
                .catch(() => undefined);
        read();
        const stop = subscribeRoutePreferences(read);
        return () => {
            active = false;
            stop();
        };
    }, [address, generation]);
    return state;
}
