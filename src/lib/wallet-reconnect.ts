/**
 * Pure predicate for an external signer's session readiness.
 * Valid when the adapter reports an address matching the expected active wallet.
 * Used by reconnect — not by API/Savant auth.
 */
export function isReconnectValid(args: {
    returnedAddress: string | null | undefined;
    expectedAddress: string;
}): boolean {
    return !!args.returnedAddress && args.returnedAddress === args.expectedAddress;
}
