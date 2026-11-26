/**
 * The page a two-pane screen pushes when its second pane folds away, and takes back when the
 * pane returns (`useListDetail`). One place for both moves,
 * so every list-detail screen pushes and pops by the same rule.
 *
 * - Pushed only while the screen itself is in front: a page that covers it (a subnet Savant or
 *   a notification opened, Activity) is never replaced or covered.
 * - Always a stack push, never `navigate`: navigate would reuse a route of the same name
 *   already on top and later pop it.
 * - The route carries a token (`fromPane`), which is also its id (RootNavigator), so nothing
 *   navigated to later takes it over. On the way back it goes with whatever was opened over it
 *   while folded: the pane shows the chosen item again, and no full page stays over the panes.
 */
import { StackActions, type NavigationProp } from '@react-navigation/native';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { navigationRef } from '@/src/navigation/navigationRef';

/** The routes a pane can hand over to the stack, with their params less the token. */
type PaneRoutes = {
    SubnetDetail: Omit<RootStackParamList['SubnetDetail'], 'fromPane'>;
    SettingsPage: Omit<RootStackParamList['SettingsPage'], 'fromPane'>;
};

export function pushPaneRoute<K extends keyof PaneRoutes>(
    navigation: Pick<NavigationProp<RootStackParamList>, 'dispatch'>,
    inFront: boolean,
    name: K,
    params: PaneRoutes[K]
): string | null {
    if (!inFront) return null;
    const token = `pane-${name}-${Date.now()}`;
    navigation.dispatch(StackActions.push(name, { ...params, fromPane: token }));
    return token;
}

export function closePaneRoute(token: string): void {
    if (!navigationRef.isReady()) return;
    const root = navigationRef.getRootState();
    if (!root) return;
    const at = root.routes.findIndex(
        route => (route.params as { fromPane?: string } | undefined)?.fromPane === token
    );
    if (at < 0 || at > root.index) return;
    navigationRef.dispatch(StackActions.pop(root.index - at + 1));
}
