/**
 * The chain's minimum stake (`SubtensorModule.InitialMinStake`) in rao, for the display
 * dust rule (holdings-valuation). Null until read; the rule falls back to its own floor.
 */
import { useContext, useEffect, useState } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';

export function useMinStakeRao(): bigint | null {
    const { generation: networkGeneration } = useNetwork();
    const subtensor = useContext(SubtensorContext);
    // The context value is a fresh literal on every provider render; depending on the
    // stable callback instead keeps re-renders from resetting the value to null and
    // flashing the dust rule back to its floor.
    const getMinStakeRao = subtensor?.getMinStakeRao;
    // Keyed on the network generation like every chain reading: a switch drops the old
    // chain's minimum rather than judging this chain's dust by it (Network Cache Invariant).
    const [minStakeRao, setMinStakeRao] = useState<bigint | null>(null);
    useEffect(() => {
        let cancelled = false;
        setMinStakeRao(null);
        void getMinStakeRao?.().then(value => {
            if (!cancelled) setMinStakeRao(value);
        });
        return () => {
            cancelled = true;
        };
    }, [getMinStakeRao, networkGeneration]);
    return minStakeRao;
}
