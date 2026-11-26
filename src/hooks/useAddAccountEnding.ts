import { useCallback, useState } from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { flowDoorsBelow, getAccountFlowCompletionAction } from '@/src/lib/account-flow-completion';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { openAccountDetailsOverWallet } from '@/src/navigation/open-account-details';

/**
 * How a page that adds or changes an account ends: back, or — opened from Add account — on the
 * account it brought (`walletId`), opened over the wallet as every way of adding one ends.
 * Without one, back past Add account and the pages it was opened through (Add Proxy, Find
 * accounts to act for), while Add account is still the one below them (captured once, on the
 * first render).
 */
export function useAddAccountEnding(fromAddAccount: boolean) {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
    const { key } = useRoute();
    const [hubKey] = useState(() => {
        const state = navigation.getState();
        const at = state.routes.findIndex(entry => entry.key === key);
        const preceding = state.routes[at - 1 - flowDoorsBelow(state.routes, at)];
        return preceding?.name === 'AddAccount' ? preceding.key : undefined;
    });
    return useCallback(
        (walletId?: string) => {
            if (!fromAddAccount) {
                navigation.goBack();
                return;
            }
            const action = getAccountFlowCompletionAction(navigation.getState(), key, hubKey);
            if (!action) return;
            if (walletId) openAccountDetailsOverWallet(navigation, walletId);
            else navigation.dispatch(action);
        },
        [fromAddAccount, navigation, key, hubKey]
    );
}
