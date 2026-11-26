/**
 * What the account's own key can spend from free TAO: free, less what must stay, as Send counts
 * it (the existential deposit, or what locks keep).
 *
 * What must stay is read on each opening; the balance itself stays live. The last reading stands
 * while the next is on its way, so a re-read never flickers the slider, and never crosses to
 * another account or network.
 */
import { useEffect, useRef, useState } from 'react';
import { useKeyedEstimate } from '@/src/hooks/useKeyedEstimate';
import { mustStayRao } from '@/src/lib/send-transfer';
import type { SubtensorContextValue } from '@/src/contexts/SubtensorContext';

export interface OwnSpendable {
    /** Null until what must stay is read: never treat it as zero. */
    spendableRao: bigint | null;
    /** What must stay could not be read, and no earlier reading stands in for it. */
    failed: boolean;
    retry: () => void;
}

export function useOwnSpendable(input: {
    /** The form is open: each opening reads again. */
    active: boolean;
    address: string | null;
    networkGeneration: number;
    freeRao: bigint;
    subtensor:
        | Pick<
              SubtensorContextValue,
              'isConnected' | 'getAccountBalancesRaoStrict' | 'getExistentialDepositRao'
          >
        | undefined;
}): OwnSpendable {
    const { active, address, networkGeneration, freeRao, subtensor } = input;
    const [opening, setOpening] = useState(0);
    useEffect(() => {
        if (active) setOpening(count => count + 1);
    }, [active]);
    const scope = `${networkGeneration}:${address ?? ''}`;
    const reading = useKeyedEstimate<bigint>({
        key: `${scope}:${opening}`,
        enabled: active && opening > 0 && Boolean(address) && Boolean(subtensor),
        label: 'Own must stay',
        connected: Boolean(subtensor?.isConnected),
        estimate: async () => {
            const [balances, existentialDepositRao] = await Promise.all([
                subtensor!.getAccountBalancesRaoStrict(address!),
                subtensor!.getExistentialDepositRao(),
            ]);
            return existentialDepositRao === null
                ? null
                : mustStayRao(balances, existentialDepositRao);
        },
    });
    const last = useRef<{ scope: string; rao: bigint } | null>(null);
    if (reading.isCurrent && reading.value !== null) {
        last.current = { scope, rao: reading.value };
    }
    const mustStay = last.current?.scope === scope ? last.current.rao : null;
    return {
        spendableRao: mustStay === null ? null : freeRao > mustStay ? freeRao - mustStay : 0n,
        failed:
            mustStay === null && reading.isCurrent && !reading.loading && reading.value === null,
        retry: reading.retry,
    };
}
