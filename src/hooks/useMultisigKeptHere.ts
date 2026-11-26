/**
 * Whether a multisig being made here may be kept, by the rule a restore keeps one by
 * (`multisigKeptHere`). Its signatories decide at once when one is a key or a Ledger here, or a
 * multisig on one. Anything else is read on chain: a row resting on a relation proves its route to
 * the multisig; a watched one its route to a key here, Any proxies only, none with a delay. The answer is
 * for this address, these rows and this network: until it is read for them, it is being read.
 */
import { useEffect, useState } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { walletsSignature } from '@/src/hooks/useSigningRouteReach';
import { useWallet } from '@/src/hooks/useWallet';
import {
    multisigAsked,
    multisigKeptHere,
    multisigVouchedHere,
    proveFullControl,
} from '@/src/lib/definition-rows';
import { hasWalletSigner, watchedSignatories } from '@/src/lib/multisig-signatories';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';

/** The multisig as the row it would be here. */
const askedFor = (address: string, signatories: readonly string[], threshold: number) =>
    multisigAsked(
        { id: 'asked', createdAt: new Date(0).toISOString() },
        address,
        signatories,
        threshold
    );

/**
 * `by-itself`: a signatory is a key or a Ledger here, or a multisig on one; nothing is read.
 * `checking`, `kept`, `refused`, `unread`: what the route read says, for a signatory resting on a
 * relation or a watched one. `no-signer`: none could, nothing is read.
 */
export type KeptVerdict = 'by-itself' | 'checking' | 'kept' | 'refused' | 'unread' | 'no-signer';

export function useMultisigKeptHere(input: {
    /** The address its signatories and threshold derive; null while there are fewer than two. */
    readonly address: string | null;
    readonly signatories: readonly string[];
    readonly threshold: number;
    /** False where nothing is to be read: the multisig is here already, or routes are not offered. */
    readonly enabled: boolean;
}): { readonly verdict: KeptVerdict | null; readonly checkAgain: () => void } {
    const { wallets } = useWallet();
    const { generation } = useNetwork();
    const [attempt, setAttempt] = useState(0);
    const [read, setRead] = useState<{ key: string; verdict: KeptVerdict } | null>(null);
    // Nothing to read: a signatory is a key or a Ledger here, or a multisig on one. A row resting
    // on a relation is proven first, as a restore proves it.
    const signsByItself =
        input.address !== null &&
        multisigVouchedHere(askedFor(input.address, input.signatories, input.threshold), wallets);
    const asks =
        input.enabled &&
        input.address !== null &&
        !signsByItself &&
        (hasWalletSigner(input.signatories, wallets) ||
            watchedSignatories(input.signatories, wallets).length > 0);
    // What the answer is about: another address, other rows or another network ask again.
    const key = `${input.address}|${walletsSignature(wallets)}|${generation}|${attempt}`;

    useEffect(() => {
        if (!asks || input.address === null) return;
        let active = true;
        multisigKeptHere({
            asked: askedFor(input.address, input.signatories, input.threshold),
            wallets,
            proves: (target, held, options) =>
                proveFullControl(getActiveSubtensorClient(), target, held, options),
        })
            .then(kept => {
                if (active) setRead({ key, verdict: kept ? 'kept' : 'refused' });
            })
            .catch(() => {
                if (active) setRead({ key, verdict: 'unread' });
            });
        return () => {
            active = false;
        };
        // `key` stands for the address (its signatories and threshold), the rows and the network.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [asks, key]);

    const verdict: KeptVerdict | null =
        input.address === null
            ? null
            : signsByItself
              ? 'by-itself'
              : !asks
                ? input.enabled
                    ? 'no-signer'
                    : null
                : read?.key === key
                  ? read.verdict
                  : 'checking';
    return { verdict, checkAgain: () => setAttempt(count => count + 1) };
}
