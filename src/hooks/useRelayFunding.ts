/**
 * Whether the chosen personal relay can pay for this trade's wrapper.
 *
 * Read on its own, apart from how the trade ends up being sent: the answer is what decides
 * the transport (`applyRelayFunding`), so it cannot be taken from a fee estimate priced for
 * whichever transport it picked — a relay found short would send the trade through the
 * TAOApp relay, whose estimate carries no wrapper, and the relay would look fine again.
 *
 * The wrapper's price depends on the shape of the batch it carries, so a change of shape is
 * a fresh price and a fresh look at the balance. So is an explicit re-check.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { buildMethodsForPlan, combineMethods } from '@/src/hooks/useSwapFee';
import type { RelayFunding } from '@/src/lib/swap/mev-mode';
import type { SwapCallPlan } from '@/src/lib/swap/snapshot';
import type { TransactionSigningProfile, TransactionMethod } from '@/src/types/wallet';

const CHECKING: RelayFunding = { status: 'checking' };

export function useRelayFunding(args: {
    /** The personal relay in play for this trade; null when none is. */
    relayAddress: string | null;
    traderAddress: string | null;
    traderProfile?: TransactionSigningProfile;
    /** What the wrapper carries: a swap's planned calls, or one ready call of another form. */
    carries:
        { readonly calls: readonly SwapCallPlan[] } | { readonly method: TransactionMethod | null };
    active: boolean;
    /** Bumped on every network change; a reading from another chain must not be reused. */
    networkGeneration: number;
}): { funding: RelayFunding; recheck: () => void } {
    const subtensor = useContext(SubtensorContext);
    // The context value is a fresh object on every provider render; the effect keys on the
    // strict reader, which changes only with the network, and reads the rest from here.
    const subtensorRef = useRef(subtensor);
    subtensorRef.current = subtensor;
    const getBalanceRaoStrict = subtensor?.getBalanceRaoStrict;
    const [funding, setFunding] = useState<RelayFunding>(CHECKING);
    const [attempt, setAttempt] = useState(0);
    const wrapperFees = useRef(new Map<string, bigint>());

    // The wrapper is priced over the batch it carries — which call and how many, as the
    // trade's own fee is (`swapFeeKey`) — never over the amounts in it.
    const carried =
        'calls' in args.carries
            ? args.carries.calls.length === 0
                ? null
                : {
                      shape: `${args.carries.calls.map(call => call.call).join('+')}:${args.carries.calls.length}`,
                  }
            : args.carries.method === null
              ? null
              : { shape: `${args.carries.method.moduleName}.${args.carries.method.callName}:1` };
    const carriesRef = useRef(args.carries);
    carriesRef.current = args.carries;
    const shapeKey =
        carried === null
            ? 'none'
            : `${args.networkGeneration}:${carried.shape}:${args.traderAddress ?? ''}:${args.traderProfile ?? 'standard'}:${args.relayAddress ?? ''}:standard`;
    const enabled =
        args.active &&
        args.relayAddress !== null &&
        args.traderAddress !== null &&
        carried !== null &&
        getBalanceRaoStrict !== undefined;

    useEffect(() => {
        if (!enabled) {
            setFunding(CHECKING);
            return;
        }
        let cancelled = false;
        setFunding(CHECKING);
        const client = subtensorRef.current!;
        void (async () => {
            try {
                const cached = wrapperFees.current.get(shapeKey);
                const [balanceRao, wrapperFeeRao] = await Promise.all([
                    // Strict: a failed read must surface as unknown. The lenient reader
                    // answers 0 on failure, which would read as a relay that cannot pay.
                    getBalanceRaoStrict!(args.relayAddress!),
                    cached !== undefined
                        ? Promise.resolve(cached)
                        : (async () => {
                              const carries = carriesRef.current;
                              const method =
                                  'calls' in carries
                                      ? combineMethods(
                                            buildMethodsForPlan(carries.calls, client),
                                            client
                                        )
                                      : carries.method;
                              if (!method) return null;
                              return client.estimateShieldWrapperFeeRao(
                                  args.relayAddress!,
                                  method,
                                  'standard',
                                  { address: args.traderAddress!, profile: args.traderProfile }
                              );
                          })(),
                ]);
                if (cancelled) return;
                if (wrapperFeeRao === null) {
                    setFunding({ status: 'unknown' });
                    return;
                }
                wrapperFees.current.set(shapeKey, wrapperFeeRao);
                setFunding({
                    status: 'known',
                    balanceRao,
                    wrapperFeeRao,
                });
            } catch {
                if (!cancelled) setFunding({ status: 'unknown' });
            }
        })();
        return () => {
            cancelled = true;
        };
        // The shape key stands for the calls; their amounts deliberately do not re-read.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, shapeKey, args.relayAddress, attempt, getBalanceRaoStrict]);

    const recheck = useCallback(() => {
        wrapperFees.current.delete(shapeKey);
        setAttempt(count => count + 1);
    }, [shapeKey]);

    return { funding, recheck };
}
