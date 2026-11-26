/** Independent of SubtokenEnabled: limited exits still need every source lock guard. */
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import type { HoldingStake } from '@/src/lib/holdings-valuation';
import type { SourceLockData } from '@/src/lib/swap/source-locks';

type SourceLockState =
    | { status: 'idle' | 'checking' | 'failed' }
    | ({ status: 'ready' } & Pick<SourceLockData, 'availability' | 'collateral' | 'rootHold'>);

export function useSourceLockAvailability(args: {
    owner: string | null;
    netuid: number | null;
    networkGeneration: number;
    active?: boolean;
}) {
    const { getStakeLockSnapshot, getStakeInfoStrict } = useContext(SubtensorContext) ?? {};
    const [attempt, setAttempt] = useState(0);
    const bump = useCallback(() => setAttempt(value => value + 1), []);
    const active = args.active ?? true;
    // What is read, and nothing else: a form out of sight keeps what it read, and back in sight
    // reads again behind those figures.
    const request = useMemo(
        () => ({
            owner: args.owner,
            netuid: args.netuid,
            networkGeneration: args.networkGeneration,
            attempt,
            getStakeLockSnapshot,
            getStakeInfoStrict,
        }),
        [
            args.owner,
            args.netuid,
            args.networkGeneration,
            attempt,
            getStakeLockSnapshot,
            getStakeInfoStrict,
        ]
    );
    const [reading, setReading] = useState<{
        request: typeof request;
        data: SourceLockData | null;
        stakes: HoldingStake[];
        failed: boolean;
    } | null>(null);
    useEffect(() => {
        if (
            args.netuid === null ||
            !args.owner ||
            !active ||
            !getStakeLockSnapshot ||
            !getStakeInfoStrict
        )
            return;
        let cancelled = false;
        void (async () => {
            const stakes = await getStakeInfoStrict(request.owner!);
            const snapshot = await getStakeLockSnapshot(
                request.owner!,
                stakes.filter(p => p.netuid === request.netuid)
            );
            return { snapshot, stakes };
        })().then(
            ({ snapshot, stakes }) => {
                if (!cancelled)
                    setReading({
                        request,
                        stakes,
                        data: snapshot.kind === 'data' ? snapshot : null,
                        failed: false,
                    });
            },
            () => {
                if (!cancelled) setReading({ request, stakes: [], data: null, failed: true });
            }
        );
        return () => {
            cancelled = true;
        };
    }, [request, active]);
    // Request identity is compared during render, before effects: no old owner's frame.
    const current = reading?.request === request ? reading : null;
    const data = current?.data ?? null;
    const state: SourceLockState =
        args.netuid === null
            ? { status: 'idle' }
            : current?.failed
              ? { status: 'failed' }
              : current
                ? data
                    ? { status: 'ready', ...data }
                    : { status: 'idle' }
                : { status: 'checking' };
    return {
        ...state,
        data,
        stakes: current && !current.failed ? current.stakes : null,
        retry: bump,
        bump,
    };
}
