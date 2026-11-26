/**
 * The estimated Root APY for the validators page: the backend's figure where there is one;
 * a network without a backend has none (`src/backendless`), and the card says why.
 */
import { useEffect, useState } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { servesBackend } from '@/src/backendless/availability';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { fetchEstimatedRootApy } from '@/src/lib/tao-api-service';

export interface EstimatedRootApy {
    /** Percent a year; null while on its way, or when there is none. */
    readonly value: number | null;
    /** The read is over — with a figure or without one — so the card stops shimmering. */
    readonly settled: boolean;
    /** The (?) beside it: what it is, or why this network has none. */
    readonly help: HelpTopicId;
}

export function useEstimatedRootApy(): EstimatedRootApy {
    const backend = servesBackend(useNetwork().capabilities);
    const [read, setRead] = useState<{ value: number | null; settled: boolean }>({
        value: null,
        settled: false,
    });

    useEffect(() => {
        // Without a backend there is nothing to read: settled from the first frame, below.
        // What was read before is let go, so coming back opens on a fresh read, not on it.
        if (!backend) {
            setRead({ value: null, settled: false });
            return;
        }
        let active = true;
        setRead({ value: null, settled: false });
        void (async () => {
            const points = await fetchEstimatedRootApy().catch(err => {
                console.error('Error loading estimated root APY:', err);
                return [];
            });
            if (!active) return;
            // Guard against rows without a numeric est_apy so a shape drift can never feed
            // undefined into toFixed on the header.
            const valid = points.filter(point => typeof point.est_apy === 'number');
            const latest =
                valid.length === 0
                    ? null
                    : valid.reduce((a, b) =>
                          new Date(a.timestamp).getTime() >= new Date(b.timestamp).getTime() ? a : b
                      );
            setRead({ value: latest?.est_apy ?? null, settled: true });
        })();
        return () => {
            active = false;
        };
    }, [backend]);

    return {
        value: backend ? read.value : null,
        settled: backend ? read.settled : true,
        help: backend ? 'validator-apy' : 'validator-backend-figures',
    };
}
