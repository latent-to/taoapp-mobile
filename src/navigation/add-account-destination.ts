import type { StackNavigationProp } from '@react-navigation/stack';
import type { AddAccountDestination } from '@/src/components/AddAccountOptions';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';

/** Opens a destination from Add account, Add Proxy or Add Multisig, each with its params. */
export function navigateToAddDestination(
    navigation: StackNavigationProp<RootStackParamList>,
    destination: AddAccountDestination
): void {
    switch (destination.name) {
        case 'WalletSetup':
            return navigation.navigate('WalletSetup', destination.params);
        case 'AccountOperation':
            return navigation.navigate('AccountOperation', destination.params);
        case 'ActAsAccount':
            return navigation.navigate('ActAsAccount', destination.params);
        case 'PureAddExisting':
            return navigation.navigate('PureAddExisting', destination.params);
        case 'FindAccountsToActFor':
            return navigation.navigate('FindAccountsToActFor', destination.params);
        case 'AddProxy':
            return navigation.navigate('AddProxy');
        case 'AddMultisig':
            return navigation.navigate('AddMultisig');
        case 'MultisigCreate':
            return navigation.navigate('MultisigCreate');
        case 'MultisigImport':
            return navigation.navigate('MultisigImport');
    }
}
