import React from 'react';
import { useKeyboardShown } from '@/src/hooks/useKeyboardShown';
import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SavantScreen } from '@/src/screens/SavantScreen';

/**
 * Savant's own page, pushed over the tabs the way a subnet page is: the Ask Savant
 * bar sends its questions here, and back returns to wherever the question was asked.
 *
 * Nothing below the page keeps the chat clear of the home indicator, so this wrapper
 * owns the bottom: the safe inset while the keyboard is down, nothing while it is up,
 * when the chat's KeyboardAvoidingView (running with a zero tab-bar offset here) takes
 * the whole bottom itself.
 */
export function SavantChatScreen() {
    const navigation = useNavigation();
    const insets = useSafeAreaInsets();
    const keyboardShown = useKeyboardShown();

    return (
        <View
            style={[
                styles.container,
                // Only the safe inset: the chat's own dock already keeps the field a
                // gutter's width off its bottom edge, so adding more here would push
                // the docked field higher than its sides.
                { paddingBottom: keyboardShown ? 0 : insets.bottom },
            ]}
        >
            <SavantScreen onNavigateBack={() => navigation.goBack()} />
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
});
