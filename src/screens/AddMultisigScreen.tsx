/**
 * Add Multisig: the ways to a multisig, as the extension's own Add Multisig page lists them —
 * create one, or import the setup a co-signer shared. Opened from Add account → Advanced.
 */
import { useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { AddAccountOptions } from '@/src/components/AddAccountOptions';
import { AddOptionsPage } from '@/src/components/AddOptionsPage';
import { navigateToAddDestination } from '@/src/navigation/add-account-destination';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';

export function AddMultisigScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'AddMultisig'>>();

    return (
        <AddOptionsPage title="Add Multisig" testID="AddMultisigTitle">
            <AddAccountOptions
                variant="multisig"
                onNavigate={destination => navigateToAddDestination(navigation, destination)}
            />
        </AddOptionsPage>
    );
}
