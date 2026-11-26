/**
 * Portfolio's header and list: the currency as the one header action, the sum with the line
 * under it pinned above the accounts, and the dust accounts under one folded group row at the
 * bottom of the list — the sum the same whether the group is open or folded.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { AccountRow } from '@/src/lib/accounts-overview';

let mockHarness: ReactHookHarness<any>;
let mockUsdOffered = true;
let mockUsdMode = false;
const mockSetUsdMode = jest.fn();
const MIN_STAKE = 500_000_000n;
const ready = (totalRao: bigint | null, knownRao = totalRao ?? 0n): AccountRow =>
    ({ kind: 'ready', snapshot: {}, valuation: { totalRao, knownRao } }) as unknown as AccountRow;
let mockAccounts: {
    wallet: { id: string; label: string; address: string };
    isActive: boolean;
    row: AccountRow;
}[] = [];

// An account row's figures are holding-figures' own; here a row only needs some to say.
jest.mock('@/src/lib/wallet/holding-figures', () => ({
    ...jest.requireActual('@/src/lib/wallet/holding-figures'),
    accountMetricFigures: () => ({ balance: '1 τ', stake: '2 τ' }),
}));
// The Proxy marks come from the relations store, which is not this unit's.
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (wallet: { id: string }) => (wallet.id === 'whale' ? 'proxy-mark' : null),
}));
// The cold label follows the chain's setup phase; this screen test renders without the
// Subtensor provider, so the hook answers with the page's own words.
jest.mock('@/src/hooks/useChainLoadingLabel', () => ({
    useChainLoadingLabel: (ownLabel: string) => ownLabel,
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    FlatList: 'List',
    Text: 'Text',
    View: 'View',
}));
let mockFocused = true;
const mockNavigation = { goBack: jest.fn(), popTo: jest.fn(), navigate: jest.fn() };
jest.mock('@react-navigation/native', () => ({
    useIsFocused: () => mockFocused,
    useNavigation: () => mockNavigation,
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'ScreenWrapper' }));
jest.mock('@/src/components/ui/AccountListDivider', () => ({
    AccountListDivider: 'AccountListDivider',
}));
jest.mock('@/src/components/ui/AccountBadge', () => ({
    AccountBadge: 'Badge',
    accountBadgeSpeech: (badge: any) =>
        badge.proxyMark ? `${badge.form} badge, ${badge.proxyMark}` : null,
}));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'LoadingState' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/HeroBalance', () => ({ HeroBalance: 'HeroBalance' }));
jest.mock('@/src/components/ui/CurrencyToggleButton', () => ({
    CurrencyToggleButton: 'CurrencyToggleButton',
}));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'ScreenHeader' }));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ BalanceSkeleton: 'BalanceSkeleton' }));
let mockOverviewInput: unknown;
jest.mock('@/src/contexts/AccountsOverviewContext', () => ({
    useAccountsOverview: (input: unknown) => {
        mockOverviewInput = input;
        const { portfolioTotal } = jest.requireActual('@/src/lib/accounts-overview');
        return {
            accounts: mockAccounts,
            total: portfolioTotal(mockAccounts.map(item => item.row)),
            minStakeRao: MIN_STAKE,
            retry: jest.fn(),
        };
    },
}));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ capabilities: {} }) }));
jest.mock('@/src/backendless/features', () => ({ offers: () => mockUsdOffered }));
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({
    useTaoUsdPrice: () => ({ taoUsdPrice: null }),
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({
        fxRatio: null,
        meta: jest.requireActual('@/src/lib/fiat-currencies').USD_META,
    }),
}));
jest.mock('@/src/hooks/useUsdToggle', () => ({
    useUsdToggle: () => ({ isUsdMode: mockUsdMode, setUsdMode: mockSetUsdMode }),
}));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ switchWallet: jest.fn() }) }));
// The switch, as `useAsAccount` makes it: a failure is said on the page's line, and what was
// to open after it never opens.
let mockSwitchFails = false;
const mockSwitched: string[] = [];
jest.mock('@/src/hooks/useAsAccount', () => ({
    useAsAccount:
        (say?: (sentence: string) => void) => async (walletId: string, open: () => void) => {
            if (mockSwitchFails) return say?.('Could not switch accounts. Try again.');
            mockSwitched.push(walletId);
            open();
        },
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/lib/storage', () => ({
    getData: jest.fn(async () => null),
    storeData: jest.fn(async () => undefined),
}));

const { PortfolioScreen } = require('../PortfolioScreen') as typeof import('../PortfolioScreen');
const { USD_META } = jest.requireActual('@/src/lib/fiat-currencies');

function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
}
const all = () => elements(mockHarness.output);
const find = (type: string) => all().find(node => node.type === type);
const actions = () =>
    elements(find('ScreenHeader').props.actions).filter(
        node => node.type === 'CurrencyToggleButton'
    );
const list = () => find('List').props;
const listed = () =>
    list().data.map((item: any) =>
        item.kind === 'account' ? item.account.wallet.id : `group ${item.count}`
    );
const drawn = (index: number) => list().renderItem({ item: list().data[index] });
const group = () => {
    const index = list().data.findIndex((item: any) => item.kind === 'dust-group');
    return index < 0 ? undefined : drawn(index);
};
const account = (id: string, row: AccountRow) => ({
    wallet: { id, label: id, address: '5' + id },
    isActive: false,
    row,
});

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockFocused = true;
    mockSwitchFails = false;
    mockSwitched.length = 0;
    jest.clearAllMocks();
    mockUsdOffered = true;
    mockUsdMode = false;
    mockSetUsdMode.mockClear();
    mockAccounts = [
        account('whale', ready(10n * MIN_STAKE)),
        account('crumb', ready(MIN_STAKE - 1n)),
        account('edge', ready(MIN_STAKE)),
        account('unpriced', ready(null, 7n)),
        account('empty', ready(0n)),
    ];
    mockHarness.render(() => PortfolioScreen());
});
afterEach(() => mockHarness.unmount());

describe('the Portfolio header', () => {
    it('carries the currency as its one action, and no dust control', () => {
        expect(actions()).toHaveLength(1);
        expect(actions()[0].props).toMatchObject({
            isUsd: false,
            fiat: USD_META,
            testID: 'portfolio-currency-toggle',
        });
        expect(all().some(node => node.props?.icon === 'eye-off')).toBe(false);
    });

    it('switches the currency the shared button shows, in either mode', () => {
        mockUsdMode = true;
        mockHarness.render();
        expect(actions()[0].props).toMatchObject({ isUsd: true });
        actions()[0].props.onPress();
        expect(mockSetUsdMode).toHaveBeenLastCalledWith(false);
    });

    it('offers no currency where the network has no dollar price, and the hero no tap', () => {
        mockUsdOffered = false;
        mockHarness.render();
        expect(find('ScreenHeader').props.actions).toBeFalsy();
        expect(find('HeroBalance').props.onToggleCurrency).toBeUndefined();
    });

    it('keeps the hero’s tap on the currency, the same toggle as the header’s', () => {
        find('HeroBalance').props.onToggleCurrency();
        expect(mockSetUsdMode).toHaveBeenLastCalledWith(true);
    });
});

describe('an account row on Portfolio', () => {
    it('tells a screen reader what its badge shows, from the same account and mark', () => {
        const rowAt = (index: number) => elements(drawn(index)).find(node => node.type === 'Row');
        const row = rowAt(0);
        expect(row.props.accessibilityLabel.startsWith('whale, icon badge, proxy-mark, ')).toBe(
            true
        );
        expect(row.props.badge.type).toBe('Badge');
        expect(row.props.badge.props).toEqual({
            wallet: expect.objectContaining({ id: 'whale' }),
            proxyMark: 'proxy-mark',
        });
        // No badge to speak of: nothing said for it.
        expect(rowAt(1).props.accessibilityLabel.startsWith('edge, ')).toBe(true);
        expect(rowAt(1).props.accessibilityLabel).not.toContain('badge');
    });
});

describe('the dust accounts group', () => {
    it('keeps every dust account out of the list, under a folded group row at its bottom', () => {
        // At the minimum stays; one rao under goes; unpriced stays.
        expect(listed()).toEqual(['whale', 'edge', 'unpriced', 'group 2']);
    });

    it('is a list row that says how many it holds, folded, with a chevron down', () => {
        const row = group();
        expect(row.type).toBe('Row');
        expect(row.props).toMatchObject({
            label: 'Dust accounts (2)',
            caption: null,
            accessibilityLabel: 'Dust accounts, 2',
            accessibilityState: { expanded: false },
            testID: 'portfolio-dust-group',
        });
        // A list row: the button role and the 44pt target come with it.
        expect(row.props.accessibilityRole).toBeUndefined();
        const { componentSizes, listRowHeight } = jest.requireActual('@/src/theme');
        expect(listRowHeight).toBeGreaterThanOrEqual(componentSizes.touchTarget);
        expect(row.props.trailing.props.name).toBe('expand');
        // In an identicon's place, the shared round mark for "more of them".
        const { AccountListMark } = jest.requireActual('@/src/components/ui/AccountListMark');
        expect(row.props.avatar.type).toBe(AccountListMark);
        expect(row.props.avatar.props).toEqual({ glyph: 'more' });
        // Parted from the rows above it by the same divider as every row.
        expect(list().ItemSeparatorComponent).toBe('AccountListDivider');
    });

    it('opens to list the dust after it, and folds them away again', () => {
        group().props.onPress();
        mockHarness.render();
        expect(listed()).toEqual(['whale', 'edge', 'unpriced', 'group 2', 'crumb', 'empty']);
        expect(group().props.accessibilityState).toEqual({ expanded: true });
        expect(group().props.trailing.props.name).toBe('collapse');
        // Nothing above the group moves: the rows before it are the same rows.
        group().props.onPress();
        mockHarness.render();
        expect(listed()).toEqual(['whale', 'edge', 'unpriced', 'group 2']);
    });

    it('is folded again whenever the page opens', () => {
        group().props.onPress();
        mockHarness.render();
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => PortfolioScreen());
        expect(group().props.accessibilityState).toEqual({ expanded: false });
        expect(listed()).toEqual(['whale', 'edge', 'unpriced', 'group 2']);
    });

    it('is not there without dust', () => {
        mockAccounts = mockAccounts.filter(item => !['crumb', 'empty'].includes(item.wallet.id));
        mockHarness.render();
        expect(listed()).toEqual(['whale', 'edge', 'unpriced']);
        expect(group()).toBeUndefined();
    });

    it('is the whole list when every account is dust, and the sum stays', () => {
        mockAccounts = [account('crumb', ready(MIN_STAKE - 1n)), account('empty', ready(0n))];
        mockHarness.render();
        expect(listed()).toEqual(['group 2']);
        expect(find('HeroBalance')).toBeDefined();
    });

    it('keeps the total, its line and the error pinned above the list, the same open or folded', () => {
        const pinned = () =>
            elements(find('ScreenWrapper').props.children).filter(
                node => node.type === 'View' || node.type === 'List'
            )[0];
        expect(pinned().type).toBe('View');
        expect(elements(pinned()).some(node => node.type === 'HeroBalance')).toBe(true);
        expect(list().ListHeaderComponent).toBeUndefined();
        const shown = find('HeroBalance').props.parts;
        const line = elements(pinned()).find(node => node.type === 'Text').props.children;
        group().props.onPress();
        mockHarness.render();
        expect(find('HeroBalance').props.parts).toEqual(shown);
        expect(elements(pinned()).find(node => node.type === 'Text').props.children).toEqual(line);
    });

    it('stores nothing: the group’s state lives and dies with the page', () => {
        const storage = jest.requireMock('@/src/lib/storage');
        group().props.onPress();
        mockHarness.render();
        expect(storage.getData).not.toHaveBeenCalled();
        expect(storage.storeData).not.toHaveBeenCalled();
    });

    it('keeps the line for a portfolio with no account in it', () => {
        mockAccounts = [];
        mockHarness.render();
        expect(list().ListEmptyComponent.props.children).toBe(
            'Every account is hidden from the portfolio.'
        );
    });
});

describe('the Portfolio page and the one Wallet tab', () => {
    /** A ready row whose figures can be drawn: nothing free, no positions. */
    const drawable = (totalRao: bigint): AccountRow =>
        ({
            kind: 'ready',
            snapshot: { unstakedRao: 0n, stakeInfo: [], basket: null, observedAt: 1 },
            valuation: { totalRao, knownRao: totalRao, positions: [] },
        }) as unknown as AccountRow;
    const select = async (id: string) => {
        const index = list().data.findIndex(
            (item: any) => item.kind === 'account' && item.account.wallet.id === id
        );
        const row = elements(drawn(index)).find(node => node.type === 'Row');
        row.props.onPress();
        await mockHarness.flush();
    };

    beforeEach(() => {
        mockAccounts = [account('whale', drawable(10n * MIN_STAKE))];
        mockHarness.render();
    });

    it('reads the accounts only while it is the page in view', () => {
        expect(mockOverviewInput).toEqual({ enabled: true });
        mockFocused = false;
        mockHarness.render();
        expect(mockOverviewInput).toEqual({ enabled: false });
    });

    it('returns to the one Wallet tab once the switch succeeded', async () => {
        await select('whale');
        expect(mockSwitched).toEqual(['whale']);
        // popTo, never navigate: a second Main in the stack would sit under the first.
        expect(mockNavigation.popTo).toHaveBeenCalledTimes(1);
        expect(mockNavigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
        expect(mockNavigation.navigate).not.toHaveBeenCalled();
    });

    it('stays, saying so on its line, when the switch failed', async () => {
        mockSwitchFails = true;
        await select('whale');
        expect(mockNavigation.popTo).not.toHaveBeenCalled();
        // The sentence now rides an InlineNotice, the house surface for errors.
        expect(
            all().some(node => node.props?.text === 'Could not switch accounts. Try again.')
        ).toBe(true);
    });

    it('shows the loading state, not skeletons, until every account has answered', () => {
        mockAccounts = [account('whale', { kind: 'loading' } as AccountRow)];
        mockHarness.render();
        expect(find('LoadingState')?.props.status).toBe('loading');
        expect(find('List')).toBeUndefined();
        expect(find('BalanceSkeleton')).toBeUndefined();
        // One account read live while another is still out: still the loading state.
        mockAccounts = [
            account('whale', drawable(MIN_STAKE)),
            account('minnow', { kind: 'loading' } as AccountRow),
        ];
        mockHarness.render();
        expect(find('LoadingState')?.props.status).toBe('loading');
        expect(find('List')).toBeUndefined();
        mockAccounts = [account('whale', drawable(MIN_STAKE))];
        mockHarness.render();
        expect(find('LoadingState')).toBeUndefined();
        expect(find('List')).toBeDefined();
    });
});

describe('the Portfolio total over the list', () => {
    const theme = jest.requireActual('@/src/theme') as typeof import('@/src/theme');
    const flat = (node: any) =>
        Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));

    it('lines the total up with the rows’ marks, the title gap parting it from them', () => {
        const pinned = elements(find('ScreenWrapper').props.children).filter(
            node => node.type === 'View' || node.type === 'List'
        )[0];
        const card = elements(pinned.props.children).find(
            node => node.type === 'View' && elements(node).some(item => item.type === 'HeroBalance')
        );
        // The rows inset their marks by the list step; the total takes the same, and no top
        // inset of its own: the header's gap is above it, the pinned block's one gap below.
        expect(flat(card).paddingHorizontal).toBe(theme.spacing.md);
        expect(flat(card).paddingTop).toBeUndefined();
        expect(flat(card).paddingVertical).toBeUndefined();
        expect(flat(pinned).marginBottom).toBe(theme.appLayout.titleGap);
        // The rows run on the page's own gutter: the list adds no inset of its own.
        expect(flat({ props: { style: list().contentContainerStyle } }).paddingHorizontal).toBe(
            undefined
        );
    });

    it('stands the total one title gap under the title and one over the list, nothing more', () => {
        const pinned = elements(find('ScreenWrapper').props.children).filter(
            node => node.type === 'View' || node.type === 'List'
        )[0];
        const card = elements(pinned.props.children).find(
            node => node.type === 'View' && elements(node).some(item => item.type === 'HeroBalance')
        );
        for (const style of [flat(pinned), flat(card)])
            for (const side of [
                'paddingTop',
                'marginTop',
                'paddingVertical',
                'marginVertical',
                'padding',
                'margin',
            ])
                expect(style[side] ?? 0).toBe(0);
        expect(flat(pinned)).toEqual({ marginBottom: theme.appLayout.titleGap });
    });
});
