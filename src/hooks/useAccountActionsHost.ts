/**
 * Everything a screen needs to host an account's actions sheet — Manage accounts and the
 * account's own page both host it through here, so where each row leads is written once: which
 * account's sheet is open, and where a row leads once the sheet has gone (`AccountLead`). An
 * operation runs as the account in view, so it becomes the active one first (`useAsAccount`).
 */
import { useCallback, useState } from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import type { AccountLead } from '@/src/components/AccountActionsSheet';
import { useShareMetadata } from '@/src/components/proxy/PureMetadataActions';
import { useActionModals } from '@/src/contexts/action-modals';
import { useAsAccount } from '@/src/hooks/useAsAccount';
import { useChainWayOut } from '@/src/hooks/useChainWayOut';
import type { RecoveryPackageRead } from '@/src/hooks/useRecoveryPackage';
import { useWallet } from '@/src/hooks/useWallet';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';

export function useAccountActionsHost(input: {
    /** Starts the name's field where the host draws the name. */
    readonly rename: (walletId: string) => void;
    /** The recovery package, as the host reads it: what the sheet's rows are decided by. */
    readonly recovery: RecoveryPackageRead;
    /** The page shows its delegates itself: a way out to them goes there, not to itself again. */
    readonly showDelegates?: () => void;
}) {
    const { rename, showDelegates, recovery } = input;
    // The sheet's rows are decided once the package is read, or its read failed: only then does
    // it open, so its rows never grow under the finger. A tap before that opens nothing, and
    // none is held to open the sheet later by itself; a host may say its control waits (`ready`).
    const ready = recovery.pkg !== undefined || recovery.failed;
    const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
    const route = useRoute();
    const { wallets, activeWallet } = useWallet();
    const asAccount = useAsAccount();
    const followWayOut = useChainWayOut();
    const { openSwap } = useActionModals();
    const shareMetadata = useShareMetadata();
    // The account whose actions sheet is open.
    const [actionsFor, setActionsFor] = useState<string | null>(null);
    // A package that stops being read (another network's in view) closes the sheet, and drops it:
    // it never reopens by itself once the read lands again.
    if (!ready && actionsFor !== null) setActionsFor(null);

    const follow = useCallback(
        (walletId: string, lead: AccountLead) => {
            const account = wallets.find(item => item.id === walletId);
            if (!account) return;
            switch (lead.kind) {
                case 'details':
                    navigation.navigate('AccountDetails', { walletId });
                    return;
                case 'rename':
                    rename(walletId);
                    return;
                case 'reveal':
                    navigation.navigate('RevealSecret', { walletId });
                    return;
                case 'ledger': {
                    // Only from the screen still on top: the person may have left meanwhile.
                    const state = navigation.getState();
                    if (!navigation.isFocused() || state.routes[state.index]?.key !== route.key)
                        return;
                    if (lead.action === 'link') {
                        navigation.navigate('WalletSetup', {
                            initialRoute: 'ConnectLedger',
                            linkWalletIds: [walletId],
                        });
                    } else if (activeWallet?.id === walletId) {
                        navigation.navigate('WalletSetup', {
                            initialRoute: 'ConnectLedger',
                            existingWalletId: walletId,
                        });
                    }
                    return;
                }
                case 'review':
                    void asAccount(walletId, () =>
                        navigation.navigate('AccountOperation', { op: lead.op, walletId })
                    );
                    return;
                case 'way-out':
                    if (lead.way === 'proxies' && showDelegates) showDelegates();
                    else followWayOut(lead.way, account, lead.key);
                    return;
                case 'export-metadata':
                    shareMetadata(lead.metadata);
                    return;
                case 'send':
                    // Its TAO sent as it, where every way out sends it (`useChainWayOut`).
                    followWayOut('send', account);
                    return;
                case 'swap':
                    void asAccount(walletId, () => openSwap());
                    return;
                case 'share-setup':
                    navigation.navigate('MultisigShare', { address: account.address });
                    return;
                case 'import-setup':
                    navigation.navigate('MultisigImport', { address: account.address });
                    return;
            }
        },
        [
            wallets,
            activeWallet?.id,
            navigation,
            route.key,
            rename,
            showDelegates,
            asAccount,
            followWayOut,
            openSwap,
            shareMetadata,
        ]
    );

    return {
        actionsFor: ready ? actionsFor : null,
        ready,
        open: useCallback(
            (walletId: string) => {
                if (ready) setActionsFor(walletId);
            },
            [ready]
        ),
        close: useCallback(() => setActionsFor(null), []),
        follow,
    };
}
