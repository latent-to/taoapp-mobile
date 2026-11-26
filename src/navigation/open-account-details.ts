import type { StackNavigationProp } from '@react-navigation/stack';
import type { RootStackParamList } from './RootNavigator';

/**
 * How a flow that brought one account to this phone ends: that account's page, opened over the
 * wallet — back from it is the wallet, not the finished form. Every way of adding one account
 * ends here (a multisig, a proxy, a pure proxy, a created, imported, watched or Ledger account).
 */
export function openAccountDetailsOverWallet(
    navigation: Pick<StackNavigationProp<RootStackParamList>, 'popTo' | 'navigate'>,
    walletId: string
): void {
    navigation.popTo('Main', { screen: 'Wallet' });
    navigation.navigate('AccountDetails', { walletId });
}
