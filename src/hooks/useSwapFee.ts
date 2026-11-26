import type { TransactionSigningProfile } from '@/src/types/wallet';
/**
 * The exact network fee for the trade currently on the form.
 *
 * A cache and an effect around `src/lib/swap/fee.ts`, which holds the arithmetic and the
 * cache key. What a mode costs is decided there, where it can be tested.
 */
import { useContext } from 'react';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { useKeyedEstimate } from './useKeyedEstimate';
import type { TaoNetworkRelay } from '@/src/config/tao-network';
import {
    estimateFeeForMode,
    swapFeeKey,
    type SwapFeeComponent,
    type SwapFeeEstimate,
} from '@/src/lib/swap/fee';
import type { SwapMevMode } from '@/src/lib/swap/mev-mode';
import type { SwapCallPlan } from '@/src/lib/swap/snapshot';
import type { TransactionMethod } from '@/src/types/wallet';

export interface SwapFee {
    /** Null means the fee could not be established — never treat it as zero. */
    feeRao: bigint | null;
    /** The wrapper's share, which a personal relay account pays instead of the trader. */
    wrapperFeeRao: bigint;
    /** The parts of `feeRao` and who pays each; empty whenever `feeRao` is null. */
    components: readonly SwapFeeComponent[];
    loading: boolean;
    /**
     * The shape of trade these figures were priced for, and whether that is the trade on
     * the form now. The estimate lands a render after the form changes shape; anything that
     * freezes figures — the review — must wait for `isCurrent`, or it freezes the last
     * shape's fee under the new trade.
     */
    key: string;
    isCurrent: boolean;
    /** Prices the same trade again after an estimate that could not be established. */
    retry: () => void;
}

type FeeReading = Omit<SwapFee, 'isCurrent' | 'retry'>;

const NO_COMPONENTS: readonly SwapFeeComponent[] = [];

function reading(key: string, estimate: SwapFeeEstimate | null, loading = false): FeeReading {
    return {
        feeRao: estimate?.totalRao ?? null,
        wrapperFeeRao: estimate?.wrapperRao ?? 0n,
        components: estimate?.components ?? NO_COMPONENTS,
        loading,
        key,
    };
}

export function buildMethodsForPlan(
    calls: readonly SwapCallPlan[],
    subtensor: NonNullable<React.ContextType<typeof SubtensorContext>>
): TransactionMethod[] {
    return calls.map(call => {
        switch (call.call) {
            case 'addStake':
                return subtensor.buildStakeMethod({
                    hotkey: call.hotkey,
                    netuid: call.netuid,
                    amount: call.amountRao.toString(),
                });
            case 'addStakeLimit':
                return subtensor.buildStakeMethod({
                    hotkey: call.hotkey,
                    netuid: call.netuid,
                    amount: call.amountRao.toString(),
                    limitPrice: call.limitPriceRao,
                    allowPartial: call.allowPartial,
                });
            case 'removeStake':
                return subtensor.buildUnstakeMethod({
                    hotkey: call.hotkey,
                    netuid: call.netuid,
                    amount: call.amountRao.toString(),
                });
            case 'removeStakeLimit':
                return subtensor.buildUnstakeMethod({
                    hotkey: call.hotkey,
                    netuid: call.netuid,
                    amount: call.amountRao.toString(),
                    limitPrice: call.limitPriceRao,
                    allowPartial: call.allowPartial,
                });
            case 'removeStakeFullLimit':
                return subtensor.buildRemoveStakeFullLimitMethod({
                    hotkey: call.hotkey,
                    netuid: call.netuid,
                    limitPrice: call.limitPriceRao,
                });
            case 'swapStakeLimit':
                return subtensor.buildSwapStakeLimitMethod({
                    hotkey: call.hotkey,
                    originNetuid: call.originNetuid,
                    destinationNetuid: call.destinationNetuid,
                    amount: call.amountRao.toString(),
                    limitPrice: call.limitPriceRao,
                    allowPartial: call.allowPartial,
                });
            case 'moveStake':
                return subtensor.buildMoveStakeMethod({
                    originHotkey: call.originHotkey,
                    destinationHotkey: call.destinationHotkey,
                    originNetuid: call.originNetuid,
                    destinationNetuid: call.destinationNetuid,
                    amount: call.amountRao.toString(),
                });
            case 'moveStakeLimit':
                return subtensor.buildMoveStakeLimitMethod({
                    originHotkey: call.originHotkey,
                    destinationHotkey: call.destinationHotkey,
                    originNetuid: call.originNetuid,
                    destinationNetuid: call.destinationNetuid,
                    amount: call.amountRao.toString(),
                    limitPrice: call.limitPriceRao,
                    allowPartial: call.allowPartial,
                });
        }
    });
}

/** More than one call is always atomic: a half-applied batch is a state nobody reviewed. */
export function combineMethods(
    methods: TransactionMethod[],
    subtensor: NonNullable<React.ContextType<typeof SubtensorContext>>
): TransactionMethod | null {
    if (methods.length === 0) return null;
    return methods.length === 1 ? methods[0] : subtensor.buildBatchAllMethod(methods);
}

export function useSwapFee(args: {
    calls: readonly SwapCallPlan[];
    mevMode: SwapMevMode;
    /** The network's relay, whether or not this trade uses it. */
    relay: TaoNetworkRelay | null;
    address: string | null;
    active: boolean;
    /** Bumped on every network change; a fee from another chain must not be reused. */
    networkGeneration: number;
    /**
     * The wrapper's price already read for a personal relay (`useRelayFunding`). Passed in
     * so the parts shown are the ones the relay's balance was judged against; null leaves
     * the estimate to price the wrapper itself.
     */
    knownWrapperRao?: bigint | null;
    profile?: TransactionSigningProfile;
    wrapperAddress?: string | null;
}): SwapFee {
    const subtensor = useContext(SubtensorContext);
    const knownWrapperRao = args.mevMode === 'personal' ? (args.knownWrapperRao ?? null) : null;
    // The key stands for the whole shape of the trade; amounts deliberately do not.
    const key = `${args.networkGeneration}:${swapFeeKey(args.calls, args.mevMode, args.address, args.relay, args.profile, args.wrapperAddress)}:${knownWrapperRao ?? 'own'}`;
    const estimate = useKeyedEstimate<SwapFeeEstimate>({
        key,
        enabled:
            args.active && args.calls.length > 0 && Boolean(args.address) && Boolean(subtensor),
        label: 'useSwapFee',
        connected: Boolean(subtensor?.isConnected),
        estimate: async () => {
            const methods = buildMethodsForPlan(args.calls, subtensor!);
            const method = combineMethods(methods, subtensor!);
            if (!method) return null;
            return estimateFeeForMode(subtensor!, {
                address: args.address!,
                method,
                mode: args.mevMode,
                relay: args.relay,
                knownWrapperRao,
                profile: args.profile,
                wrapperAddress: args.wrapperAddress,
            });
        },
    });

    return {
        ...reading(estimate.key, estimate.value, estimate.loading),
        isCurrent: estimate.isCurrent,
        retry: estimate.retry,
    };
}
