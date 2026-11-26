/**
 * An operation on an account itself — a proxy added or removed, who pays its proxy's fees, a pure
 * proxy created, handed over or removed — or a step on something pending for it: a multisig
 * operation approved, executed or cancelled, an announcement executed, withdrawn or vetoed.
 * Journalled under the `identity` kind (no new kinds), this names it for this build's
 * words.
 */
export const ACCOUNT_CHANGES = [
    'add-proxy',
    'remove-proxy',
    'give-up-proxy',
    'fee-consent',
    'create-pure',
    'hand-over',
    'kill-pure',
    'approve-operation',
    'execute-operation',
    'cancel-operation',
    'execute-announcement',
    'withdraw-announcement',
    'reject-announcement',
] as const;
export type AccountChange = (typeof ACCOUNT_CHANGES)[number];

export function isAccountChange(value: unknown): value is AccountChange {
    return (ACCOUNT_CHANGES as readonly unknown[]).includes(value);
}
