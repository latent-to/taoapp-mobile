/**
 * A left tab is paused, not frozen: half a second after the leave the tab's Activity turns
 * hidden — long enough for the leave's own effects (the swap's visit reset, a field's blur) to
 * land — and coming back within the wait cancels it. Left by a switch, the half second counts
 * from the tabs coming to rest (`tab-switch.ts`), whichever of the leave and the movement's
 * start is told first. The pause is keyed on the tab the navigator
 * stands on, so a page pushed over the whole bar hides nothing.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
/** The tab navigator's state, as useNavigationState selectors read it. */
let mockState: { index: number; routes: { key: string }[] };

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    View: 'View',
}));
jest.mock('@react-navigation/native', () => ({
    useNavigationState: (selector: (state: unknown) => unknown) => selector(mockState),
}));

import { Activity } from 'react';
import { SheetTabContext, TabActivity, TAB_HIDE_DELAY_MS } from '../TabActivity';
import { forgetTabSwitches, tabSwitchListeners } from '../tab-switch';
import { getHostedSheets, hostSheet, unhostSheet } from '@/src/lib/sheet-stack';

const render = (routeKey: string) =>
    mockHarness.render(() => TabActivity({ routeKey, children: 'tab-content' }));
const mode = () => mockHarness.output.props.mode;

beforeEach(() => {
    jest.useFakeTimers();
    mockHarness = new ReactHookHarness();
    mockState = { index: 0, routes: [{ key: 'Wallet-1' }, { key: 'Swap-1' }] };
});
afterEach(() => {
    mockHarness.unmount();
    forgetTabSwitches();
    getHostedSheets().forEach(sheet => unhostSheet(sheet.id));
    jest.useRealTimers();
});

/** A sheet a screen of `tab` holds in the app's host. */
const holdSheet = (tab: string) =>
    hostSheet({
        id: `sheet-of-${tab}`,
        order: 1,
        visible: true,
        shown: false,
        tab,
        element: null as any,
        navigation: undefined,
        route: undefined,
    });

it('pauses a left tab only after the leave has settled, through one contents handle', () => {
    render('Wallet-1');
    expect(mockHarness.output.type).toBe(Activity);
    expect(mode()).toBe('visible');
    // The handle React hides is a single host view that takes no part in layout.
    const handle = mockHarness.output.props.children;
    expect(handle.type).toBe('View');
    expect(handle.props.style.display).toBe('contents');
    // The screens under it know their tab, for the sheets they declare.
    expect(handle.props.children.type).toBe(SheetTabContext.Provider);
    expect(handle.props.children.props).toEqual({ value: 'Wallet-1', children: 'tab-content' });

    // The user moves to another tab: the left one keeps rendering through the wait…
    mockState = { ...mockState, index: 1 };
    render('Wallet-1');
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS - 1);
    mockHarness.render();
    expect(mode()).toBe('visible');
    // …and pauses once it is over.
    jest.advanceTimersByTime(1);
    mockHarness.render();
    expect(mode()).toBe('hidden');
});

it('counts the wait from the tabs coming to rest, however long the movement took', () => {
    // As the navigator tells it: the tab hears it is left, then the movement starts.
    mockState = { ...mockState, index: 1 };
    render('Wallet-1');
    tabSwitchListeners.transitionStart();
    // A movement held up — a first visit's mount — outlasts the half second: the tab left is
    // still being carried away, and what its leave resets has not been set off yet.
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS * 2);
    mockHarness.render();
    expect(mode()).toBe('visible');
    tabSwitchListeners.transitionEnd();
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS - 1);
    mockHarness.render();
    expect(mode()).toBe('visible');
    jest.advanceTimersByTime(1);
    mockHarness.render();
    expect(mode()).toBe('hidden');
});

it('counts the wait from the rest when the movement started before the leave was seen', () => {
    // The other order: the movement's start is told first, and only then does the tab hear
    // it is left. It is still being carried away, however long that takes.
    tabSwitchListeners.transitionStart();
    mockState = { ...mockState, index: 1 };
    render('Wallet-1');
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS * 2);
    mockHarness.render();
    expect(mode()).toBe('visible');
    tabSwitchListeners.transitionEnd();
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS - 1);
    mockHarness.render();
    expect(mode()).toBe('visible');
    jest.advanceTimersByTime(1);
    mockHarness.render();
    expect(mode()).toBe('hidden');
});

it('waits through a second switch that cuts the first short', () => {
    // Wallet → Swap, then on to another tab before the first movement has ended: the first
    // is told as ended only after the second has started, and the tabs are not at rest yet.
    mockState = { ...mockState, index: 1 };
    render('Wallet-1');
    tabSwitchListeners.transitionStart();
    tabSwitchListeners.transitionStart();
    tabSwitchListeners.transitionEnd();
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS * 2);
    mockHarness.render();
    expect(mode()).toBe('visible');
    tabSwitchListeners.transitionEnd();
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS);
    mockHarness.render();
    expect(mode()).toBe('hidden');
});

it('cancels the pause when the user comes back within the wait', () => {
    mockState = { ...mockState, index: 1 };
    render('Wallet-1');
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS - 100);
    mockState = { ...mockState, index: 0 };
    render('Wallet-1');
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS * 4);
    mockHarness.render();
    expect(mode()).toBe('visible');
});

it('returns a paused tab the moment it is current again', () => {
    mockState = { ...mockState, index: 1 };
    render('Wallet-1');
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS);
    mockHarness.render();
    expect(mode()).toBe('hidden');
    mockState = { ...mockState, index: 0 };
    render('Wallet-1');
    expect(mode()).toBe('visible');
});

it('does not pause a left tab while it holds a sheet, and pauses it once the sheet has left', () => {
    // A sheet refusing to close (a signature under way) when the app moves to another tab:
    // a pause would stop the screen's effects and take the sheet off the host.
    holdSheet('Wallet-1');
    render('Wallet-1');
    mockState = { ...mockState, index: 1 };
    render('Wallet-1');
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS * 4);
    mockHarness.render();
    expect(mode()).toBe('visible');

    // Another tab's sheet holds nothing here.
    holdSheet('Swap-1');
    unhostSheet('sheet-of-Wallet-1');
    mockHarness.render();
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS - 1);
    mockHarness.render();
    expect(mode()).toBe('visible');
    jest.advanceTimersByTime(1);
    mockHarness.render();
    expect(mode()).toBe('hidden');
});

it('keeps the current tab visible while a pushed page blurs the whole bar', () => {
    // Focus is not the key: under a pushed root page every tab is blurred, yet the state
    // still stands on this tab, so it must not pause.
    render('Wallet-1');
    jest.advanceTimersByTime(TAB_HIDE_DELAY_MS * 4);
    mockHarness.render();
    expect(mode()).toBe('visible');
});
