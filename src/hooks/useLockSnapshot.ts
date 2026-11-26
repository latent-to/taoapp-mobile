/**
 * The account's lock snapshot from the session feed: conviction locks, collateral and the
 * chain's availability figures, for display. Operations never read this — they re-read the
 * chain in their own pre-sign checks.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useTransactionActivityFor } from '@/src/contexts/TransactionActivityContext';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import { lockSnapshotFeed } from '@/src/lib/chain-feeds';
import type { StakeLockSnapshot } from '@/src/lib/stake-locks';

export function useLockSnapshot(address: string | null) {
    const { getStakeLockSnapshot } = useSubtensor();
    const { stakeInfo, snapshotAddress, hasVisibleWalletSnapshot, liveBalanceStatus } =
        usePortfolio();
    const pairsKey = useMemo(
        () =>
            (stakeInfo ?? [])
                .map(info => `${info.netuid}:${info.hotkey}`)
                .sort()
                .join(','),
        [stakeInfo]
    );
    const fetch = useCallback(
        (owner: string): Promise<StakeLockSnapshot> =>
            getStakeLockSnapshot(
                owner,
                (stakeInfo ?? []).map(info => ({ netuid: info.netuid, hotkey: info.hotkey }))
            ),
        // The pairs key stands in for the list: a mere refresh of the same positions
        // must not refetch the locks.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [getStakeLockSnapshot, pairsKey]
    );
    // Collateral and mode flags are read per position, so the read waits for this account's
    // positions — shown (kept or live) or known to have failed — and never goes out with the
    // empty list an account switch passes through first.
    const positionsKnown =
        snapshotAddress === address &&
        (hasVisibleWalletSnapshot || liveBalanceStatus === 'unavailable');
    const feed = useCachedFeed(lockSnapshotFeed, positionsKnown ? address : null, fetch);
    // A lock of this account the chain has answered is read again where the list is shown —
    // on the answer, not on the send, so the new figures are the chain's. Only the account it
    // was in the air for: a switch in between is not an answer (the activity expires that
    // account's copy for its next look).
    const inFlight = useTransactionActivityFor('lock', address) !== null;
    const inFlightFor = useRef(inFlight ? address : null);
    const { refresh } = feed;
    useEffect(() => {
        if (inFlightFor.current !== null && inFlightFor.current === address && !inFlight)
            void refresh();
        inFlightFor.current = inFlight ? address : null;
    }, [address, inFlight, refresh]);
    return feed;
}
