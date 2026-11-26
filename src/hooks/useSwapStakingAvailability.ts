/** Read only the selected subnets, once per selection/visit; never per amount or quote. */
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import type { SwapChainCall, SwapSide } from '@/src/lib/swap/types';

import type { SwapStakingStatus } from '@/src/lib/swap/cta';

function useSelectedSubnet(netuid: number | null, active: boolean, networkGeneration: number) {
    const getSubtokenEnabled = useContext(SubtensorContext)?.getSubtokenEnabled;
    const [attempt, setAttempt] = useState(0);
    const retry = useCallback(() => setAttempt(value => value + 1), []);
    const request = useMemo(
        () => ({ netuid, active, networkGeneration, getSubtokenEnabled, attempt }),
        [netuid, active, networkGeneration, getSubtokenEnabled, attempt]
    );
    const [reading, setReading] = useState<{
        request: typeof request;
        status: SwapStakingStatus;
    } | null>(null);

    useEffect(() => {
        if (!active || netuid === null || !getSubtokenEnabled) return;
        let cancelled = false;
        void getSubtokenEnabled(netuid).then(
            enabled => {
                if (!cancelled) setReading({ request, status: enabled ? 'ready' : 'disabled' });
            },
            () => {
                if (!cancelled) setReading({ request, status: 'unavailable' });
            }
        );
        return () => {
            cancelled = true;
        };
    }, [request, active, netuid, getSubtokenEnabled]);

    // Compare during render: the old answer cannot enable a new selection for one frame.
    const status: SwapStakingStatus =
        netuid === null
            ? 'ready'
            : !active || !getSubtokenEnabled
              ? 'checking'
              : reading?.request === request
                ? reading.status
                : 'checking';
    return { status, retry };
}

export function useSwapStakingAvailability(args: {
    source: SwapSide;
    dest: SwapSide | null;
    chainCall: SwapChainCall | null;
    active: boolean;
    networkGeneration: number;
}) {
    const sourceNetuid = args.source.kind === 'netuid' ? args.source.netuid : null;
    const destNetuid = args.dest?.kind === 'netuid' ? args.dest.netuid : null;
    const source = useSelectedSubnet(sourceNetuid, args.active, args.networkGeneration);
    // A validator move within one subnet needs only the source's read.
    const dest = useSelectedSubnet(
        destNetuid === sourceNetuid ? null : destNetuid,
        args.active,
        args.networkGeneration
    );
    // Limited exits can remove an existing position while SubtokenEnabled is false.
    // Keep the selection reads so switching back to a stake/move uses their result.
    const limitedExit =
        args.chainCall === 'removeStakeLimit' || args.chainCall === 'removeStakeFullLimit';
    const statuses = limitedExit ? [] : [source.status, dest.status];
    const status: SwapStakingStatus = statuses.includes('disabled')
        ? 'disabled'
        : statuses.includes('unavailable')
          ? 'unavailable'
          : statuses.includes('checking')
            ? 'checking'
            : 'ready';
    return {
        status,
        disabledNetuid:
            status !== 'disabled'
                ? null
                : source.status === 'disabled'
                  ? sourceNetuid
                  : dest.status === 'disabled'
                    ? destNetuid
                    : null,
        retry: () => {
            if (source.status === 'unavailable') source.retry();
            if (dest.status === 'unavailable') dest.retry();
        },
    };
}
