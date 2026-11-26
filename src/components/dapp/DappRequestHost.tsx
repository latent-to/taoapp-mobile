/**
 * Where sites' requests surface: one sheet at a time, in the order they arrived — a
 * connection, a transaction, a message. Mounted once at the root, next to the navigator,
 * and quiet until a site asks for something.
 *
 * A request never opens over another sheet: the app shows one sheet at a time. While one is
 * open the request waits, and the user is asked once, by a system alert over it, whether to
 * close what is open and review it now.
 * Nor does it open under App Lock: it waits for the unlock, nor before the accounts have
 * loaded, the dev accounts held included — read too early, a request would be refused as
 * "not on this device". A request naming a dev account waits, too, while a new chain is checked.
 */
import type { StoredWallet } from '@/src/types/wallet';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { Alert } from 'react-native';
import { useWallet } from '@/src/hooks/useWallet';
import { useSiteKeeper, useSiteSigners } from '@/src/hooks/useSiteSigners';
import { isSameAccount } from '@/src/lib/address-format';
import { signsForSites } from '@/src/lib/walletconnect/site-signers';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useReplacedGenesisCleanup } from '@/src/hooks/useReplacedGenesisCleanup';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { offers } from '@/src/backendless/features';
import { getPresentSheets, subscribeSheets } from '@/src/lib/sheet-presence';
import {
    getDappWalletState,
    readmitDappRequests,
    requestLeftToSheet,
    subscribeDappWallet,
    syncDappSessionAccounts,
    type DappQueueItem,
    type DappRequestItem,
} from '@/src/lib/walletconnect/dapp-wallet-service';
import {
    SIGN_MESSAGE_METHOD,
    parseSignMessageParams,
    parseSignTransactionParams,
    siteIdentity,
} from '@/src/lib/walletconnect/dapp-protocol';
import { useDappDeepLinks } from '@/src/hooks/useDappDeepLinks';
import { useHeldDevAccounts } from '@/src/lib/dev-accounts';
import { DAPP_SHEET_OWNER } from './dapp-sheet-owner';
import { DappMessageSheet } from './DappMessageSheet';
import { DappProposalSheet } from './DappProposalSheet';
import { DappTransactionSheet } from './DappTransactionSheet';

/** The account a request names, or null when it names none: its sheet refuses it then. */
function requestAccount(item: DappRequestItem): string | null {
    try {
        return item.method === SIGN_MESSAGE_METHOD
            ? parseSignMessageParams(item.params).address
            : parseSignTransactionParams(item.params).address;
    } catch {
        return null;
    }
}

/** A request id is unique only within its site's session. */
function itemKey(item: DappQueueItem): string {
    return item.kind === 'request' ? `request:${item.topic}:${item.id}` : `proposal:${item.id}`;
}

export function DappRequestHost() {
    const { capabilities, isHydrated, profile, generation } = useNetwork();
    const available = isHydrated && offers(capabilities, 'dappConnect');
    const { queue, sessions } = useSyncExternalStore(subscribeDappWallet, getDappWalletState);
    const sheets = useSyncExternalStore(subscribeSheets, getPresentSheets);
    const { state: lockState } = useAppLock();
    const { walletsRead, readWalletsAgain, wallets, puresKnown } = useWallet();
    const unlockedNow =
        lockState.status === 'disabled' ||
        (lockState.status === 'enabled' && lockState.session === 'unlocked');
    // Routes are read only while a site is connected or asking, and the app is unlocked. Read
    // again for every site connected, and for a request that names an account signed for
    // through a route — not for any request a site sends, nor when one is answered.
    const lastHead = useRef('');
    const front = queue[0];
    if (front && routedAccountAsked(front, wallets)) lastHead.current = String(front.id);
    const accounts = useSiteSigners(
        available && unlockedNow && (sessions.length > 0 || queue.length > 0),
        `${sessions.map(session => session.topic).join(',')}|${lastHead.current}`
    );
    useDappDeepLinks(isHydrated, available);

    // A session's genesis is the subject, not whether this network serves sites: on a node not
    // proven, the sessions of a genesis it replaced end all the same.
    useReplacedGenesisCleanup(isHydrated, profile);

    // Sites see only accounts that are still here and can sign — with their key, or through a
    // route proven on chain. Not before the accounts have been read — what dev accounts are
    // held included — and never from an empty list that may only have failed to read.
    const heldDevAccounts = useHeldDevAccounts();
    // Nor before this network's pures are read: a pure not listed yet is not a pure gone.
    const accountsKnown = walletsRead && heldDevAccounts !== null && puresKnown;
    // A site asking while the list has not read reads it again, as a launch does.
    useEffect(() => {
        if (front && !walletsRead) void readWalletsAgain();
    }, [front, walletsRead, readWalletsAgain]);
    // Who a session keeps, one rule with Manage site; a dev account waiting for the chain's
    // verdict is named with the signers, so it stays in a session the verdict may yet let serve.
    const { keeps, awaitingVerdict } = useSiteKeeper(accounts);
    const signers = useMemo(
        () => [
            ...accounts
                .filter(entry => signsForSites(entry.signer))
                .map(entry => ({ address: entry.wallet.address, name: entry.wallet.label })),
            ...awaitingVerdict.map(dev => ({ address: dev.address, name: dev.label })),
        ],
        [accounts, awaitingVerdict]
    );
    const alsoKeep = useCallback(
        (address: string, chainId: string) => {
            const kept = keeps(address, chainId);
            return kept ? { address: kept.wallet.address, name: kept.wallet.label } : undefined;
        },
        [keeps]
    );
    // An empty list is acted on only after this run has seen accounts that sign: then it is
    // the last of them removed, not a list that never loaded.
    const sawSigners = useRef(false);
    if (signers.length > 0) sawSigners.current = true;
    useEffect(() => {
        if (accountsKnown && sessions.length > 0 && (signers.length > 0 || sawSigners.current)) {
            void syncDappSessionAccounts(signers, { listRead: true, alsoKeep });
        }
    }, [accountsKnown, signers, sessions, alsoKeep]);

    // A request naming a dev account waits for the verdict: opened now, its account would not
    // be found and the request would be refused for good, though the verdict may yet show it.
    const firstAwaitsVerdict = useMemo(() => {
        if (front?.kind !== 'request' || awaitingVerdict.length === 0) return false;
        const named = requestAccount(front);
        return named !== null && awaitingVerdict.some(dev => isSameAccount(dev.address, named));
    }, [front, awaitingVerdict]);
    const head = available && accountsKnown && !firstAwaitsVerdict ? front : undefined;
    const unlocked = unlockedNow;
    const others = sheets.filter(sheet => sheet.owner !== DAPP_SHEET_OWNER);
    const waiting = head !== undefined && unlocked && others.length > 0;

    // Asked once per request: a "Later" is an answer, and the request opens by itself
    // the moment the other sheet closes.
    const asked = useRef<string | null>(null);
    useEffect(() => {
        if (!waiting || !head || asked.current === itemKey(head)) return;
        asked.current = itemKey(head);
        // An address Verify did not confirm is the site's own claim: not named before the sheet.
        const identity = siteIdentity(head.peer.url, head.verify);
        const host = identity.confirmed ? identity.host : 'A site';
        Alert.alert(
            head.kind === 'proposal' ? `${host} wants to connect` : `${host} asks you to sign`,
            undefined,
            [
                { text: 'Later', style: 'cancel' },
                {
                    text: 'Review',
                    onPress: () => {
                        for (const sheet of getPresentSheets()) {
                            if (sheet.owner !== DAPP_SHEET_OWNER) sheet.dismiss();
                        }
                    },
                },
            ]
        );
    }, [waiting, head]);

    // The request whose sheet is on screen: left to it when the network changes under it.
    const shown = useRef<DappRequestItem | null>(null);
    shown.current = requestLeftToSheet(head, { unlocked, othersOpen: others.length > 0 });
    // Every other request still waiting is admitted again on the network now in view: one it
    // cannot answer is refused at once, never left to wait blind (2026-10-30).
    useEffect(() => {
        if (isHydrated) readmitDappRequests(shown.current);
    }, [isHydrated, generation]);

    if (!head || !unlocked || others.length > 0) return null;
    if (head.kind === 'proposal') return <DappProposalSheet key={itemKey(head)} item={head} />;
    if (head.method === SIGN_MESSAGE_METHOD) {
        return <DappMessageSheet key={itemKey(head)} item={head} />;
    }
    return <DappTransactionSheet key={itemKey(head)} item={head} />;
}

/** Whether a site's request names an account this phone holds no key for (a watched row). */
function routedAccountAsked(item: DappQueueItem, wallets: readonly StoredWallet[]): boolean {
    if (item.kind !== 'request') return false;
    // Named beside the payload or only inside it, as `parseSignTransactionParams` takes it.
    const params = item.params as {
        address?: unknown;
        transactionPayload?: { address?: unknown } | null;
    } | null;
    const named =
        typeof params?.address === 'string' ? params.address : params?.transactionPayload?.address;
    const address = typeof named === 'string' ? named : null;
    return (
        address !== null &&
        wallets.some(
            wallet => wallet.source === 'viewonly' && isSameAccount(wallet.address, address)
        )
    );
}
