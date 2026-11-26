/**
 * The one place bottom sheets are drawn: in the app's own window, above the tabs and every
 * stack card, below what the app draws over everything (the network switch, the launch
 * reveal, App Lock).
 *
 * Each `BottomModal` stays declared inside the screen that owns it and hands its sheet to
 * `sheet-stack`; this host draws them in the order they opened. A sheet drawn here is not a
 * native window of its own, so everything a window used to do is done here instead:
 *
 * - the content keeps the declaring screen's navigation (`useNavigation`, `useRoute`;
 *   `useIsFocused` follows the screen's focus events);
 * - what lies beneath the top sheet — the app, a sheet still leaving — is hidden from
 *   VoiceOver and TalkBack (`SheetCoveredApp`, `SheetLayerContext`);
 * - Android's back goes to the top sheet, once a help panel over everything has closed.
 */
import React, { createContext, memo, useEffect, useRef, useSyncExternalStore } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { NavigationContext, NavigationRouteContext } from '@react-navigation/native';
import { useHelp } from '@/src/contexts/HelpContext';
import { getHostedSheets, subscribeHostedSheets, type HostedSheet } from '@/src/lib/sheet-stack';
import { getPresentSheets, subscribeSheets, type PresentSheet } from '@/src/lib/sheet-presence';

/** Whether another sheet lies over this one: it is then out of reach for a screen reader. */
export const SheetLayerContext = createContext({ covered: false });

const COVERED = { covered: true };
const ON_TOP = { covered: false };

/**
 * The open sheets that are on screen: every open one but those hidden with a screen that has
 * lost the focus. Only these take Android's back and hide the app from a screen reader; a
 * hidden one still counts as open (`sheet-presence`), so nothing opens a second sheet over it.
 */
export function sheetsOnScreen(
    hosted: readonly HostedSheet[],
    present: readonly PresentSheet[]
): readonly PresentSheet[] {
    return present.filter(sheet => hosted.some(entry => entry.id === sheet.id && entry.shown));
}

/** The sheet on screen that was opened last, by the order the host draws them in. */
export function topPresentSheet(
    hosted: readonly HostedSheet[],
    present: readonly PresentSheet[]
): PresentSheet | undefined {
    for (let index = hosted.length - 1; index >= 0; index -= 1) {
        const sheet = present.find(entry => entry.id === hosted[index].id);
        if (sheet) return sheet;
    }
    return undefined;
}

const Hosted = memo(function Hosted({ sheet, covered }: { sheet: HostedSheet; covered: boolean }) {
    return (
        // Always this one view around the sheet, so hiding it keeps everything the sheet holds.
        <View style={sheet.shown ? StyleSheet.absoluteFill : styles.away} pointerEvents="box-none">
            <NavigationContext.Provider value={sheet.navigation}>
                <NavigationRouteContext.Provider value={sheet.route}>
                    <SheetLayerContext.Provider value={covered ? COVERED : ON_TOP}>
                        {sheet.element}
                    </SheetLayerContext.Provider>
                </NavigationRouteContext.Provider>
            </NavigationContext.Provider>
        </View>
    );
});

export function SheetHost() {
    const hosted = useSyncExternalStore(subscribeHostedSheets, getHostedSheets, getHostedSheets);
    const present = useSyncExternalStore(subscribeSheets, getPresentSheets, getPresentSheets);
    const onScreen = sheetsOnScreen(hosted, present);
    const top = topPresentSheet(hosted, onScreen);
    const topRef = useRef(top);
    topRef.current = top;
    const help = useHelp();
    const anyShown = onScreen.length > 0;

    // One listener for as long as any sheet is up, never re-registered on a render: Android
    // calls the newest listener first, and a sheet re-registering would jump ahead of a help
    // panel opened over it. The handler always reads the sheet on top now.
    useEffect(() => {
        if (!anyShown) return;
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            if (help.closeIfOpen()) return true;
            topRef.current?.back();
            return true;
        });
        return () => subscription.remove();
    }, [anyShown, help]);

    return (
        // Its own view, never flattened away: the sheets stay one group, apart from the overlays
        // the app draws over everything; a sheet under another hides itself (`covered`).
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none" collapsable={false}>
            {hosted.map(sheet => (
                <Hosted key={sheet.id} sheet={sheet} covered={sheet.id !== top?.id} />
            ))}
        </View>
    );
}

/** The app beneath the sheets: out of a screen reader's reach while any sheet is on screen. */
export function SheetCoveredApp({ children }: { children: React.ReactNode }) {
    const hosted = useSyncExternalStore(subscribeHostedSheets, getHostedSheets, getHostedSheets);
    const present = useSyncExternalStore(subscribeSheets, getPresentSheets, getPresentSheets);
    const covered = sheetsOnScreen(hosted, present).length > 0;
    return (
        <View
            style={styles.app}
            accessibilityElementsHidden={covered}
            importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
        >
            {children}
        </View>
    );
}

const styles = StyleSheet.create({
    app: { flex: 1 },
    // A sheet whose screen has lost the focus: not drawn, still mounted.
    away: { display: 'none' },
});
