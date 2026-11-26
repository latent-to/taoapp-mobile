/**
 * Add Proxy: the ways to a proxy or a pure proxy, as the extension's own Add Proxy page lists
 * them — create one, or import one that exists on chain. Opened from Add account → Advanced.
 */
import { useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { AddAccountOptions } from '@/src/components/AddAccountOptions';
import { AddOptionsPage } from '@/src/components/AddOptionsPage';
import { navigateToAddDestination } from '@/src/navigation/add-account-destination';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';

export function AddProxyScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'AddProxy'>>();

    return (
        <AddOptionsPage title="Add Proxy" testID="AddProxyTitle">
            <AddAccountOptions
                variant="proxy"
                onNavigate={destination => navigateToAddDestination(navigation, destination)}
            />
        </AddOptionsPage>
    );
}
