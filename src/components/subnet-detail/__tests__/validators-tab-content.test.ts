/**
 * The subnet page's Vals tab draws the sort it is handed: the sort lives with the page, so a
 * sort of the tab's own would be forgotten each time the tab is left.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    View: 'View',
}));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/LoadingSpinner', () => ({ LoadingSpinner: 'Spinner' }));
jest.mock('@/src/components/ui/PaginatedListShell', () => ({ ListErrorState: 'ListError' }));
jest.mock('@/src/components/ui/ValidatorRow', () => ({
    ValidatorRow: 'ValidatorRow',
    ValidatorSortTitles: 'SortTitles',
    useValidatorColumnWidths: () => ({}),
}));
jest.mock('@/src/backendless/useValidatorIdentities', () => ({
    useValidatorIdentities: () => ({ identities: [] }),
}));
const mockApy = { data: [] as unknown[], failed: false, loading: false, refresh: jest.fn() };
jest.mock('@/src/hooks/useCachedFeed', () => ({ useCachedFeed: () => mockApy }));
jest.mock('@/src/lib/cached-feed', () => ({ awaitsFirstData: () => false }));
jest.mock('@/src/lib/tao-api-service', () => ({ fetchLatestValidatorApy: jest.fn() }));
jest.mock('@/src/lib/validator-feeds', () => ({ validatorApyFeed: {} }));
jest.mock('@/src/lib/validator-lists', () => ({
    ...jest.requireActual('@/src/lib/validator-lists'),
    buildSubnetValidators: () => [
        { hotkey: '5A', name: 'Alpha', logoUrl: '', apy: 0.05, stake: 300 },
        { hotkey: '5B', name: 'Bravo', logoUrl: '', apy: 0.2, stake: 100 },
        { hotkey: '5C', name: 'Charlie', logoUrl: '', apy: 0.1, stake: 200 },
    ],
}));
jest.mock('@/src/lib/format-utils', () => ({ formatCompactNumber: (n: number) => String(n) }));
jest.mock('@/src/theme', () => ({
    spacing: {},
    textStyles: () => ({}),
    useTheme: () => ({ colors: { text: {} } }),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/CopyGlyph', () => ({ COPY_ADDRESS_HINT: 'copies' }));
jest.mock('@/src/hooks/useCopyValue', () => ({ useCopyValue: () => jest.fn() }));

const { ValidatorsTabContent } =
    require('../ValidatorsTabContent') as typeof import('../ValidatorsTabContent');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const nodes = () => walk(mockHarness.output);
const order = () =>
    nodes()
        .filter(node => node.type === 'ValidatorRow')
        .map(node => node.props.hotkey);
const titles = () => nodes().find(node => node.type === 'SortTitles').props;

let props: any;
const render = () => mockHarness.render(() => ValidatorsTabContent(props));
beforeEach(() => {
    mockHarness = new ReactHookHarness();
    props = {
        netuid: 5,
        symbol: 'α',
        sort: { key: 'stake', direction: 'desc' },
        onSort: jest.fn(),
    };
    render();
});
afterEach(() => mockHarness.unmount());

describe('the subnet’s validators tab', () => {
    it('draws the sort it is handed, and keeps none of its own', () => {
        expect(titles().sort).toEqual({ key: 'stake', direction: 'desc' });
        expect(order()).toEqual(['5A', '5C', '5B']);
        // A tap on a title asks the page; nothing moves until the page hands the sort back.
        titles().onSort('apy');
        expect(props.onSort).toHaveBeenCalledWith({ key: 'apy', direction: 'desc' });
        render();
        expect(titles().sort).toEqual({ key: 'stake', direction: 'desc' });
        expect(order()).toEqual(['5A', '5C', '5B']);
        props.sort = { key: 'apy', direction: 'desc' };
        render();
        expect(titles().sort).toEqual({ key: 'apy', direction: 'desc' });
        expect(order()).toEqual(['5B', '5C', '5A']);
        // Left and come back to, it draws again what the page holds.
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        render();
        expect(order()).toEqual(['5B', '5C', '5A']);
    });
});
