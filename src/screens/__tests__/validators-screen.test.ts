/**
 * The validators list, drawn through the real ValidatorsScreen with the theme's own styles:
 * its column header pins over the list, and as a filled surface on the screen's ground it
 * draws its edge as a line of its own over its slice of the wash, in the strip it reserves,
 * not as a border.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { SEPARATOR_WIDTH, SeparatorLine } from '@/src/components/ui/SeparatorLine';
import { colorPalettes } from '@/src/theme';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
}));
jest.mock('react-native', () => ({
    Animated: { FlatList: 'AnimatedList' },
    StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
    Text: 'Text',
    View: 'View',
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').colorPalettes.dark }),
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ActionSearchHeader', () => ({ ActionSearchHeader: 'Header' }));
jest.mock('@/src/components/ui/ScreenGround', () => ({
    GroundFill: 'GroundFill',
    StickyGround: 'StickyGround',
    StickyGroundHeader: 'StickyGroundHeader',
    useStickyGroundY: () => ({ source: null, listRef: () => undefined }),
}));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'LoadingState' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ SkeletonBox: 'Skeleton' }));
jest.mock('@/src/components/ui/ValidatorRow', () => ({
    ValidatorRow: 'ValidatorRow',
    ValidatorSortTitles: 'SortTitles',
    useValidatorColumnWidths: () => ({}),
}));
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({
    useTaoUsdPrice: () => ({ taoUsdPrice: 400 }),
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({ fxNumber: 1, meta: { symbol: '$', code: 'usd' } }),
}));
jest.mock('@/src/hooks/useUsdToggle', () => ({ useUsdToggle: () => ({ isUsdMode: false }) }));
jest.mock('@/src/backendless/useRootValidators', () => ({
    useRootValidators: () => ({
        validators: [],
        loading: false,
        failed: false,
        refresh: jest.fn(),
    }),
}));
jest.mock('@/src/backendless/useEstimatedRootApy', () => ({
    useEstimatedRootApy: () => ({ value: 4.2, settled: true, help: 'root-apy' }),
}));
jest.mock('@/src/lib/currency-preference', () => ({ formatCompactTaoUsdPresentation: () => '' }));

const { ValidatorsScreen } = require('../ValidatorsScreen') as typeof import('../ValidatorsScreen');

const flat = (style: unknown): Record<string, unknown> =>
    Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

it('draws the pinned column header’s edge as its own line over the wash, in the strip it reserves', () => {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => ValidatorsScreen());
    const list = walk(mockHarness.output).find(node => node.type === 'AnimatedList');
    expect(list.props.stickyHeaderIndices).toEqual([0]);
    const header = list.props.ListHeaderComponent;
    const parts = [header.props.children].flat().filter(Boolean);
    // Its slice of the wash first, pinned with it; its edge line last, over the rest.
    expect(parts[0]).toMatchObject({ type: 'GroundFill', props: { sticky: true } });
    expect(parts[parts.length - 1].type).toBe(SeparatorLine);
    const own = flat(header.props.style);
    expect(own.borderBottomWidth).toBeUndefined();
    expect(own.paddingBottom).toBeGreaterThanOrEqual(SEPARATOR_WIDTH);
    expect(own.backgroundColor).toBe(colorPalettes.dark.background.primary);
    mockHarness.unmount();
});
