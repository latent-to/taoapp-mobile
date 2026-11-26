/**
 * A page of the Settings tree, pushed over the tabs: its title held above the list, as
 * every Settings page holds it, and its sections drawn from the tree.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, type ScrollViewInstance } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ActionSearchHeader } from '@/src/components/ui/ActionSearchHeader';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { SettingsPageSections, useSettingsContext } from '@/src/settings/SettingsPageSections';
import { isShown } from '@/src/settings/schema';
import {
    SettingsArrivalContext,
    SettingsInPaneContext,
    SettingsItemFilterContext,
    SettingsScrollContext,
    matchesItemFilter,
} from '@/src/settings/page-context';
import { PinnedHeaderBand } from '@/src/components/ui/PinnedHeaderBand';
import { useSavantFootPadding } from '@/src/components/savant/savant-dock-state';
import { SETTINGS_PAGES } from '@/src/settings/tree';
import { spacing, useTheme } from '@/src/theme';

export function SettingsPageScreen() {
    const navigation = useNavigation();
    const { params } = useRoute<RouteProp<RootStackParamList, 'SettingsPage'>>();
    const { colors } = useTheme();
    const page = SETTINGS_PAGES[params.page];
    const scrollRef = useRef<ScrollViewInstance>(null);
    const [query, setQuery] = useState('');
    const context = useSettingsContext();
    const shown = isShown(page, context);
    // In the second pane beside the Settings list: the title stands in the list's band, the
    // foot clears the Savant dock, and the pane's first page has nowhere to go back to.
    const inPane = useContext(SettingsInPaneContext);
    const footPadding = useSavantFootPadding(spacing.xl, inPane);
    const canGoBack = navigation.getState()?.index !== 0;
    const onBack = canGoBack ? () => navigation.goBack() : undefined;
    // Not yet spent: the page opens on its chosen row once.
    const arrival = useRef(false);
    const filter = page.search ? query : '';
    const searching = filter.trim() !== '';
    const matchCount = searching
        ? page.sections
              .filter(section => isShown(section, context))
              .reduce(
                  (count, section) =>
                      count +
                      section.items.filter(
                          item => isShown(item, context) && matchesItemFilter(item, filter)
                      ).length,
                  0
              )
        : 0;
    const nothingMatches = searching && matchCount === 0;
    const noun = page.search?.noun ?? 'settings';
    // VoiceOver hears what the typing found once it pauses: a live region alone is
    // Android's, and iOS would stay silent.
    const found = matchCount === 0 ? `No ${noun} match “${filter.trim()}”` : `${matchCount} found`;
    useEffect(() => {
        if (!searching) return;
        const timer = setTimeout(() => {
            AccessibilityInfo.announceForAccessibility(found);
        }, 600);
        return () => clearTimeout(timer);
    }, [searching, found]);
    // A filtered list starts at its top: the offset the full list was scrolled to would
    // otherwise leave a single result, or the empty line, above the view.
    const changeQuery = (next: string) => {
        setQuery(next);
        scrollRef.current?.scrollTo({ y: 0, animated: false });
    };
    // A page the network no longer has (MEV Shield after a switch) is left, not shown empty.
    useEffect(() => {
        if (!shown && canGoBack) navigation.goBack();
    }, [shown, canGoBack, navigation]);

    const header = page.search ? (
        <ActionSearchHeader
            title={page.title}
            placeholder={page.search.placeholder}
            query={query}
            onQueryChange={changeQuery}
            actions={[]}
            onBack={onBack}
            searchTestID={`${params.page}SearchInput`}
            clearTestID={`${params.page}ClearSearch`}
        />
    ) : (
        <ScreenHeader
            title={page.title}
            testID={`${params.page}Title`}
            onBack={onBack}
            help={page.help}
        />
    );

    return (
        <ScreenWrapper
            backgroundColor={colors.background.primary}
            paddingTop={inPane ? 0 : undefined}
        >
            {inPane ? <PinnedHeaderBand>{header}</PinnedHeaderBand> : header}
            <SettingsScrollContext.Provider value={scrollRef}>
                <SettingsArrivalContext.Provider value={arrival}>
                    <SettingsItemFilterContext.Provider value={filter}>
                        <ScrollView
                            ref={scrollRef}
                            contentContainerStyle={[
                                { paddingBottom: footPadding },
                                nothingMatches && styles.grow,
                            ]}
                            showsVerticalScrollIndicator={false}
                            keyboardShouldPersistTaps="handled"
                        >
                            {nothingMatches ? (
                                <PageMessage text={`No ${noun} match “${filter.trim()}”`} />
                            ) : (
                                <SettingsPageSections page={page} />
                            )}
                        </ScrollView>
                    </SettingsItemFilterContext.Provider>
                </SettingsArrivalContext.Provider>
            </SettingsScrollContext.Provider>
        </ScreenWrapper>
    );
}

// No palette reads — a static sheet.
const styles = StyleSheet.create({
    grow: { flexGrow: 1 },
});
