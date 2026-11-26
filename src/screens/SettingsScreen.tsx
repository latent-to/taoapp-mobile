/**
 * The Settings root: the tree's first page, a map rather than a control panel. Every row
 * opens a page, and the pages hold the settings.
 *
 * On a window with room for two panes the map stays on
 * the left and the chosen page stands on the right, with a stack of its own: a door on that
 * page opens the next page inside the pane. Folding the window hands the chosen page over to
 * the app's stack, and unfolding takes it back (`useListDetail`).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import {
    CommonActions,
    useIsFocused,
    useNavigation,
    useNavigationState,
    useRoute,
    type NavigationProp,
} from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { useSavantFootPadding } from '@/src/components/savant/savant-dock-state';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { PinnedHeaderBand } from '@/src/components/ui/PinnedHeaderBand';
import { TwoPane } from '@/src/components/ui/TwoPane';
import { useListDetail } from '@/src/hooks/useListDetail';
import { useTwoPane } from '@/src/hooks/useWindowLayout';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { closePaneRoute, pushPaneRoute } from '@/src/navigation/pane-route';
import { SettingsPageScreen } from '@/src/screens/SettingsPageScreen';
import { SettingsPageSections, useSettingsContext } from '@/src/settings/SettingsPageSections';
import { SettingsInPaneContext, SettingsPaneChoiceContext } from '@/src/settings/page-context';
import type { SettingsPageId } from '@/src/settings/schema';
import { mapDoors, paneChoice } from '@/src/settings/pane-choice';
import { SETTINGS_ROOT } from '@/src/settings/tree';
import { appLayout, spacing, useTheme } from '@/src/theme';

type PaneStackParamList = { SettingsPage: { page: SettingsPageId } };
const PaneStack = createStackNavigator<PaneStackParamList>();

// The page last chosen this session: the second pane opens on it again, if still shown.
let lastChosenPage: SettingsPageId | null = null;

export function SettingsScreen() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const focused = useIsFocused();
    const { colors } = useTheme();
    // The Ask Savant dock floats over the foot of this page too.
    const footPadding = useSavantFootPadding(spacing.xl);
    const twoPane = useTwoPane();
    const context = useSettingsContext();
    const doors = useMemo(() => mapDoors(SETTINGS_ROOT, context), [context]);
    const [chosenPage, setChosenPage] = useState<SettingsPageId | null>(() => lastChosenPage);
    const { chosen, shown: shownPage } = paneChoice(doors, chosenPage);
    // The pane's stack lives in this route's state, so remounting it would restore its old pages.
    // It is reset to the shown page instead: when another page is chosen, and when the pane comes
    // back after a fold (the cover showed only the chosen page). A reset that could not land yet
    // (the pane's stack not drawn) waits for it.
    const route = useRoute();
    const paneKey = useNavigationState(
        state => state.routes.find(r => r.key === route.key)?.state?.key
    );
    const paneShows = useRef(shownPage);
    const wasTwoPane = useRef(twoPane);
    const resetDue = useRef(false);
    useEffect(() => {
        if (twoPane && !wasTwoPane.current) resetDue.current = true;
        wasTwoPane.current = twoPane;
        if (paneShows.current !== shownPage) resetDue.current = true;
        if (!resetDue.current || !twoPane || !paneKey || !shownPage) return;
        navigation.dispatch({
            ...CommonActions.reset({
                index: 0,
                routes: [{ name: 'SettingsPage', params: { page: shownPage } }],
            }),
            target: paneKey,
        });
        paneShows.current = shownPage;
        resetDue.current = false;
    }, [twoPane, paneKey, shownPage, navigation]);
    const { opened } = useListDetail({
        twoPane,
        enabled: true,
        chosen,
        open: page => pushPaneRoute(navigation, focused, 'SettingsPage', { page }),
        close: closePaneRoute,
    });
    // A door chooses its page: beside the map it shows in the pane; on one pane it opens over
    // the map, and the second pane takes it back on an unfold.
    const choice = useMemo(
        () =>
            shownPage
                ? {
                      chosen: shownPage,
                      beside: twoPane,
                      choose: (page: SettingsPageId) => {
                          lastChosenPage = page;
                          setChosenPage(page);
                          if (!twoPane)
                              opened(pushPaneRoute(navigation, true, 'SettingsPage', { page }));
                      },
                  }
                : null,
        [shownPage, twoPane, opened, navigation]
    );

    const map = (
        <ScreenWrapper backgroundColor={colors.background.primary} paddingTop={0}>
            {/* Pinned, as Metrics and Subnets pin theirs: the list scrolls under the title. */}
            <PinnedHeaderBand>
                <ScreenHeader
                    title="Settings"
                    testID="SettingsTitle"
                    onBack={() => navigation.goBack()}
                />
            </PinnedHeaderBand>
            <ScrollView
                style={styles.scroll}
                contentContainerStyle={[styles.content, { paddingBottom: footPadding }]}
                showsVerticalScrollIndicator={false}
                // Sheets opened from these rows stay fiber-children of this
                // scroll, so with the default 'never' an open keyboard makes
                // this scroll STEAL sheet taps in the capture phase (and blur
                // the sheet's input on release) — the first tap on a sheet
                // button would only dismiss the keyboard.
                keyboardShouldPersistTaps="handled"
            >
                <SettingsPaneChoiceContext.Provider value={choice}>
                    <SettingsPageSections page={SETTINGS_ROOT} />
                </SettingsPaneChoiceContext.Provider>
            </ScrollView>
        </ScreenWrapper>
    );

    return (
        <TwoPane
            twoPane={twoPane && shownPage !== undefined}
            list={map}
            detail={
                shownPage ? (
                    <SettingsInPaneContext.Provider value>
                        <PaneStack.Navigator
                            screenOptions={{
                                headerShown: false,
                                cardStyle: { backgroundColor: colors.background.primary },
                            }}
                        >
                            <PaneStack.Screen
                                name="SettingsPage"
                                component={SettingsPageScreen}
                                initialParams={{ page: shownPage }}
                                getId={({ params }) => params.page}
                            />
                        </PaneStack.Navigator>
                    </SettingsInPaneContext.Provider>
                ) : null
            }
        />
    );
}

// No palette reads — a static sheet.
const styles = StyleSheet.create({
    // The scroll runs to the frame's edges and repays the gutter inside, so a chosen door's
    // selection fill (beside its page) shows its rounded ends instead of being clipped.
    scroll: { marginHorizontal: -appLayout.screenPadding },
    // The one title gap under the band's hairline, then the first section.
    content: {
        paddingTop: appLayout.titleGap,
        paddingHorizontal: appLayout.screenPadding,
    },
});
