/**
 * What the one sheet host draws: every open `BottomModal`, in the order the sheets opened.
 *
 * A sheet is declared where it belongs — inside the screen that owns it — but drawn in the app's
 * own window by `SheetHost`, above the tabs and every stack card. Each `BottomModal` hands its
 * sheet here from a layout effect, together with the screen's navigation, and the host reads it
 * with `useSyncExternalStore`: the host re-renders before the frame is painted, so what a sheet
 * shows never trails the screen that declared it. A sheet is here only while open or sliding
 * away: a closed one costs the host nothing.
 */
import type { ReactElement } from 'react';
import type { NavigationProp, ParamListBase, Route } from '@react-navigation/native';

export interface HostedSheet {
    readonly id: string;
    /** When the sheet last opened: later is drawn higher. */
    readonly order: number;
    /** Whether its screen holds it open; a closed one stays only while it slides away. */
    readonly visible: boolean;
    /**
     * Whether its screen has the focus. A sheet is drawn only while its screen is: one that
     * refuses to close when the app moves elsewhere waits, hidden, for its screen to come back,
     * and never covers the page the app moved to.
     */
    readonly shown: boolean;
    /**
     * The tab whose screen declared it, if any. That tab is not paused while it holds a sheet:
     * a pause stops the screen's effects, and the sheet would be taken off and lose what it holds.
     */
    readonly tab: string | undefined;
    readonly element: ReactElement;
    /** The declaring screen's navigation and route, given back to the content in the host. */
    readonly navigation: NavigationProp<ParamListBase> | undefined;
    readonly route: Route<string> | undefined;
}

let sheets: readonly HostedSheet[] = [];
let lastOrder = 0;
const listeners = new Set<() => void>();

function publish(next: readonly HostedSheet[]): void {
    sheets = next;
    for (const listener of listeners) listener();
}

/** The order of a sheet opening now: above every sheet opened before it. */
export function nextSheetOrder(): number {
    lastOrder += 1;
    return lastOrder;
}

/** Puts the sheet in the host, or replaces what it drew; the others keep their identity. */
export function hostSheet(sheet: HostedSheet): void {
    const rest = sheets.filter(entry => entry.id !== sheet.id);
    publish([...rest, sheet].sort((a, b) => a.order - b.order));
}

export function isSheetHosted(id: string): boolean {
    return sheets.some(entry => entry.id === id);
}

/** Whether a screen of this tab has a sheet in the host: open, hidden with its screen, or leaving. */
export function tabHoldsSheet(tab: string): boolean {
    return sheets.some(entry => entry.tab === tab);
}

/** A sheet that has slid away leaves the host — unless its screen opened it again meanwhile. */
export function releaseClosedSheet(id: string): void {
    const entry = sheets.find(sheet => sheet.id === id);
    if (entry && !entry.visible) unhostSheet(id);
}

export function unhostSheet(id: string): void {
    if (!sheets.some(entry => entry.id === id)) return;
    publish(sheets.filter(entry => entry.id !== id));
}

export function subscribeHostedSheets(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function getHostedSheets(): readonly HostedSheet[] {
    return sheets;
}
