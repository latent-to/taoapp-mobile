/**
 * The actions of a full screen, pinned under its content: placed after the
 * ScrollView, so the content scrolls behind nothing and the actions stay in reach. Transparent —
 * the screen's ground shows through, with no seam when the keyboard lifts it. Above the home
 * indicator by its inset (at least the plain step); on the plain gutter while the keyboard,
 * which covers the indicator, is up. `framed` adds the screen's gutter where the screen draws
 * its own frame. With nothing in it, it still keeps the content clear of the home indicator. Sheets keep `BottomModal`'s footer; absolute bars `footerSafeBottom`.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeyboardShown } from '@/src/hooks/useKeyboardShown';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { spacing, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function ScreenFooter({
    children,
    framed = false,
    testID,
}: {
    children: React.ReactNode;
    /** The screen draws its own frame (no `ScreenWrapper` gutter): the footer takes it. */
    framed?: boolean;
    testID?: string;
}) {
    const layout = useModeLayout();
    const s = styles(layout);
    const insets = useSafeAreaInsets();
    const keyboardShown = useKeyboardShown();
    return (
        <View
            style={[
                s.footer,
                // Empty, it keeps only the step over the home indicator, no band above it.
                React.Children.toArray(children).length > 0 && s.filled,
                framed && s.framed,
                {
                    paddingBottom: keyboardShown
                        ? layout.screenPadding
                        : Math.max(insets.bottom, spacing.md),
                },
            ]}
            testID={testID}
        >
            {children}
        </View>
    );
}

const styles = memoStyles((layout: ModeLayout) =>
    StyleSheet.create({
        footer: { gap: spacing.sm },
        filled: { paddingTop: spacing.base },
        framed: { paddingHorizontal: layout.screenPadding },
    })
);
