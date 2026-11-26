/**
 * The Ask Savant dock belongs to the tab bar, not to a page: one dock rides over the bar on
 * every tab and stays put while the pages switch under it. What it asks about still comes from
 * the page in view — this module carries that, and decides whether the dock shows at all.
 *
 * - `useSavantShown`: the network offers Savant and Settings leaves the bar on.
 * - `useModeTabBarStyle`: the bar, seamed while the dock rides over it.
 * - `useSavantFootClearance`, `useSavantFootPadding`: the room a page leaves under its foot for
 *   Savant floating over it, folded or open.
 * - `useSavantSubject`: a page that knows more than its tab says (the wallet without an account,
 *   the subnet a wallet or a swap is about) hands it to the dock, and it stays said while the
 *   tabs live — through the pause of a left tab too (`forgetSavantSubjects`).
 * - `useSavantSubjectOf`: the dock reads what the tab in view handed over, if anything.
 *
 * Light on purpose: pages and the navigator read it without loading the dock itself.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { DOCK_ROW_STEP } from '@/src/components/docked-row';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useAppWindowLayout } from '@/src/hooks/useWindowLayout';
import {
    askSavantBarStore,
    askSavantStyleStore,
    type AskSavantScreen,
    type AskSavantSubnet,
} from '@/src/lib/ask-savant';
import { usePreference } from '@/src/lib/preference-store';
import type { ModeTabParamList } from '@/src/navigation/ModeTabNavigator';
import { modeTabBarStyles } from '@/src/navigation/tab-bar-styles';
import { componentSizes, useTheme } from '@/src/theme';
import { columnSides } from '@/src/theme/window-layout';

/** A tab of the bar, by its name. */
export type SavantTab = keyof ModeTabParamList;

/** Whether the dock shows: Savant is there to ask, and the bar is on. */
export function useSavantShown(): boolean {
    const { capabilities } = useNetwork();
    const enabled = usePreference(askSavantBarStore);
    return offers(capabilities, 'savant') && enabled;
}

/**
 * The bar as it is drawn now: seamed while the dock rides over it — the dock's seam draws the
 * bar's edge at the field's waist — and plain otherwise. Every place that sets the bar's style
 * reads it here, so a screen that hides the bar puts back the one in use.
 */
export function useModeTabBarStyle() {
    const { colors } = useTheme();
    const shown = useSavantShown();
    // The app's bar, whatever pane asks for it.
    const { columnInset } = useAppWindowLayout();
    const styles = modeTabBarStyles(colors);
    const bar = shown ? styles.seamedBar : styles.bar;
    // The items share the column, not the window; the bar's ground still runs edge to edge. On
    // a phone the column's inset is its side safe area alone: the items stand clear of a Duo's
    // rail and centre on the page above, not on the window (the library pads both sides with
    // the larger inset). An upright phone has none and keeps the bar as it is.
    const { left, right } = columnInset;
    // Stable across renders, so a bar option written from an effect stays put.
    return useMemo(
        () => (left === 0 && right === 0 ? bar : [bar, columnSides({ left, right })]),
        [bar, left, right]
    );
}

/** How far above the pages' foot the folded glyph reaches: its disc, centred in its touch target. */
const GLYPH_REACH = (componentSizes.touchTarget + componentSizes.savantDisc) / 2;
/** How far the open field reaches: the field, a touch target tall, on the row's step below it. */
const FIELD_REACH = DOCK_ROW_STEP.below + componentSizes.touchTarget;

/**
 * The room a page leaves under its foot — its last row, or the swap's keys: the content gutter,
 * plus the reach of Savant floating over the page, folded or open — so what the page ends with
 * stands exactly a gutter above it, not underneath it. One reading for every page the bar runs
 * under, so the foot cannot drift page by page.
 */
export function useSavantFootClearance(): number {
    const layout = useModeLayout();
    const shown = useSavantShown();
    const open = usePreference(askSavantStyleStore) === 'field';
    return layout.screenPadding + (shown ? (open ? FIELD_REACH : GLYPH_REACH) : 0);
}

/**
 * The room under a list's last row for a page whose own foot is `rest`: at least the room
 * Savant floating over it needs (`useSavantFootClearance`), so a row never ends under it.
 * `docked` is false while the page has put the bar aside (the sideways subnet table): the
 * dock is gone with it, and the page ends at its own foot.
 */
export function useSavantFootPadding(rest: number, docked = true): number {
    const clearance = useSavantFootClearance();
    return docked ? Math.max(rest, clearance) : rest;
}

export interface SavantSubject {
    /** Its placeholder and ready questions. */
    readonly screen: AskSavantScreen;
    /** The subnet the page is about, when it is about one. */
    readonly subnet: AskSavantSubnet | null;
}

let subjects: ReadonlyMap<SavantTab, SavantSubject> = new Map();
const listeners = new Set<() => void>();

function publish(tab: SavantTab, subject: SavantSubject | null) {
    const next = new Map(subjects);
    if (subject) next.set(tab, subject);
    else next.delete(tab);
    subjects = next;
    listeners.forEach(listener => listener());
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

const getSubjects = () => subjects;

/**
 * Hands the dock what this page is about, under its tab's name. Nothing takes it back as the
 * page's effects go: a left tab is paused, not unmounted (`TabActivity`), and a pause takes the
 * effects off a page that is still about the same thing — the tab comes back asking what it
 * asked. A tab's page lives as long as the tabs do, and they take it all back as they go.
 */
export function useSavantSubject(
    tab: SavantTab,
    screen: AskSavantScreen,
    subnet: AskSavantSubnet | null
) {
    useEffect(() => {
        publish(tab, { screen, subnet });
    }, [tab, screen, subnet]);
}

/** The tab navigator is gone, and its pages with it: no tab says anything any longer. */
export function forgetSavantSubjects(): void {
    if (subjects.size === 0) return;
    subjects = new Map();
    listeners.forEach(listener => listener());
}

/** What the page under this tab handed over, or nothing when it has not. */
export function useSavantSubjectOf(tab: SavantTab): SavantSubject | undefined {
    return useSyncExternalStore(subscribe, getSubjects, getSubjects).get(tab);
}
