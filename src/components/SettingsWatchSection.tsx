/**
 * The Apple Watch rows of the Notifications screen.
 *
 * With a watch paired this is a switch — whether the portfolio shows on the wrist — with
 * the sync state as its line. Without one there is nothing to switch, so it is not drawn
 * as a row at all: one sentence says so, and the `(?)` says what a watch would show.
 */
import { useEffect } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { SettingsRow } from '@/src/components/SettingsRow';
import { Divider } from '@/src/components/ui/Divider';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { useWatchSync } from '@/src/contexts/WatchSyncContext';
import { getWatchSyncStatusText } from '@/src/lib/watch-sync-status';
import { listRowHeight, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function SettingsWatchSection() {
    const { colors } = useTheme();
    const sync = useWatchSync();
    const s = styles(colors);

    // The context reads the session status once at app start, when WCSession may still be
    // activating — so a paired watch could read "No watch paired" here until the next
    // publish. Opening the screen asks the session again.
    const { refreshStatus } = sync;
    useEffect(() => {
        void refreshStatus();
    }, [refreshStatus]);

    const changeVisibility = (next: boolean) => {
        if (!next) {
            void sync.setShowPortfolio(false).then(saved => {
                if (!saved)
                    Alert.alert('Setting not saved', 'Your previous setting is still active.');
            });
            return;
        }
        Alert.alert(
            'Show portfolio on Watch?',
            'Your portfolio and each account shown in it — its name, icon and balances — may remain visible on your watch while TAOApp is locked on iPhone.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Show portfolio',
                    onPress: () => {
                        void sync.setShowPortfolio(true).then(saved => {
                            if (!saved) {
                                Alert.alert(
                                    'Setting not saved',
                                    'Portfolio values remain hidden on the watch.'
                                );
                            }
                        });
                    },
                },
            ]
        );
    };

    if (sync.status?.isPaired !== true) {
        return (
            <View style={s.state}>
                <Text style={s.stateText}>
                    {sync.status === null ? 'Looking for a watch…' : 'No Apple Watch paired'}
                </Text>
                <HelpHint topic="apple-watch" />
            </View>
        );
    }

    return (
        <>
            <SettingsRow
                testID="apple-watch-portfolio-toggle"
                title="Show portfolio on Watch"
                help="apple-watch"
                description={getWatchSyncStatusText(sync.status)}
                trailing="switch"
                value={sync.showPortfolio}
                // Until the stored preference has hydrated the switch shows the default,
                // and a tap here would race the hydrate and desync control and storage.
                busy={!sync.isPreferenceHydrated}
                onPress={() => changeVisibility(!sync.showPortfolio)}
                accessibilityLabel="Show portfolio on Watch"
            />
            {sync.status.hasContentPending === true && (
                <>
                    <Divider />
                    <SettingsRow
                        testID="apple-watch-sync-now"
                        title="Sync now"
                        onPress={() => void sync.syncNow()}
                        accessibilityLabel="Sync now"
                    />
                </>
            )}
        </>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // A sentence, not a row: the list's height so the page keeps its rhythm, and no
        // mark, switch or chevron that would promise a tap.
        state: {
            minHeight: listRowHeight,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.sm,
        },
        stateText: { ...textStyles(colors).caption, flexShrink: 1 },
    })
);
