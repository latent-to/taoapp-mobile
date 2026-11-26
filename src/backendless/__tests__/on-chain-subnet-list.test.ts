/**
 * The Subnets tab on a network with no analytics (`OnChainSubnetList`), the chain's own list
 * (off Finney), drawn with its hooks and children stood in: each subnet's row stands on the
 * shared list row height with nothing inside raising it, and its price shrinks to fit its
 * column rather than wrap mid-number; it opens on its notice right under the pinned band, and
 * its notice and a failed refresh keep their words off their own edges.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
}));
jest.mock('react-native', () => ({
    Animated: { FlatList: 'FlatList' },
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    Text: 'Text',
    TouchableOpacity: 'Touchable',
    View: 'View',
}));
jest.mock('@/src/components/ui/ActionSearchHeader', () => ({
    ActionSearchHeader: 'ActionSearchHeader',
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'ScreenWrapper' }));
jest.mock('@/src/components/savant/savant-dock-state', () => ({
    useSavantFootPadding: (rest: number) => rest,
}));
jest.mock('@/src/components/SubnetLogo', () => ({ SubnetLogo: 'SubnetLogo' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/SubnetTableHeader', () => ({ SubnetTableHeader: 'TableHead' }));
jest.mock('@/src/components/ui/PinnedHeaderBand', () => ({ PinnedHeaderBand: 'Band' }));
jest.mock('@/src/components/ui/ScreenGround', () => ({
    StickyGround: 'StickyGround',
    StickyGroundHeader: 'StickyGroundHeader',
    useStickyGroundY: () => ({
        listRef: { current: null },
        onListLayout: () => undefined,
        onAboveLayout: () => undefined,
        onScroll: () => undefined,
        source: null,
    }),
}));
jest.mock('@/src/components/ui/WatchStarButton', () => ({ WatchStarButton: 'WatchStar' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/hooks/useSubnetWatchlist', () => ({
    useSubnetWatchlist: () => ({ watchlist: [], toggleWatch: jest.fn() }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/hooks/useSearchResetOnTabLeave', () => ({
    useSearchResetOnTabLeave: () => ({ query: '', setQuery: jest.fn(), key: 0 }),
}));
jest.mock('@/src/hooks/use-subtensor', () => ({
    useSubtensor: () => ({
        subnetTradeItems: [
            { netuid: 3, subnetName: 'Gamma', tokenSymbol: 'γ', price: 1234.5, alphaLiquidity: 10 },
        ],
        isSubnetTradeLoading: false,
        subnetTradeError: null,
    }),
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { figureFitProps, listRowHeight, spacing } from '@/src/theme';
import { flatStyle, innerFloor } from '@/src/lib/__tests__/row-floor';
import { OnChainSubnetList } from '../OnChainSubnetList';

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
/** The list as drawn, and the header it opens on. */
function draw(refreshError: string | null) {
    mockHarness.render(() =>
        OnChainSubnetList({
            networkGeneration: 1,
            networkId: 'testnet',
            refreshError,
            onRetryRefresh: jest.fn(),
        })
    );
    const list = walk(mockHarness.output).find(node => node.type === 'FlatList').props;
    return { list, head: list.ListHeaderComponent };
}

/** The first subnet's row, drawn as the list draws its cells (the columns row is index 0). */
function firstRow() {
    const { list } = draw(null);
    const cell = list.renderItem({ item: list.data[1], index: 1 });
    // A memoised row: drawn through the component it wraps.
    return cell.type.type(cell.props);
}

beforeEach(() => {
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('a subnet row on a network with no analytics', () => {
    it('stands on the shared list row height, with nothing inside raising it', () => {
        const row = firstRow();
        expect(row.props.testID).toBe('OnChainLiteSubnetRow-0');
        expect(flatStyle(row.props.style).minHeight).toBe(listRowHeight);
        expect(innerFloor(row)).toBeLessThanOrEqual(listRowHeight);
    });

    it('fits its price to its column, never wrapping the figure', () => {
        const price = walk(firstRow()).find(node => node.type === 'AmountText');
        expect(price.props.children).toBe('1,234.5000 τ');
        expect(price.props).toMatchObject(figureFitProps);
    });
});

describe('the chain’s Subnets list', () => {
    it('opens on its notice right under the pinned band: its own weight needs no gap', () => {
        const { list, head } = draw(null);
        for (const style of [flat(head.props.style), flat(list.contentContainerStyle)]) {
            for (const side of [
                'paddingTop',
                'marginTop',
                'paddingVertical',
                'marginVertical',
                'padding',
                'margin',
            ])
                expect(style[side] ?? 0).toBe(0);
        }
        const notice = [head.props.children].flat()[0];
        expect(walk(notice).some(node => node.type === 'Text')).toBe(true);
    });

    it('keeps the words of its notice and of a failed refresh off their own edges', () => {
        const { head } = draw('Refresh failed');
        const [notice, banner] = [head.props.children].flat();
        expect(walk(banner).some(node => node.props?.children === 'Refresh failed')).toBe(true);
        for (const block of [notice, banner]) {
            const style = flat(block.props.style);
            expect(style.paddingHorizontal).toBe(spacing.base);
            for (const side of ['paddingLeft', 'paddingRight', 'paddingStart', 'paddingEnd'])
                expect(style[side]).toBeUndefined();
        }
    });
});
