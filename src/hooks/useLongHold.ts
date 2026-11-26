/**
 * Whether a hold has lasted long enough to say so. A held figure or line waiting for the
 * next range shows as it is; only when the wait passes `afterMs` does it quieten or take a
 * skeleton — a range that lands sooner (a kept copy, a quick answer) never flickers.
 */
import { useEffect, useState } from 'react';

/** How long a hold stays unannounced: shorter than a reader notices a figure is stale. */
export const HOLD_ANNOUNCE_MS = 250;

export function useLongHold(holding: boolean, afterMs = HOLD_ANNOUNCE_MS): boolean {
    const [long, setLong] = useState(false);
    useEffect(() => {
        if (!holding) {
            setLong(false);
            return;
        }
        const timer = setTimeout(() => setLong(true), afterMs);
        return () => clearTimeout(timer);
    }, [holding, afterMs]);
    return holding && long;
}
