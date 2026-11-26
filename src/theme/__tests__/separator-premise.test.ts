import fs from 'fs';
import path from 'path';
import { Divider } from '@/src/components/ui/Divider';
import { PinnedHeaderBand } from '@/src/components/ui/PinnedHeaderBand';
import { SEPARATOR_WIDTH, SeparatorLine } from '@/src/components/ui/SeparatorLine';
import { SubnetTableHeader } from '@/src/components/ui/SubnetTableHeader';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { modeTabBarStyles } from '@/src/navigation/tab-bar-styles';
import { appLayout, colorPalettes, spacing, type ColorPalette } from '@/src/theme';

let mockColors: ColorPalette;
let mockHarness: ReactHookHarness<any>;
jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble()
);
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles, absoluteFill: { position: 'absolute' } },
    View: 'View',
    TouchableOpacity: 'Touch',
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('@/src/components/ui/ScreenGround', () => ({ GroundFill: 'GroundFill' }));
jest.mock('@/src/components/ui/SortHeaderLabel', () => ({ SortHeaderLabel: 'SortHeaderLabel' }));
jest.mock('@/src/components/SubnetLogo', () => ({
    SUBNET_LOGO_DIMENSIONS: { md: { width: 24, height: 24 } },
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));

const MODES = ['dark', 'light'] as const;
const flat = (style: unknown): Record<string, unknown> =>
    Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
const childrenOf = (node: any): any[] => [node?.props?.children].flat(Infinity).filter(Boolean);
function find(node: any, match: (node: any) => boolean): any {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) return node.map(child => find(child, match)).find(Boolean) ?? null;
    if (match(node)) return node;
    return find(node.props?.children, match);
}
/** The edge line a surface ends on, drawn as the line component draws it. */
function edgeOf(surface: any) {
    const last = childrenOf(surface).pop();
    expect(last.type).toBe(SeparatorLine);
    return { tone: last.props.tone ?? 'line', drawn: flat(SeparatorLine(last.props).props.style) };
}

/**
 * One horizontal line per ground, from one source: `colors.separator`. Content — lists,
 * pinned headers, footers — draws its lines in `separator.line`; the chrome — the tab bar's
 * edge, the fields docked into it, the title band — in `separator.chrome`; the dots between
 * rows in `separator.dots`. Each is the page's ink seen through at a set strength, so it
 * reads the same step from whatever lies under it — a washed ground, a card, a sheet —
 * where a solid grey turns into a darker seam on a wash.
 *
 * One canon per ground is the premise this guards: a second line colour on the same
 * surface is small enough to survive review and obvious once two of them sit on the
 * same screen.
 */
const SRC = path.join(__dirname, '..', '..');
const CANON = 'colors.separator.line';
const CHROME_CANON = 'colors.separator.chrome';

/**
 * Everything the eye reads as a line — a divider, a header underline, the seam beside a
 * frozen column, the outline of a button or a box — wears the canon. These are the only
 * places left holding the border tokens, each for a reason of its own.
 */
const NOT_A_LINE = new Map<string, string>([
    [
        'components/swap/DetailsGroup.tsx:totalRow',
        'the sum rule over a Total, the one line a details group draws',
    ],
    ['components/BottomModal.tsx:handle', 'the sheet grab bar, kept as its own accent'],
    ['components/DeveloperField.tsx:input', "a field's own underline, not a separator"],
    ['components/community/FearGreedModalContent.tsx:componentTrack', 'a gauge track, not a rule'],
    ['components/ui/PinEntry.tsx:dot', 'an empty PIN dot’s outline, not a rule'],
    ['components/ui/OrbitSpinner.tsx:unknown', 'the spinner ring, drawn outside a style block'],
    ['screens/HalvingsScreen.tsx:track', 'the issuance bar, the Fear & Greed track’s twin'],
    ['components/TaoMarketStats.tsx:track', 'the supply bar, the Halvings bar’s twin'],
]);

/** The one divider that runs down rather than across, between two inline actions. */
const VERTICAL_DIVIDERS = new Set(['components/ui/EntryActions.tsx:divider']);

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === '__tests__' || entry.name === '__mocks__'
                ? []
                : sourceFiles(full);
        }
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
}

/** The style key a match sits under, whether the sheet is indented or all on one line. */
function styleKeyAt(lines: string[], index: number, column: number): string {
    const sameLine = [...lines[index].slice(0, column).matchAll(/(\w+): \{/g)].pop();
    if (sameLine) return sameLine[1];
    for (let back = index - 1; back >= 0; back -= 1) {
        const blocks = [...lines[back].matchAll(/(\w+): \{/g)];
        if (blocks.length) return blocks[blocks.length - 1][1];
    }
    return 'unknown';
}

function scan(pattern: RegExp): string[] {
    return sourceFiles(SRC).flatMap(file => {
        const relative = path.relative(SRC, file);
        return fs
            .readFileSync(file, 'utf8')
            .split('\n')
            .flatMap((line, index) =>
                [...line.matchAll(pattern)].map(
                    match =>
                        `${relative}:${styleKeyAt(
                            fs.readFileSync(file, 'utf8').split('\n'),
                            index,
                            match.index ?? 0
                        )}`
                )
            );
    });
}

describe('every line is the tab bar line', () => {
    it('sees the whole tree, so it cannot pass by looking at nothing', () => {
        expect(sourceFiles(SRC).length).toBeGreaterThan(200);
    });

    it('draws the bar itself from the chrome canon', () => {
        for (const mode of MODES) {
            const colors = colorPalettes[mode];
            const { bar } = modeTabBarStyles(colors);
            expect(bar.borderTopColor).toBe(colors.separator.chrome);
            expect(bar.borderTopWidth).toBe(1);
        }
    });

    it('lets only the chrome wear the chrome canon', () => {
        // The chrome line belongs to the chrome alone: the raised bar and the fields
        // docked into its edge — Ask Savant's dock. The
        // ghost shapes that borrowed it — the swap's amount cards, briefly the
        // wallet's tiles — died as a species
        // (2026-09-24): fields wear the ecosystem's filled ground and
        // commands wear the tint capsule, so anywhere else this line would be a
        // third gray competing with the canon.
        const wearers = scan(/(?:\w*[Cc]olor): colors\.separator\.chrome/g);
        expect(wearers.sort()).toEqual([
            'components/DockedField.tsx:tabBarSeam',
            // The line drawn over a wash, in its chrome tone (the title band's).
            'components/ui/SeparatorLine.tsx:chrome',
            'navigation/tab-bar-styles.ts:bar',
        ]);
        // The pinned title band is the tab bar's twin at the other end of the screen, and
        // wears the twin's own line (2026-09-24) — drawn over its wash.
        for (const mode of MODES) {
            mockColors = colorPalettes[mode];
            const edge = edgeOf(PinnedHeaderBand({ children: 'Title' }));
            expect(edge.tone).toBe('chrome');
            expect(edge.drawn.backgroundColor).toBe(mockColors.separator.chrome);
        }
        // The Ask field's rim is an outline round a control, not a line: the solid token.
        expect(scan(/(?:\w*[Cc]olor): colors\.border\.chrome/g)).toEqual([
            'components/savant/AskSavantField.tsx:field',
        ]);
    });

    it('draws no line from a surface colour', () => {
        // A surface's own colour as a line is solid: on a wash it is the grey seam this
        // whole family replaced.
        expect(scan(/border(?:Top|Bottom)Color: colors\.background\.\w+/g)).toEqual([]);
    });

    it('leaves the outlines of controls on their own token', () => {
        // Round a button, a field, a chip or a box — the shape of a control on a card or
        // in a sheet, not a line that separates; they keep the solid surface step.
        expect(scan(/borderColor: colors\.background\.tertiary/g).sort()).toEqual(
            [
                'components/AlertsModal.tsx:cancelButton',
                'components/AlertsModal.tsx:conditionButton',
                'components/AlertsModal.tsx:metricGridItem',
                'components/AlertsModal.tsx:priceInput',
                'components/DateRangeSelector.tsx:button',
                'components/swap/SwapTransactionDetails.tsx:pairLogo',
            ].sort()
        );
    });

    it('spends a border token only where nothing reads as a line', () => {
        const offenders = scan(/(?:\w*[Cc]olor): colors\.border\.(?:light|medium)/g);
        expect(offenders.sort()).toEqual([...NOT_A_LINE.keys()].sort());
    });

    it('fills every divider with the canon', () => {
        const dividers = sourceFiles(SRC).flatMap(file => {
            const relative = path.relative(SRC, file);
            const text = fs.readFileSync(file, 'utf8');
            return [
                ...text.matchAll(
                    /(\w*[Dd]ivider|\w*[Ss]eparator|hr): \{[^}]*?backgroundColor: (colors\.[\w.]+)/g
                ),
            ]
                .filter(match => match[2] !== CANON)
                .map(match => `${relative}:${match[1]}`);
        });
        expect(dividers.filter(place => !VERTICAL_DIVIDERS.has(place))).toEqual([]);
    });

    it('gives no divider a veil to hide behind', () => {
        const veiled = sourceFiles(SRC).flatMap(file => {
            const relative = path.relative(SRC, file);
            return [
                ...fs
                    .readFileSync(file, 'utf8')
                    .matchAll(/(\w*[Dd]ivider|\w*[Ss]eparator|hr): \{[^}]*?opacity:/g),
            ].map(match => `${relative}:${match[1]}`);
        });
        expect(veiled).toEqual([]);
    });
});

/**
 * Lines drawn as a border that are not between two rows of a list, each for a reason of
 * its own: an underline under a header or a field, a table's grid. Every line between two
 * rows is the one `Divider`, which starts where the rows' text starts and ends where their
 * content ends — a row's own bottom border can do neither, and draws under the last row.
 */
const NOT_A_ROW_DIVIDER = new Map<string, string>([
    ['components/DeveloperField.tsx:input', "a field's own underline"],
    ['components/AlertsModal.tsx:formHeader', "a form card's header"],
    ['components/ui/MarketHighlights.tsx:rankingHeader', "a block title's underline"],
]);

/*
 * Filled surfaces laid on the screen's ground — a pinned header, the title band — draw
 * their edge as a SeparatorLine over their slice of the wash: a border would sit under
 * the slice and mix with the solid fill. The title band and the subnet table header are
 * drawn below; the subnet page's pinned header in subnet-detail-stale-answers, the
 * validators' column header in validators-screen and the detailed table's header in
 * sticky-table-header.
 */

/** Solid rules that are not between rows of a list, each drawn where it stands. */
const NOT_A_LIST_LINE = new Map<string, string>([
    ['components/savant/chatStyles.ts:hr', 'a markdown rule, styled for the renderer'],
]);

describe('every line between two rows is the one Divider', () => {
    it('draws the Divider as round dots in the border step', () => {
        // Dots, not a rule: a dot covers a fraction of a rule's pixels, so it takes the
        // step above the canon to be seen at all.
        for (const mode of MODES) {
            mockColors = colorPalettes[mode];
            mockHarness = new ReactHookHarness();
            const across = find(Divider({}), node => node.type === 'Line');
            // Down a grid's seam: the column measures its height, then draws the same dots.
            const column = Divider({ vertical: true }) as any;
            mockHarness.render(() => column.type(column.props));
            mockHarness.output.props.onLayout({ nativeEvent: { layout: { height: 60 } } });
            mockHarness.render();
            const down = find(mockHarness.output, node => node.type === 'Line');
            for (const line of [across, down]) {
                expect(line.props.stroke).toBe(mockColors.separator.dots);
                expect(line.props.strokeLinecap).toBe('round');
                // A zero-length dash with a round cap is a dot; the gap is wider than a dot.
                const [dash, gap] = line.props.strokeDasharray;
                expect(dash).toBe(0);
                expect(gap).toBeGreaterThan(line.props.strokeWidth);
            }
        }
    });

    it('leaves a bottom border only where it is not between rows', () => {
        const borders = scan(/borderBottomWidth: (?:1\b|componentSizes\.stroke\b)/g);
        expect(borders.sort()).toEqual([...NOT_A_ROW_DIVIDER.keys()].sort());
    });

    it('draws the edge of a surface on the ground over its wash, in the same geometry', () => {
        mockColors = colorPalettes.dark;
        const surfaces = {
            'the title band': PinnedHeaderBand({ children: 'Title' }),
            'a subnet table header': SubnetTableHeader({ columns: [] }),
        };
        for (const [name, surface] of Object.entries(surfaces)) {
            const edge = edgeOf(surface);
            // A view of its own along the bottom, not the surface's border.
            expect({ name, ...edge.drawn }).toMatchObject({
                name,
                position: 'absolute',
                bottom: 0,
                left: 0,
                right: 0,
                height: SEPARATOR_WIDTH,
            });
            const own = flat((surface as any).props.style);
            expect(own.borderBottomWidth).toBeUndefined();
            // The strip the border took is reserved as padding: nothing moves by a pixel.
            expect(own.paddingBottom).toBeGreaterThanOrEqual(SEPARATOR_WIDTH);
        }
    });

    it('closes the title band with its own strip and line, not a second title gap', () => {
        for (const mode of MODES) {
            mockColors = colorPalettes[mode];
            const band = flat((PinnedHeaderBand({ children: 'Title' }) as any).props.style);
            // A breath under the title row, then the strip the edge line is drawn in.
            expect(band.paddingBottom).toBe(spacing.xs + SEPARATOR_WIDTH);
            expect(band.paddingBottom).toBeLessThan(appLayout.titleGap);
            for (const side of ['marginBottom', 'marginVertical', 'margin', 'paddingVertical'])
                expect(band[side] ?? 0).toBe(0);
        }
    });

    it('lets no list draw its own divider', () => {
        const handDrawn = sourceFiles(SRC).flatMap(file => {
            const relative = path.relative(SRC, file);
            return [
                ...fs
                    .readFileSync(file, 'utf8')
                    .matchAll(/(\w*[Dd]ivider|\w*[Ss]eparator|hr): \{[^}]*?height: 1\b/g),
            ].map(match => `${relative}:${match[1]}`);
        });
        expect(handDrawn.filter(place => !NOT_A_LIST_LINE.has(place))).toEqual([]);
    });
});

describe('the subnet table header’s titles', () => {
    it('titles each column through the one sort label, on one line, and draws no text of its own', () => {
        mockColors = colorPalettes.dark;
        const column = (key: string, at: 'subnet' | 'price') => ({
            key,
            title: key.toUpperCase(),
            column: at,
            accessibilityLabel: key,
            sort: { indicator: '' as const, selected: false, valueText: '' },
            onPress: jest.fn(),
        });
        const header = SubnetTableHeader({
            columns: [column('name', 'subnet'), column('price', 'price')],
        });
        const nodes: any[] = [];
        const visit = (node: any): void => {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) return node.forEach(visit);
            nodes.push(node);
            visit(node.props?.children);
        };
        visit(header);
        const titles = nodes.filter(node => node.type === 'SortHeaderLabel');
        expect(
            titles.map(title => [title.props.title, title.props.align, title.props.wrap])
        ).toEqual([
            ['NAME', 'left', undefined],
            ['PRICE', 'right', undefined],
        ]);
        expect(nodes.some(node => node.type === 'Text')).toBe(false);
    });
});
