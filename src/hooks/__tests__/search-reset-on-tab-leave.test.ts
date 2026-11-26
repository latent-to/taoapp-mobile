/**
 * A tab page's search is cleared when the page is left for another tab, and kept when a page
 * opens over it (a subnet's): the way back finds what was searched. The page sits in a stack of
 * its own inside its tab, as Subnets does (`SubnetsNavigator`).
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockTabState: (() => void) | null = null;
let mockTabIndex = 0;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
}));
const stackState = { type: 'stack', index: 0, routes: [{ key: 'SubnetsList-1' }] };
const mockTabs = {
    addListener: (event: string, listener: () => void) => {
        if (event === 'state') mockTabState = listener;
        return () => {
            mockTabState = null;
        };
    },
    getState: () => ({
        type: 'tab',
        index: mockTabIndex,
        // As the navigator gives it, read on a running app: no tab carries the stack inside it.
        routes: [
            { key: 'Subnets-1', name: 'Subnets' },
            { key: 'Wallet-1', name: 'Wallet' },
        ],
    }),
    getParent: () => undefined,
};
const mockStack = {
    addListener: () => () => undefined,
    getState: () => stackState,
    getParent: () => mockTabs,
};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockStack,
}));

import { useSearchResetOnTabLeave } from '../useSearchResetOnTabLeave';
import { forgetTabSwitches, tabSwitchListeners } from '@/src/navigation/tab-switch';

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockTabIndex = 0;
});
afterEach(() => {
    mockHarness.unmount();
    forgetTabSwitches();
});

const searched = () => {
    const first = mockHarness.render(() => useSearchResetOnTabLeave());
    first.setQuery('Chutes');
    return mockHarness.render(() => useSearchResetOnTabLeave());
};

const now = () => mockHarness.render(() => useSearchResetOnTabLeave());

/** The tabs move to `index` and come to rest there. */
const switchTo = (index: number) => {
    tabSwitchListeners.transitionStart();
    mockTabIndex = index;
    mockTabState?.();
    tabSwitchListeners.transitionEnd();
};

it('clears the search and folds its field when the page is left for another tab', () => {
    expect(searched()).toMatchObject({ query: 'Chutes', key: 0 });
    switchTo(1);
    expect(now()).toMatchObject({ query: '', key: 1 });
});

it('clears it only as the switch ends: the page going away is still in view', () => {
    searched();
    // The tabs' state changes before anything is told of the movement: the search waits for
    // its end all the same.
    mockTabIndex = 1;
    mockTabState?.();
    expect(now()).toMatchObject({ query: 'Chutes', key: 0 });
    tabSwitchListeners.transitionStart();
    expect(now()).toMatchObject({ query: 'Chutes', key: 0 });
    tabSwitchListeners.transitionEnd();
    expect(now()).toMatchObject({ query: '', key: 1 });
});

it('keeps it while its own tab stays in front', () => {
    const first = mockHarness.render(() => useSearchResetOnTabLeave());
    mockTabState?.();
    first.setQuery('Chutes');
    mockTabState?.();
    expect(now()).toMatchObject({ query: 'Chutes', key: 0 });
});

it('keeps it when a page opens over it, its tab still in front', () => {
    searched();
    mockTabState?.();
    expect(now()).toMatchObject({ query: 'Chutes', key: 0 });
});

it('clears it when another tab comes to the front with a page open over it', () => {
    searched();
    // The subnet's page is over the list: the list heard its own leaving already.
    switchTo(1);
    expect(now()).toMatchObject({ query: '', key: 1 });
});

it('clears it once per leave, and again on the next one', () => {
    searched();
    switchTo(1);
    mockTabState?.();
    expect(now().key).toBe(1);
    switchTo(0);
    now().setQuery('Chutes');
    switchTo(1);
    expect(now()).toMatchObject({ query: '', key: 2 });
});
