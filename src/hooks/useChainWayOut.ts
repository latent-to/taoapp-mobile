import { useCallback } from 'react';
import { useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { useActionModals } from '@/src/contexts/action-modals';
import { useAsAccount } from '@/src/hooks/useAsAccount';
import type { ChainWayOut } from '@/src/lib/chain-removal';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import type { StoredWallet } from '@/src/types/wallet';

/**
 * Follows a removal block's way out (`chainWayOut`) for an account, from its removal view or
 * its operation page: one place for where each leads. Its TAO is sent, and its stake shown, as
 * the account in view — it becomes this one first.
 */
export function useChainWayOut(): (
    way: ChainWayOut,
    account: StoredWallet,
    /** The Pending item a block names, opened in place of the list. */
    key?: string
) => void {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
    const { openSend } = useActionModals();
    const asAccount = useAsAccount();
    return useCallback(
        (way, account, key) => {
            switch (way) {
                case 'send':
                    void asAccount(account.id, openSend);
                    return;
                case 'stake':
                    void asAccount(account.id, () =>
                        navigation.popTo('Main', { screen: 'Wallet' })
                    );
                    return;
                case 'proxies':
                    // Its delegates are on its own page, each removed from there.
                    navigation.navigate('AccountDetails', { walletId: account.id });
                    return;
                case 'pending':
                    if (key) navigation.navigate('PendingItem', { account: account.address, key });
                    else navigation.navigate('Pending');
                    return;
                case 'creation':
                    navigation.navigate('PureAddExisting', { address: account.address });
                    return;
            }
        },
        [asAccount, navigation, openSend]
    );
}
