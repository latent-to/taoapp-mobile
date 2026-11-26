/**
 * What a leave resets waits for the switch's movement to end, and a watcher hears where the
 * tabs stand as it starts to watch, then each start and the rest. Whether a leave is a switch is read from the tabs' state, not
 * from what was told of a movement so far: the leave may be told before the start or after it.
 * A switch cut short by the next ends only after the next has started.
 */
import {
    afterTabLeave,
    afterTabSwitch,
    focusedTabKey,
    forgetTabSwitches,
    tabSwitchListeners,
    watchTabSwitch,
} from '../tab-switch';

const { transitionStart, transitionEnd } = tabSwitchListeners;

/** A tab navigator standing on `tab`. */
const tabsOn = (tab: 'swap' | 'wallet') => ({
    getState: () => ({
        index: tab === 'swap' ? 0 : 1,
        routes: [{ key: 'swap' }, { key: 'wallet' }],
    }),
});

afterEach(forgetTabSwitches);

it('names the tab a state stands on', () => {
    expect(focusedTabKey(tabsOn('wallet').getState())).toBe('wallet');
    expect(focusedTabKey({ index: 2, routes: [] })).toBe('');
});

it('runs at once what a tab still in front resets, even while the tabs move', () => {
    // A page pushed over the tabs: the tab loses the focus, and the tabs stay on it.
    const run = jest.fn();
    afterTabLeave(tabsOn('swap'), 'swap', run);
    expect(run).toHaveBeenCalledTimes(1);
    transitionStart();
    afterTabLeave(tabsOn('swap'), 'swap', run);
    expect(run).toHaveBeenCalledTimes(2);
    transitionEnd();
    expect(run).toHaveBeenCalledTimes(2);
});

it('runs at once what is handed over with no tabs left to ask', () => {
    const run = jest.fn();
    afterTabLeave({ getState: () => undefined }, 'swap', run);
    expect(run).toHaveBeenCalledTimes(1);
});

it('holds what a tab left for another resets, told of the leave before the start or after', () => {
    const before = jest.fn();
    const after = jest.fn();
    // The leave first: no movement was told of yet, and the reset waits all the same.
    afterTabLeave(tabsOn('wallet'), 'swap', before);
    expect(before).not.toHaveBeenCalled();
    transitionStart();
    afterTabLeave(tabsOn('wallet'), 'swap', after);
    expect(before).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
    transitionEnd();
    expect(before).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
});

it('holds what a leave resets until the movement ends, in the order it was handed', () => {
    const order: string[] = [];
    transitionStart();
    afterTabSwitch(() => order.push('trade'));
    afterTabSwitch(() => order.push('search'));
    expect(order).toEqual([]);
    transitionEnd();
    expect(order).toEqual(['trade', 'search']);
    // Spent: the next movement's end runs nothing twice.
    transitionStart();
    transitionEnd();
    expect(order).toEqual(['trade', 'search']);
});

it('lets go at the first end of two switches in a row, and still counts the second', () => {
    // Swap → Wallet, then More before the first has ended: start, start, end, end.
    const left = jest.fn();
    const leftNext = jest.fn();
    transitionStart();
    afterTabSwitch(left);
    transitionStart();
    afterTabSwitch(leftNext);
    transitionEnd();
    // Both tabs left are out of sight or under the one arriving by now.
    expect(left).toHaveBeenCalledTimes(1);
    expect(leftNext).toHaveBeenCalledTimes(1);
    // The second movement is still under way.
    const later = jest.fn();
    afterTabSwitch(later);
    expect(later).not.toHaveBeenCalled();
    transitionEnd();
    expect(later).toHaveBeenCalledTimes(1);
});

it('tells a watcher of the start, and of the rest only once every movement has ended', () => {
    const told: boolean[] = [];
    const unwatch = watchTabSwitch(moving => told.push(moving));
    // At rest as it starts to watch.
    expect(told).toEqual([false]);
    transitionStart();
    transitionStart();
    transitionEnd();
    transitionEnd();
    expect(told).toEqual([false, true, true, true, false]);
    unwatch();
    transitionStart();
    transitionEnd();
    expect(told).toHaveLength(5);
});

it('tells a watcher at once of a movement under way as it starts to watch', () => {
    // The navigator promises no order: the movement's start may be told before the leave.
    transitionStart();
    const told: boolean[] = [];
    const unwatch = watchTabSwitch(moving => told.push(moving));
    expect(told).toEqual([true]);
    transitionEnd();
    expect(told).toEqual([true, false]);
    unwatch();
});

it('runs what waited before the watchers hear of the rest', () => {
    // The pause of a left tab counts from the rest: the leave's reset is set off first.
    const order: string[] = [];
    const unwatch = watchTabSwitch(moving => order.push(moving ? 'moving' : 'rest'));
    transitionStart();
    afterTabSwitch(() => order.push('reset'));
    transitionEnd();
    expect(order).toEqual(['rest', 'moving', 'reset', 'rest']);
    unwatch();
});

it('lets go of everything when the tabs are gone, and counts from none again', () => {
    const run = jest.fn();
    const told: boolean[] = [];
    const unwatch = watchTabSwitch(moving => told.push(moving));
    transitionStart();
    afterTabSwitch(run);
    forgetTabSwitches();
    expect(run).toHaveBeenCalledTimes(1);
    expect(told).toEqual([false, true, false]);
    unwatch();
    // An end told late, for the movement forgotten, takes nothing below none.
    transitionEnd();
    transitionStart();
    const next = jest.fn();
    afterTabSwitch(next);
    expect(next).not.toHaveBeenCalled();
    transitionEnd();
    expect(next).toHaveBeenCalledTimes(1);
});
