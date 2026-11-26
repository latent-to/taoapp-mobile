import type { ExtrinsicMonitorOutcome } from '@/src/contexts/TransactionMonitorContext';
import type { TransactionSettlement } from '@/src/lib/pending-transactions';

/**
 * The verdict a watched transaction closes its journal entry with — one rule for every signing
 * path: it ran, it landed and is waiting (a multisig opened, a call announced), or the chain was
 * seen to refuse it. Anything else is no verdict: the entry stays and the journal asks again.
 */
export function monitorSettlement(
    outcome: ExtrinsicMonitorOutcome
): TransactionSettlement | undefined {
    if (outcome.status === 'success' || outcome.status === 'waiting') return outcome.settlement;
    return outcome.status === 'failed' && outcome.landed === true ? outcome.settlement : undefined;
}
