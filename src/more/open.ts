import type { NavigationProp } from '@react-navigation/native';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import type { MoreRow } from '@/src/more/tree';

/**
 * Opens a More door, wherever it is opened from: the hub's own tile, or a place named in the
 * Ask Savant bar. A 'more' door is a page of the tab's own stack, opened over the hub as the
 * tile opens it; a 'group' door is the tab's page listing that group's doors; a 'root' door
 * is a screen of the root stack.
 */
export function openMoreTarget(
    navigation: NavigationProp<RootStackParamList>,
    target: MoreRow['target']
): void {
    // The branches read alike, but each navigate types against its own route's params.
    if (target.kind === 'more') {
        navigation.navigate('Main', {
            screen: 'More',
            params: { screen: target.route, initial: false },
        });
    } else if (target.kind === 'group') {
        navigation.navigate('Main', {
            screen: 'More',
            params: { screen: 'MoreGroup', params: { group: target.group }, initial: false },
        });
    } else if (target.route === 'IdentityEdit') navigation.navigate(target.route, target.params);
    else if (target.route === 'SettingsPage') navigation.navigate(target.route, target.params);
    else navigation.navigate(target.route);
}
