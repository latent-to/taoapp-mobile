/**
 * Settings and a page of its tree, drawn with their sections and navigation stood in: a page's
 * first section starts at the header's own gap, the scroll adding nothing on top of it; the
 * tab root's, one title gap under its pinned band, its first box being bare text.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockInPane = false;
let mockStackIndex = 1;
let mockWindow = { width: 390, height: 844 };
let mockPaneKey: string | undefined;
const mockDispatch = jest.fn();
jest.mock('@/src/components/savant/savant-dock-state', () => ({
    useSavantFootPadding: (rest: number) => rest,
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    // One pane unless a test draws the page beside the Settings map.
    useContext: () => mockInPane,
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    ScrollView: 'Scroll',
    StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({
        goBack: jest.fn(),
        canGoBack: () => true,
        getState: () => ({ index: mockStackIndex }),
        dispatch: mockDispatch,
    }),
    useRoute: () => ({ key: 'settings', params: { page: 'General' } }),
    useIsFocused: () => true,
    // The Settings route's state, holding the pane's stack once it is drawn.
    useNavigationState: (pick: (state: object) => unknown) =>
        pick({ routes: [{ key: 'settings', state: mockPaneKey && { key: mockPaneKey } }] }),
    CommonActions: { reset: (state: object) => ({ type: 'RESET', payload: state }) },
}));
jest.mock('@react-navigation/stack', () => ({
    createStackNavigator: () => ({ Navigator: 'PaneStack', Screen: 'PaneScreen' }),
}));
jest.mock('@/src/components/ui/TwoPane', () => ({ TwoPane: 'TwoPane' }));
const mockOpened = jest.fn();
const mockPushPane = jest.fn((..._args: unknown[]) => 'pane-token');
jest.mock('@/src/hooks/useListDetail', () => ({
    useListDetail: () => ({ opened: (token: string | null) => mockOpened(token) }),
}));
jest.mock('@/src/navigation/pane-route', () => ({
    pushPaneRoute: (...args: unknown[]) => mockPushPane(...args),
    closePaneRoute: () => undefined,
}));
jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble(() => mockWindow)
);
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/PageMessage', () => ({ PageMessage: 'PageMessage' }));
jest.mock('@/src/components/ui/ActionSearchHeader', () => ({ ActionSearchHeader: 'SearchHeader' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/PinnedHeaderBand', () => ({ PinnedHeaderBand: 'PinnedBand' }));
jest.mock('@/src/settings/SettingsPageSections', () => ({
    SettingsPageSections: 'Sections',
    useSettingsContext: () => ({}),
}));
jest.mock('@/src/settings/tree', () => ({
    SETTINGS_PAGES: { General: { title: 'General', sections: [] } },
    SETTINGS_ROOT: {
        title: 'Settings',
        sections: [
            {
                title: 'App',
                items: [
                    { kind: 'page', id: 'general-door', title: 'General', page: 'General' },
                    { kind: 'page', id: 'ledger-door', title: 'Ledger', page: 'Ledger' },
                ],
            },
        ],
    },
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

const { SettingsPageScreen } =
    require('../SettingsPageScreen') as typeof import('../SettingsPageScreen');
const { SettingsScreen } = require('../SettingsScreen') as typeof import('../SettingsScreen');
const { appLayout } = jest.requireActual('@/src/theme') as typeof import('@/src/theme');

const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockInPane = false;
    mockStackIndex = 1;
    mockWindow = { width: 390, height: 844 };
    mockPaneKey = undefined;
    mockDispatch.mockClear();
});
afterEach(() => mockHarness.unmount());

it('starts its first section at the header’s own gap: the scroll adds nothing on top', () => {
    mockHarness.render(() => SettingsPageScreen());
    const nodes = walk(mockHarness.output);
    expect(nodes.find(node => node.type === 'Header').props.title).toBe('General');
    const scroll = nodes.find(node => node.type === 'Scroll').props;
    const style = Object.assign(
        {},
        ...[scroll.contentContainerStyle].flat(Infinity).filter(Boolean)
    );
    for (const side of [
        'paddingTop',
        'marginTop',
        'paddingVertical',
        'marginVertical',
        'padding',
        'margin',
    ])
        expect(style[side] ?? 0).toBe(0);
    expect(scroll.children.type).toBe('Sections');
});

it('starts the Settings tab root’s first caption one title gap under its pinned band', () => {
    mockHarness.render(() => SettingsScreen());
    // On a phone the frame draws the list alone (TwoPane), the map as it always was.
    expect(mockHarness.output.props.twoPane).toBe(false);
    const nodes = walk(mockHarness.output.props.list);
    const band = nodes.find(node => node.type === 'PinnedBand');
    expect(band.props.children.props.title).toBe('Settings');
    const scroll = nodes.find(node => node.type === 'Scroll').props;
    const style = flat(scroll.contentContainerStyle);
    // The captions are bare text: the one gap is the scroll's, and only it.
    expect(style.paddingTop).toBe(appLayout.titleGap);
    for (const side of ['marginTop', 'marginVertical', 'margin', 'paddingVertical', 'padding'])
        expect(style[side] ?? 0).toBe(0);
    expect(walk(scroll.children).some(node => node.type === 'Sections')).toBe(true);
});

it('stands in the map’s band beside it, with no back on the pane’s first page', () => {
    mockInPane = true;
    mockStackIndex = 0;
    mockHarness.render(() => SettingsPageScreen());
    const nodes = walk(mockHarness.output);
    const band = nodes.find(node => node.type === 'PinnedBand');
    expect(band.props.children.type).toBe('Header');
    expect(band.props.children.props.title).toBe('General');
    expect(band.props.children.props.onBack).toBeUndefined();
    // A page deeper in the pane goes back inside it.
    mockStackIndex = 1;
    mockHarness.render();
    const deeper = walk(mockHarness.output).find(node => node.type === 'PinnedBand');
    expect(typeof deeper.props.children.props.onBack).toBe('function');
});

it('resets the pane’s stack to the page shown on a new choice and after a fold, not before', () => {
    const resets = () =>
        mockDispatch.mock.calls.map(([action]) => [
            action.target,
            action.payload.routes[0].params.page,
        ]);
    const choice = () =>
        walk(mockHarness.output.props.list).find(node => node.props?.value?.choose).props.value;
    mockWindow = { width: 852, height: 883 };
    mockPaneKey = 'pane';
    mockHarness.render(() => SettingsScreen());
    // The pane's stack starts on the page shown: nothing to reset.
    expect(choice().chosen).toBe('General');
    expect(resets()).toEqual([]);

    choice().choose('Ledger');
    mockHarness.render();
    expect(resets()).toEqual([['pane', 'Ledger']]);

    // Folded and opened again: the cover showed the chosen page alone, so the pane starts over.
    mockDispatch.mockClear();
    mockWindow = { width: 390, height: 844 };
    mockHarness.render();
    expect(resets()).toEqual([]);
    mockWindow = { width: 852, height: 883 };
    mockHarness.render();
    expect(resets()).toEqual([['pane', 'Ledger']]);
});

it('on one pane, opens a chosen page over the map and hands it to the second pane', () => {
    mockOpened.mockClear();
    mockHarness.render(() => SettingsScreen());
    const choice = walk(mockHarness.output.props.list).find(node => node.props?.value?.choose).props
        .value;
    expect(choice.beside).toBe(false);
    choice.choose('Ledger');
    expect(mockPushPane).toHaveBeenLastCalledWith(expect.anything(), true, 'SettingsPage', {
        page: 'Ledger',
    });
    expect(mockOpened).toHaveBeenCalledWith('pane-token');
});
