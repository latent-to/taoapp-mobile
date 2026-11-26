import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { BasketList } from '@/src/lib/basket-buy';
let mockHarness: ReactHookHarness<any>;
let mockAddress: string | null = 'Alice';
const mockFetch = jest.fn();
const mockRefresh = jest.fn();
const mockFeed = {};
const mockFeeds = jest.fn();
let mockState: { data: BasketList | null; failed: boolean; loading: boolean };
const mockNames = new Map([['5Beta', { name: 'Opentensor Foundation' }]]);
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useMemo: (f: () => unknown, d: unknown[]) => mockHarness.useMemo(f, d),
    useState: (initial: unknown) => mockHarness.useState(initial),
}));
jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    ScrollView: 'Scroll',
    TouchableOpacity: 'Button',
    StyleSheet: { create: (s: unknown) => s },
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: { backendAnalytics: false } }),
}));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ address: mockAddress }) }));
jest.mock('@/src/hooks/use-subtensor', () => ({
    useSubtensor: () => ({ getBasketList: mockFetch }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/hooks/useCachedFeed', () => ({
    useCachedFeed: (feed: unknown, owner: string, fetch: unknown) => {
        if (feed !== mockFeed) return { data: [] };
        mockFeeds(owner, fetch);
        return { ...mockState, refresh: mockRefresh };
    },
}));
jest.mock('@/src/lib/chain-feeds', () => ({ basketListFeed: mockFeed }));
jest.mock('@/src/lib/validator-feeds', () => ({ WHOLE_CHAIN: 'all' }));
jest.mock('@/src/backendless/useValidatorIdentities', () => ({
    useValidatorIdentities: () => ({
        identities: null,
        byHotkey: mockNames,
        refresh: jest.fn(),
    }),
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { background: { primary: 'bg' } } }),
    spacing: { md: 12, lg: 20 },
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/SettingsRow', () => ({ SettingsSection: 'List' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'Amount' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'Help' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'Loading' }));
jest.mock('@/src/components/ui/StaleNotice', () => ({ StaleNotice: 'Stale' }));
jest.mock('@/src/components/ui/ActionSearchHeader', () => ({ ActionSearchHeader: 'SearchHeader' }));
jest.mock('@/src/components/ui/ValidatorLogo', () => ({ ValidatorLogo: 'Logo' }));
const { BasketsScreen } = require('../BasketsScreen');
function find(type: string, root = mockHarness.output): any {
    if (!root) return;
    if (Array.isArray(root)) return root.map(r => find(type, r)).find(Boolean);
    return root.type === type ? root.props : find(type, root.props?.children ?? null);
}
function findByTestID(testID: string, root = mockHarness.output): any {
    if (!root) return;
    if (Array.isArray(root)) return root.map(r => findByTestID(testID, r)).find(Boolean);
    return root.props?.testID === testID
        ? root.props
        : findByTestID(testID, root.props?.children ?? null);
}
beforeEach(() => {
    jest.clearAllMocks();
    mockAddress = 'Alice';
    mockState = { data: null, loading: true, failed: false };
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());
it('shows the initial loader, then Retry on cold failure', () => {
    mockHarness.render(BasketsScreen);
    expect(find('Loading').status).toBe('loading');
    mockState = { ...mockState, failed: true, loading: false };
    mockHarness.render();
    expect(find('Loading').status).toBe('failed');
    find('Loading').onRetry();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
});
it('shows failure and Retry when a restored unsupported result cannot refresh', () => {
    mockState = { data: { kind: 'unavailable' }, failed: true, loading: false };
    mockHarness.render(BasketsScreen);
    expect(find('Loading').status).toBe('failed');
    find('Loading').onRetry();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
});
it('keeps ready data on screen during refresh and exposes Retry after failure', () => {
    mockState = {
        data: {
            kind: 'ready',
            blockHash: `0x${'ab'.repeat(32)}`,
            seeding: false,
            baskets: [{ hotkey: 'validator', navRao: '9007199254740993', positionRao: null }],
        },
        loading: true,
        failed: false,
    };
    mockHarness.render(BasketsScreen);
    expect(find('Loading')).toBeUndefined();
    expect(find('List')).toBeDefined();
    mockState = { ...mockState, loading: false, failed: true };
    mockHarness.render();
    expect(find('List')).toBeDefined();
    expect(find('Loading')).toBeUndefined();
    find('Stale').onRetry();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
});
it('uses distinct owners and binds reads to the feed owner rather than the current wallet', async () => {
    mockHarness.render(BasketsScreen);
    const [owner, fetch] = mockFeeds.mock.calls.at(-1)!;
    mockAddress = 'Bob';
    mockHarness.render();
    await fetch(owner);
    expect(mockFetch).toHaveBeenLastCalledWith('Alice');
    expect(mockFeeds.mock.calls.at(-1)![0]).toBe('Bob');
    mockAddress = null;
    mockHarness.render();
    const [anonymous, readAnonymous] = mockFeeds.mock.calls.at(-1)!;
    expect(anonymous).toBe('all');
    await readAnonymous(anonymous);
    expect(mockFetch).toHaveBeenLastCalledWith(null);
});
it('finds a basket by its validator\u2019s name or hotkey, and says when none matches', async () => {
    mockState = {
        data: {
            kind: 'ready',
            blockHash: `0x${'ab'.repeat(32)}`,
            seeding: false,
            baskets: [
                { hotkey: '5Alpha', navRao: '1', positionRao: null },
                { hotkey: '5Beta', navRao: '1', positionRao: null },
            ],
        },
        loading: false,
        failed: false,
    };
    mockHarness.render(BasketsScreen);
    const rows = () => find('List').children.map((row: any) => row.props.hotkey);
    expect(rows()).toEqual(['5Alpha', '5Beta']);
    // The validator's name, from the identities.
    find('SearchHeader').onQueryChange('opentensor');
    await mockHarness.flush();
    expect(rows()).toEqual(['5Beta']);
    // A pasted part of the hotkey.
    find('SearchHeader').onQueryChange('alph');
    await mockHarness.flush();
    expect(rows()).toEqual(['5Alpha']);
    find('SearchHeader').onQueryChange('nothing like it');
    await mockHarness.flush();
    expect(find('List')).toBeUndefined();
    expect(findByTestID('BasketsNoMatch')).toBeDefined();
});
