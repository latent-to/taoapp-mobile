/**
 * Keeping a multisig on this phone (§7.6, §7.7), the one way both the Create and the Import
 * pages end: its definition kept (a watched or proxy row of its address becomes it in place),
 * what a share carries beside it kept on its own, and the new account's page opened over the
 * wallet — back from it is the wallet, not the finished form.
 */
import { useCallback } from 'react';
import { useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { v4 as uuidv4 } from 'uuid';
import { useToast } from '@/src/contexts/ToastContext';
import { useWallet } from '@/src/hooks/useWallet';
import {
    CallDataNotKeptError,
    keepMultisigAccount,
    keepPureProxyAccount,
    takesDefinitionInPlace,
} from '@/src/lib/account-definitions';
import { isSameAccount } from '@/src/lib/address-format';
import { suggestAccountName } from '@/src/lib/account-name';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeVerified,
    WRITE_REFUSALS,
} from '@/src/lib/network-cache-scope';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import { shareCarriesNew, type TaomsigImport } from '@/src/lib/taomsig';
import { keepSharedCall, preimageReader } from '@/src/lib/wallet-recovery-store';
import { deriveMultisigAddress } from '@/src/lib/wallet-recovery';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { openAccountDetailsOverWallet } from '@/src/navigation/open-account-details';
import { accountsOnPhone } from '@/src/lib/account-list';

export type OpenedShare = Extract<TaomsigImport, { status: 'ok' }>;

/** The words of a multisig already on this phone, where its page would add it again. */
export const MULTISIG_ALREADY_HERE = 'This multisig is already in your wallet.';

export function useKeepMultisig() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
    const { showToast } = useToast();
    const { wallets, walletsDurable, labelsOnDevice, reloadWallets } = useWallet();

    /** The kept account's page, over the wallet. */
    const openAccount = useCallback(
        (walletId: string) => openAccountDetailsOverWallet(navigation, walletId),
        [navigation]
    );

    /** Whether the wallet already has the multisig of this address (not a row it upgrades). */
    const isKept = useCallback(
        (address: string) =>
            accountsOnPhone(wallets, walletsDurable).some(
                wallet =>
                    isSameAccount(wallet.address, address) &&
                    signerDescriptorOf(wallet)?.kind === 'multisig'
            ),
        [wallets, walletsDurable]
    );

    /**
     * Said, not only logged: a pure proxy a share brings that is not added — the package refused
     * it (another definition of its address kept here, a creation point that does not hold), or
     * the network is not the share's verified one.
     */
    const sayDropped = useCallback(
        (dropped: number) => {
            if (dropped === 0) return;
            showToast(
                dropped === 1
                    ? 'One pure proxy in the share could not be added.'
                    : `${dropped} pure proxies in the share could not be added.`,
                { type: 'info' }
            );
        },
        [showToast]
    );

    /**
     * What a share carries beside the multisig, each kept on its own: a linked pure proxy only
     * when its creation point derives its address (`keepPureProxyAccount`), an announcement's
     * call only behind its own hash. One refused is left out; the rest are kept.
     */
    const keepLinked = useCallback(
        async (
            linked: Pick<OpenedShare, 'linkedPures' | 'announcementCallData'>,
            genesis: string
        ) => {
            const scope = captureNetworkCacheScope();
            const table =
                linked.linkedPures.length > 0
                    ? await getActiveSubtensorClient()
                          .getProxyFilterTable()
                          .catch(() => null)
                    : null;
            const names = [...labelsOnDevice];
            let pures = 0;
            let dropped = 0;
            let calls = 0;
            // Kept only on the very network the share was opened on, and verified: a pure
            // belongs to one genesis (§7.8).
            const onVerifiedNetwork =
                isNetworkCacheScopeVerified(scope) &&
                scope.genesisHash.toLowerCase() === genesis.toLowerCase();
            // Off that network they are not added either, and said so with the rest.
            if (!onVerifiedNetwork) dropped += linked.linkedPures.length;
            for (const pure of onVerifiedNetwork ? linked.linkedPures : []) {
                const name = pure.label?.trim() || suggestAccountName(names);
                names.push(name);
                await keepPureProxyAccount({
                    id: uuidv4(),
                    label: name,
                    createdAt: new Date().toISOString(),
                    genesis,
                    meta: { address: pure.address, ...pure.meta },
                    proxyTypeIndex:
                        table?.types.find(type => type.name === pure.meta.proxyType)?.index ?? null,
                    // The share's trust, not this phone's: it promotes no watched row.
                    source: 'taomsig',
                    scope,
                }).then(
                    () => {
                        pures += 1;
                    },
                    cause => {
                        dropped += 1;
                        console.warn('[Multisig] a linked pure proxy was not kept:', cause);
                    }
                );
            }
            for (const [callHash, callHex] of Object.entries(linked.announcementCallData)) {
                await keepSharedCall(scope, { kind: 'announcement', callHash }, callHex).then(
                    () => {
                        calls += 1;
                    },
                    cause => console.warn('[Multisig] an announcement call was not kept:', cause)
                );
            }
            return { pures, calls, dropped };
        },
        [labelsOnDevice]
    );

    /**
     * Keeps a multisig the wallet does not have yet and opens its page. `genesis` is the network
     * a share was opened on: kept only on that one.
     */
    const keepNew = useCallback(
        async (input: {
            readonly signatories: readonly string[];
            readonly threshold: number;
            readonly label: string;
            readonly source: 'local' | 'taomsig';
            readonly share?: { readonly opened: OpenedShare; readonly genesis: string };
        }) => {
            const scope = captureNetworkCacheScope();
            const genesis = scope.genesisHash;
            if (input.share && input.share.genesis !== genesis) {
                throw new Error(`${WRITE_REFUSALS['network-changed']} Import the setup again.`);
            }
            const address = deriveMultisigAddress(input.signatories, input.threshold);
            if (isKept(address)) throw new Error(MULTISIG_ALREADY_HERE);
            const present = accountsOnPhone(wallets, walletsDurable).find(wallet =>
                isSameAccount(wallet.address, address)
            );
            const upgraded = present && takesDefinitionInPlace(present) ? present : undefined;
            // A row upgraded in place keeps its own name unless one is typed, as Import does.
            const name =
                input.label.trim() || upgraded?.label || suggestAccountName(labelsOnDevice);
            // A row upgraded in place keeps its id and age: the definition mirrors the row.
            const id = upgraded?.id ?? uuidv4();
            // The operations' calls belong to one network: kept only on a verified one, as the
            // rest of a share is (§7.8).
            const callData = isNetworkCacheScopeVerified(scope)
                ? input.share?.opened.callData
                : undefined;
            const callsNotKept = await keepMultisigAccount({
                id,
                label: name,
                createdAt: upgraded?.createdAt ?? new Date().toISOString(),
                signatories: input.signatories,
                threshold: input.threshold,
                source: input.source,
                ...(callData && Object.keys(callData).length > 0
                    ? { callData: { genesis, byHash: callData } }
                    : {}),
                scope,
            }).then(
                () => null,
                error => {
                    // The account is kept: said with it; the share opened again brings the calls.
                    if (!(error instanceof CallDataNotKeptError)) throw error;
                    return error.message;
                }
            );
            if (input.share) sayDropped((await keepLinked(input.share.opened, genesis)).dropped);
            await reloadWallets();
            if (callsNotKept) showToast(`Added ${name}. ${callsNotKept}`, { type: 'info' });
            else showToast(`Added ${name}`, { type: 'success' });
            openAccount(id);
        },
        [
            isKept,
            wallets,
            labelsOnDevice,
            keepLinked,
            sayDropped,
            reloadWallets,
            showToast,
            openAccount,
        ]
    );

    /**
     * From a share of a multisig already here: what it carries beside it — its pure proxies,
     * its announcements' and operations' calls — the definition left as it is. False when it
     * brings nothing this phone lacks, and nothing is written; otherwise the account's page
     * opens.
     */
    const keepExtras = useCallback(
        async (opened: OpenedShare, openedOn: string): Promise<boolean> => {
            const scope = captureNetworkCacheScope();
            const genesis = scope.genesisHash;
            if (openedOn !== genesis)
                throw new Error(`${WRITE_REFUSALS['network-changed']} Import the setup again.`);
            const readCall = await preimageReader(scope);
            const fresh = shareCarriesNew(opened, {
                // A row of the pure's address that takes a definition in place (a watched one)
                // is not the pure yet: the share still brings it (`mirrorRow`). The rows of the
                // network in view only, unlike `isKept` above: a pure exists on its own chain
                // alone, so one kept for another network is not this one's (2026-11-06).
                isKept: address =>
                    wallets.some(
                        wallet =>
                            isSameAccount(wallet.address, address) &&
                            !takesDefinitionInPlace(wallet)
                    ),
                hasCall: ref => readCall(ref) !== null,
            });
            if (!fresh) return false;
            const kept = await keepLinked(opened, genesis);
            // The operations' calls it carries, kept behind their hashes for this multisig.
            let calls = kept.calls;
            for (const [callHash, callHex] of Object.entries(opened.callData)) {
                await keepSharedCall(
                    scope,
                    { kind: 'multisig', multisig: opened.address, callHash },
                    callHex
                ).then(
                    () => {
                        calls += 1;
                    },
                    cause => console.warn('[Multisig] an operation call was not kept:', cause)
                );
            }
            // It brought something, and none of it could be kept: said, not a page opened on
            // nothing.
            if (kept.pures + calls === 0) {
                throw new Error('Nothing new in the setup could be added here.');
            }
            await reloadWallets();
            sayDropped(kept.dropped);
            const row = wallets.find(wallet => isSameAccount(wallet.address, opened.address));
            if (row) openAccount(row.id);
            return true;
        },
        [keepLinked, reloadWallets, sayDropped, wallets, openAccount]
    );

    return { isKept, keepNew, keepExtras };
}
