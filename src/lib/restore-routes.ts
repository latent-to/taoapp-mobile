/**
 * After a restore, a watched account a key here reaches on the finalized block is kept as a
 * delegated row, as Import Proxy keeps one (`proveRoutes`): the extension writes a
 * delegated account as `watch_only` and rebuilds its relations from the chain. One not reached,
 * or whose read fails, stays watched.
 */
import type { StoredWallet } from '@/src/types/wallet';
import { isSameAccount } from './address-format';
import { signerDescriptorOf } from './signer-descriptor';

export async function delegateProvenWatched(
    addresses: readonly string[],
    deps: {
        readonly wallets: () => Promise<readonly StoredWallet[]>;
        readonly proven: (target: string, wallets: readonly StoredWallet[]) => Promise<boolean>;
        readonly attach: (address: string) => Promise<StoredWallet | null>;
    }
): Promise<number> {
    let attached = 0;
    for (const address of addresses) {
        const wallets = await deps.wallets();
        const row = wallets.find(wallet => isSameAccount(wallet.address, address));
        if (!row || row.source !== 'viewonly' || signerDescriptorOf(row)) continue;
        const proven = await deps.proven(row.address, wallets).catch(() => false);
        if (proven && (await deps.attach(row.address))) attached += 1;
    }
    return attached;
}

/**
 * Rows and delegated accounts stand on each other: a row can make a watched account provable, and
 * a delegated account can let a kept definition become a row. So a restore repeats both while the
 * accounts this wallet signs for grow. That count has a ceiling, so it ends. What a step returns
 * is no measure: a damaged definition returns the same row every time. A count that cannot be read
 * is no gain, and the session's own pass finishes the rest. Each row is answered once.
 */
export async function settleRestoredRows(deps: {
    readonly list: () => Promise<readonly StoredWallet[]>;
    readonly delegate: () => Promise<unknown>;
    readonly signers: () => Promise<number>;
}): Promise<StoredWallet[]> {
    const count = () => deps.signers().catch(() => 0);
    const listed = new Map<string, StoredWallet>();
    let signers = await count();
    for (;;) {
        for (const row of await deps.list()) listed.set(row.address, row);
        await deps.delegate();
        const now = await count();
        if (now <= signers) return [...listed.values()];
        signers = now;
    }
}
