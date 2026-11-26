/**
 * What a tab's page says Ask Savant asks about (`useSavantSubject`) stays said while the tabs
 * live: a left tab is paused, which takes its page's effects off, and the page is still about
 * the same thing when the tab comes back. The tabs take it all back as they go.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
    // The dock's reading, as of now.
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}));
jest.mock('@/src/backendless/features', () => ({ offers: () => true }));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ capabilities: {} }) }));
jest.mock('@/src/components/docked-row', () => ({ DOCK_ROW_STEP: { below: 0 } }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ screenPadding: 12 }) }));
jest.mock('@/src/lib/ask-savant', () => ({ askSavantBarStore: {}, askSavantStyleStore: {} }));
jest.mock('@/src/lib/preference-store', () => ({ usePreference: () => true }));
jest.mock('@/src/navigation/tab-bar-styles', () => ({ modeTabBarStyles: () => ({}) }));

import {
    forgetSavantSubjects,
    useSavantSubject,
    useSavantSubjectOf,
} from '../savant/savant-dock-state';

const chutes = { netuid: 64, name: 'Chutes' } as never;
const page = (subnet: unknown) =>
    mockHarness.render(() => useSavantSubject('Swap', 'swap', subnet as never));

beforeEach(() => {
    mockHarness = new ReactHookHarness();
});
afterEach(() => {
    mockHarness.unmount();
    forgetSavantSubjects();
});

it('says nothing for a tab until its page does, and then what the page is about now', () => {
    expect(useSavantSubjectOf('Swap')).toBeUndefined();
    page(null);
    expect(useSavantSubjectOf('Swap')).toEqual({ screen: 'swap', subnet: null });
    page(chutes);
    expect(useSavantSubjectOf('Swap')).toEqual({ screen: 'swap', subnet: chutes });
    expect(useSavantSubjectOf('Wallet')).toBeUndefined();
});

it('keeps what a page said through the pause of its tab', () => {
    page(chutes);
    // The tab is left and paused: the page's effects are off, the page is still there.
    mockHarness.pause();
    expect(useSavantSubjectOf('Swap')).toEqual({ screen: 'swap', subnet: chutes });
    // Back in front: the dock asks what it asked, before any effect of the page has run again.
    expect(useSavantSubjectOf('Swap')).toEqual({ screen: 'swap', subnet: chutes });
    page(chutes);
    expect(useSavantSubjectOf('Swap')).toEqual({ screen: 'swap', subnet: chutes });
});

it('takes back what every page said when the tabs are gone', () => {
    page(chutes);
    forgetSavantSubjects();
    expect(useSavantSubjectOf('Swap')).toBeUndefined();
});
