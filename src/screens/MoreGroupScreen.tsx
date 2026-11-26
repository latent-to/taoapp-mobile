/**
 * A group of More doors behind one door of the hub (Root), drawn as the flat list a Settings
 * page draws: the doors come from `src/more/tree.ts`, each opening as it opens from the hub.
 */
import { ScrollView, StyleSheet } from 'react-native';
import {
    useNavigation,
    useRoute,
    type NavigationProp,
    type RouteProp,
} from '@react-navigation/native';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { useSavantFootPadding } from '@/src/components/savant/savant-dock-state';
import { SettingsRow, SettingsSection } from '@/src/components/SettingsRow';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { MORE_GROUPS, visibleSections } from '@/src/more/tree';
import { openMoreTarget } from '@/src/more/open';
import { useSettingsContext } from '@/src/settings/SettingsPageSections';
import type { MoreStackParamList } from '@/src/navigation/MoreNavigator';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { spacing, useTheme } from '@/src/theme';

export function MoreGroupScreen() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const { params } = useRoute<RouteProp<MoreStackParamList, 'MoreGroup'>>();
    const { colors } = useTheme();
    // The Ask Savant dock floats over the foot of this page too.
    const footPadding = useSavantFootPadding(spacing.xl);
    const group = MORE_GROUPS[params.group];
    const rows = visibleSections([group], useSettingsContext())[0]?.rows ?? [];

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title={group.title}
                testID={`${group.id}-group-title`}
                onBack={() => navigation.goBack()}
            />
            <ScrollView
                contentContainerStyle={[styles.content, { paddingBottom: footPadding }]}
                showsVerticalScrollIndicator={false}
            >
                <SettingsSection>
                    {rows.map(row => (
                        <SettingsRow
                            key={row.id}
                            icon={row.icon}
                            title={row.title}
                            // Two lines, the 44 mark beside them, as every row that explains itself.
                            description={row.description}
                            trailing="chevron"
                            onPress={() => openMoreTarget(navigation, row.target)}
                            accessibilityLabel={row.title}
                            testID={row.testID}
                        />
                    ))}
                </SettingsSection>
            </ScrollView>
        </ScreenWrapper>
    );
}

// No palette reads — a static sheet.
const styles = StyleSheet.create({
    // No top padding: the header's own inset is the whole gap down to the first row.
    content: { paddingBottom: spacing.xl },
});
