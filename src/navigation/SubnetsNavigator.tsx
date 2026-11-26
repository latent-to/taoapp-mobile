import React from 'react';
import { createStackNavigator } from '@react-navigation/stack';
import { SubnetsScreen } from '@/src/screens/SubnetsScreen';
import { useTheme } from '@/src/theme';

export type SubnetsStackParamList = {
    SubnetsList: undefined;
};

const Stack = createStackNavigator<SubnetsStackParamList>();

export function SubnetsNavigator() {
    const { colors } = useTheme();
    return (
        <Stack.Navigator
            screenOptions={{
                headerShown: false,
                cardStyle: { backgroundColor: colors.background.primary },
            }}
        >
            <Stack.Screen name="SubnetsList" component={SubnetsScreen} />
        </Stack.Navigator>
    );
}
