/**
 * The Ask Savant dock, carried by the tab bar: one dock over the bar on every tab, outside the
 * pages, so it stays put while they switch under it. The page in view still says what it asks
 * about (`useSavantSubject`); a tab whose page says nothing asks as the tab does.
 *
 * It is a layer over the pages, from their top down to the bar, that takes no touch of its own
 * (`box-none`): only the field — or the folded glyph — does. Spanning the whole height keeps
 * the field inside its parent when it rides up to the keyboard, which Android needs for a touch
 * to reach it.
 *
 * Open or folded, Savant floats over the pages' foot and their content runs on behind it; every
 * page ends a gutter above it (`useSavantFootClearance`).
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { AskSavantBar } from '@/src/components/AskSavantBar';
import { useSavantSubjectOf, type SavantTab } from '@/src/components/savant/savant-dock-state';
import type { AskSavantScreen } from '@/src/lib/ask-savant';

/** What each tab asks about until its page says more. */
const TAB_SUBJECT: Record<SavantTab, AskSavantScreen> = {
    Metrics: 'metrics',
    Subnets: 'subnets',
    Swap: 'swap',
    Wallet: 'wallet',
    More: 'bittensor',
};

interface SavantDockProps {
    tab: SavantTab;
    /** The bar the dock stands on; nothing is drawn until it has been measured. */
    barHeight: number;
    /**
     * The bar has stepped aside (the sideways subnet table): the dock goes with it, out of
     * sight but still mounted, so a half-typed question is there when the bar comes back.
     */
    hidden: boolean;
}

export function SavantDock({ tab, barHeight, hidden }: SavantDockProps) {
    const subject = useSavantSubjectOf(tab);
    if (barHeight === 0) return null;
    return (
        <View
            pointerEvents="box-none"
            style={[styles.layer, { bottom: barHeight }, hidden && styles.hidden]}
        >
            <AskSavantBar
                screen={subject?.screen ?? TAB_SUBJECT[tab]}
                subnet={subject?.subnet ?? null}
                tab={tab}
                tabBarHeight={barHeight}
                hidden={hidden}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    layer: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        justifyContent: 'flex-end',
    },
    hidden: {
        display: 'none',
    },
});
