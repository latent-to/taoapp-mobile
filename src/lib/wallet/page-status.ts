export type WalletPageStatus =
    { kind: 'ready' } | { kind: 'loading' } | { kind: 'failed'; retry: 'portfolio' };

export interface WalletSnapshotSourceInput {
    walletHydrated: boolean;
    hasActiveWallet: boolean;
    hasVisibleCurrentSnapshot: boolean;
    liveReadFailed: boolean;
}

export function resolveWalletPageStatus(input: WalletSnapshotSourceInput): WalletPageStatus {
    if (!input.walletHydrated) return { kind: 'loading' };
    if (!input.hasActiveWallet) return { kind: 'ready' };
    if (input.hasVisibleCurrentSnapshot) return { kind: 'ready' };
    if (input.liveReadFailed) return { kind: 'failed', retry: 'portfolio' };
    return { kind: 'loading' };
}

export function shouldShowWalletHeaderBalance(args: {
    pageStatus: WalletPageStatus;
    hasActiveWallet: boolean;
    hasVisibleCurrentSnapshot: boolean;
}): boolean {
    return (
        args.pageStatus.kind === 'ready' && args.hasActiveWallet && args.hasVisibleCurrentSnapshot
    );
}
