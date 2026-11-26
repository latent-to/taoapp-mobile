import { useRef } from 'react';
import type { StackNavigationProp } from '@react-navigation/stack';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import type { WalletSetupParamList } from '@/src/navigation/WalletSetupNavigator';
import { getAccountFlowCompletionAction } from '@/src/lib/account-flow-completion';
import { completeWelcomeEntry } from '@/src/lib/welcome-entry';
import { openAccountDetailsOverWallet } from '@/src/navigation/open-account-details';

/**
 * Capture ownership once; async completion may never close a replacement route. With
 * `openWallet`, the finished flow lands on the Wallet tab — where a new account is the one shown.
 * Given the one account it brought (`walletId`), it ends on that account's page over the wallet,
 * as every way of adding one account does; the first start (Welcome) keeps its own entrance.
 */
export function useWalletSetupCompletion(
    navigation: StackNavigationProp<WalletSetupParamList>,
    { openWallet = false }: { openWallet?: boolean } = {}
) {
    const root = navigation.getParent<StackNavigationProp<RootStackParamList>>();
    const state = root?.getState();
    const route = state?.routes[state.index];
    const preceding = state?.routes[state.index - 1];
    const nested = navigation.getState();
    // useRef keeps even a null initial capture: a later render cannot claim a new setup.
    const owner = useRef(
        route?.name === 'WalletSetup'
            ? {
                  key: route.key,
                  nestedKey: nested.routes[nested.index].key,
                  hubKey: preceding?.name === 'AddAccount' ? preceding.key : undefined,
                  entry: (route.params as RootStackParamList['WalletSetup'] | undefined)?.entry,
              }
            : null
    );
    const consumed = useRef(false);
    return (walletId?: string) => {
        const captured = owner.current;
        if (!root || !captured || consumed.current) return;
        const nested = navigation.getState();
        if (nested.routes[nested.index]?.key !== captured.nestedKey) return;
        const action = getAccountFlowCompletionAction(
            root.getState(),
            captured.key,
            captured.hubKey,
            captured.entry
        );
        if (!action) return;
        consumed.current = true;
        if (captured.entry === 'welcome') {
            // The finished flow IS the entrance (see completeWelcomeEntry):
            // this dispatch site retires Welcome exactly as the first-start
            // screen's own finish does. The write comes first; the action
            // then lands only if the success route still stands — leaving
            // during the write means the person already navigated, and a
            // stale pop must not fire under them.
            void completeWelcomeEntry().then(() => {
                const current = navigation.getState();
                if (current.routes[current.index]?.key !== captured.nestedKey) return;
                root.dispatch(action);
                if (openWallet) root.popTo('Main', { screen: 'Wallet' });
            });
            return;
        }
        if (walletId) {
            openAccountDetailsOverWallet(root, walletId);
            return;
        }
        root.dispatch(action);
        if (openWallet) root.popTo('Main', { screen: 'Wallet' });
    };
}
