/**
 * The More tab's own stack: the hub, a group of its doors behind one door (Root), and
 * Settings behind it. Settings lives inside
 * the tab rather than in the root stack because its docked search bar reads the tab
 * bar's height — outside a tab navigator that read throws — and because the tab bar
 * belongs under Settings exactly as it always has.
 */
import React from 'react';
import { createStackNavigator } from '@react-navigation/stack';
import { MoreGroupScreen } from '@/src/screens/MoreGroupScreen';
import { MoreScreen } from '@/src/screens/MoreScreen';
import { SettingsScreen } from '@/src/screens/SettingsScreen';
import { useTheme } from '@/src/theme';
import type { MoreGroupId } from '@/src/more/tree';

export type MoreStackParamList = {
    MoreHome: undefined;
    MoreGroup: { group: MoreGroupId };
    Settings: undefined;
};

const Stack = createStackNavigator<MoreStackParamList>();

export function MoreNavigator() {
    const { colors } = useTheme();
    return (
        <Stack.Navigator
            screenOptions={{
                headerShown: false,
                cardStyle: { backgroundColor: colors.background.primary },
            }}
        >
            <Stack.Screen name="MoreHome" component={MoreScreen} />
            <Stack.Screen name="MoreGroup" component={MoreGroupScreen} />
            <Stack.Screen name="Settings" component={SettingsScreen} />
        </Stack.Navigator>
    );
}
