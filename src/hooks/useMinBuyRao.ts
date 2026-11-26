/**
 * The least a TAO buy into a subnet can be: the chain's minimum stake plus the pool's fee on that
 * minimum (`validate_add_stake`). A buy under it is refused after its signing fee is charged.
 * Root has no pool and charges no such fee: its minimum is the chain's own.
 */
import { useKeyedEstimate } from '@/src/hooks/useKeyedEstimate';
import type { SubtensorContextValue } from '@/src/contexts/SubtensorContext';

export interface MinBuy {
    /** Null until the pool's fee is read: never treated as the bare minimum. */
    minimumRao: bigint | null;
    failed: boolean;
    retry: () => void;
}

export function useMinBuyRao(input: {
    /** The subnet bought into; null for what no pool stands behind (Root, or no buy at all). */
    poolNetuid: number | null;
    minStakeRao: bigint | null;
    networkGeneration: number;
    subtensor: Pick<SubtensorContextValue, 'isConnected' | 'simSwapTaoFeeRao'> | undefined;
}): MinBuy {
    const { poolNetuid, minStakeRao, networkGeneration, subtensor } = input;
    const fee = useKeyedEstimate<bigint>({
        key: `${networkGeneration}:${poolNetuid}:${minStakeRao}`,
        enabled: poolNetuid !== null && minStakeRao !== null && Boolean(subtensor),
        label: 'Pool fee on the minimum',
        connected: Boolean(subtensor?.isConnected),
        estimate: () => subtensor!.simSwapTaoFeeRao(poolNetuid!, minStakeRao!),
    });
    if (poolNetuid === null) return { minimumRao: minStakeRao, failed: false, retry: fee.retry };
    const read = minStakeRao !== null && fee.isCurrent && fee.value !== null;
    return {
        minimumRao: read ? minStakeRao + fee.value! : null,
        failed: minStakeRao !== null && fee.isCurrent && !fee.loading && fee.value === null,
        retry: fee.retry,
    };
}
