/**
 * Adding one more account from inside the app (the accounts sheet, the
 * Accounts screen). The first-start list is its own screen — StartOptions —
 * so this one carries no onboarding branches.
 */
import { useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { AddAccountOptions } from '@/src/components/AddAccountOptions';
import { AddOptionsPage } from '@/src/components/AddOptionsPage';
import { navigateToAddDestination } from '@/src/navigation/add-account-destination';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';

export function AddAccountScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'AddAccount'>>();
    const { capabilities } = useNetwork();

    return (
        <AddOptionsPage title="Add account" testID="AddAccountTitle">
            <AddAccountOptions
                variant="add"
                advanced={offers(capabilities, 'routedSigning')}
                onNavigate={destination => navigateToAddDestination(navigation, destination)}
            />
        </AddOptionsPage>
    );
}
