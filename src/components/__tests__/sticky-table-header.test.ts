/**
 * The detailed table's pinned header, drawn through the real useStickyTable with the theme's
 * own styles: a filled surface on the screen's ground, it draws its edge as a line of its own
 * over its slice of the wash, in the strip it reserves for it, and not as a border.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { SEPARATOR_WIDTH, SeparatorLine } from '@/src/components/ui/SeparatorLine';
import { GroundFill } from '@/src/components/ui/ScreenGround';
import { colorPalettes, spacing } from '@/src/theme';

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
    StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: 1, width: 390, height: 844 }),
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { ScrollView: 'AnimatedScroll' },
    scrollTo: () => undefined,
    useAnimatedRef: () => ({ current: null }),
    useAnimatedScrollHandler: () => undefined,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').colorPalettes.dark }),
}));
jest.mock('@/src/components/ui/ScreenGround', () => ({ GroundFill: 'GroundFill' }));
jest.mock('@/src/components/LoadingSpinner', () => ({ LoadingSpinner: 'Spinner' }));
jest.mock('@/src/components/ui/HorizontalScrollHint', () => ({ HorizontalScrollHint: 'Hint' }));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ SkeletonBox: 'Skeleton' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/SortHeaderLabel', () => ({ SortHeaderLabel: 'SortHeaderLabel' }));

const { useStickyTable } = require('../Table') as typeof import('../Table');

const flat = (style: unknown): Record<string, unknown> =>
    Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
const column = (key: string) => ({ key, title: key.toUpperCase(), width: 80, render: () => key });

it('draws the pinned header’s edge as its own line over the wash, in the strip it reserves', () => {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() =>
        useStickyTable({
            data: [{ id: 'a' }],
            frozenColumn: column('name') as any,
            scrollableColumns: [column('price')] as any,
            keyExtractor: (item: { id: string }) => item.id,
        })
    );
    const header = mockHarness.output.header;
    const parts = [header.props.children].flat().filter(Boolean);
    // Its slice of the wash first, its edge line last, drawn over everything in between.
    expect(parts[0].type).toBe(GroundFill);
    expect(parts[parts.length - 1].type).toBe(SeparatorLine);
    const own = flat(header.props.style);
    expect(own.borderBottomWidth).toBeUndefined();
    expect(own.paddingBottom).toBeGreaterThanOrEqual(SEPARATOR_WIDTH);
    expect(own.backgroundColor).toBe(colorPalettes.dark.background.primary);
    mockHarness.unmount();
});

it('titles every column through the one sort label, on one line', () => {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() =>
        useStickyTable({
            data: [{ id: 'a' }],
            frozenColumn: column('name') as any,
            scrollableColumns: [column('price'), column('change')] as any,
            keyExtractor: (item: { id: string }) => item.id,
        })
    );
    const nodes: any[] = [];
    const visit = (node: any): void => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) return node.forEach(visit);
        nodes.push(node);
        visit(node.props?.children);
    };
    visit(mockHarness.output.header);
    const titles = nodes.filter(node => node.type === 'SortHeaderLabel');
    expect(titles.map(title => [title.props.title, title.props.wrap])).toEqual([
        ['NAME', undefined],
        ['PRICE', undefined],
        ['CHANGE', undefined],
    ]);
    // No title of its own beside them: the header's words are the label's alone.
    expect(nodes.some(node => node.type === 'Text')).toBe(false);
    mockHarness.unmount();
});

it('stands the first column on the parent edge, header and rows: only its far side is padded', () => {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() =>
        useStickyTable({
            data: [{ id: 'a' }],
            frozenColumn: column('name') as any,
            scrollableColumns: [column('price'), column('change')] as any,
            keyExtractor: (item: { id: string }) => item.id,
        })
    );
    const walk = (node: any): any[] =>
        !node || typeof node !== 'object'
            ? []
            : Array.isArray(node)
              ? node.flatMap(walk)
              : [node, ...walk(node.props?.children)];
    const { header, body } = mockHarness.output;
    const title = walk(header).find(node => node.props?.accessibilityLabel === 'Sort by NAME');
    const row = walk(body).find(node => node.props?.frozenColumn);
    const cell = walk(row.type.type(row.props)).find(node => node.props?.style)!;
    for (const style of [flat(title.props.style), flat(cell.props.style)]) {
        for (const side of ['padding', 'paddingHorizontal', 'paddingLeft', 'paddingStart'])
            expect(style[side] ?? 0).toBe(0);
        expect(style.paddingRight).toBe(spacing.sm);
    }
    // The scrolling pane is its columns' width and the same air after the last of them.
    const pane = walk(body).find(
        node => typeof node.props?.style?.width === 'number' && node.props.children?.length
    );
    expect(pane.props.style.width).toBe(80 + 80 + spacing.sm);
    mockHarness.unmount();
});
