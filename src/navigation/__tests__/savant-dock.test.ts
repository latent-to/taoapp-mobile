/**
 * The Ask Savant dock the tab bar carries (`SavantDock`): one dock over every tab, asking as the
 * tab does until the page in view says more, and out of sight with the bar.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockSubjects: Record<string, { screen: string; subnet: unknown } | undefined> = {};

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: <T>(styles: T) => styles },
    View: 'View',
}));
jest.mock('@/src/components/AskSavantBar', () => ({ AskSavantBar: 'AskSavantBar' }));
jest.mock('@/src/components/savant/savant-dock-state', () => ({
    useSavantSubjectOf: (tab: string) => mockSubjects[tab],
}));

import { SavantDock } from '../SavantDock';

function dock(tab: string, options: { barHeight?: number; hidden?: boolean } = {}) {
    const element = mockHarness.render(() =>
        SavantDock({
            tab: tab as never,
            barHeight: options.barHeight ?? 83,
            hidden: options.hidden ?? false,
        })
    );
    return element;
}
const bar = (element: any) => element?.props.children.props;

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockSubjects = {};
});
afterEach(() => mockHarness.unmount());

it('asks as the tab in view does, on every tab', () => {
    expect(
        ['Metrics', 'Subnets', 'Swap', 'Wallet', 'More'].map(tab => bar(dock(tab)).screen)
    ).toEqual(['metrics', 'subnets', 'swap', 'wallet', 'bittensor']);
    expect(bar(dock('More')).tab).toBe('More');
});

it('asks about what the page in view says, once it says it', () => {
    const subnet = { netuid: 64, name: 'Chutes' };
    mockSubjects = { Wallet: { screen: 'wallet', subnet }, Swap: { screen: 'swap', subnet: null } };
    expect(bar(dock('Wallet'))).toMatchObject({ screen: 'wallet', subnet });
    mockSubjects = { Wallet: { screen: 'bittensor', subnet: null } };
    expect(bar(dock('Wallet'))).toMatchObject({ screen: 'bittensor', subnet: null });
});

it('stands on the bar it measured, over the pages, and takes no touch of its own', () => {
    const layer = dock('Metrics', { barHeight: 83 });
    expect(layer.props.pointerEvents).toBe('box-none');
    expect(layer.props.style).toContainEqual({ bottom: 83 });
    expect(bar(layer).tabBarHeight).toBe(83);
});

it('goes out of sight with the bar, still mounted, and waits for the bar to be measured', () => {
    const layer = dock('Subnets', { hidden: true });
    // Hidden, not unmounted: a half-typed question is there when the bar comes back.
    expect(layer.props.style).toContainEqual({ display: 'none' });
    expect(bar(layer).hidden).toBe(true);
    expect(dock('Subnets', { barHeight: 0 })).toBeNull();
});
