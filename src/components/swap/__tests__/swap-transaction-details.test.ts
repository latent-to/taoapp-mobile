/**
 * The swap's Transaction details: the closed row under the form and the sheet it opens.
 * A price that is not the pool's, read now, wears the warning wherever the trade is decided:
 * on its row in the sheet's one body (the live sheet and the frozen review alike) and on the
 * closed row under the form, while that row stands for a priced trade. While the page overlay
 * blocks the swap page, the details stay shut: the row is no live button however priced, an
 * open sheet closes, and it does not come back by itself once the page is free again.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { SwapPriceRow } from '@/src/lib/swap/price-impact';
import type { SwapExecution } from '@/src/lib/swap/execution';
import type { SwapSnapshot } from '@/src/lib/swap/types';

let mockHarness: ReactHookHarness<unknown>;
let mockReducedMotion = false;
/** The flashes started: each value set lit, then a timing back to rest. */
const mockFlashes: { toValue: number; duration: number }[] = [];
const mockLayoutAnimations = jest.fn();

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});
jest.mock('react-native', () => {
    class AnimatedValue {
        setValue() {}
    }
    return {
        StyleSheet: { create: (styles: unknown) => styles },
        Text: 'Text',
        View: 'View',
        TouchableOpacity: 'TouchableOpacity',
        LayoutAnimation: { configureNext: () => mockLayoutAnimations(), Presets: {} },
        Animated: {
            Value: AnimatedValue,
            timing: (_value: unknown, config: { toValue: number; duration: number }) => ({
                start: () =>
                    mockFlashes.push({ toValue: config.toValue, duration: config.duration }),
            }),
        },
        useWindowDimensions: () => ({ fontScale: 1 }),
    };
});
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => mockReducedMotion }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { text: {}, background: {} } }),
    alpha: {},
    componentSizes: {},
    spacing: {},
    stackFontScale: 1.5,
    textStyles: () => ({}),
    typography: { fontFamily: {}, fontSize: {} },
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'InlineNotice' }));
jest.mock('@/src/components/SubnetLogo', () => ({ SubnetLogo: 'SubnetLogo' }));
jest.mock('@/src/components/ui/SheetBlocks', () => ({ SheetBlocks: 'SheetBlocks' }));
jest.mock('@/src/components/swap/DetailsGroup', () => ({
    DetailsAccountRow: 'DetailsAccountRow',
    DetailsDisclosure: 'DetailsDisclosure',
    DetailsDisclosureRow: 'DetailsDisclosureRow',
    DetailsGroup: 'DetailsGroup',
    DetailsRow: 'DetailsRow',
    DetailsSubRow: 'DetailsSubRow',
    SwapFeesGroup: 'SwapFeesGroup',
}));

const { SwapDetailsBlocks } =
    require('@/src/components/swap/SwapDetailsBlocks') as typeof import('@/src/components/swap/SwapDetailsBlocks');
const { SwapTransactionDetails } =
    require('@/src/components/swap/SwapTransactionDetails') as typeof import('@/src/components/swap/SwapTransactionDetails');
const { SwapReviewSummary } =
    require('@/src/components/swap/SwapReviewSummary') as typeof import('@/src/components/swap/SwapReviewSummary');
const { TransactionDetailsRow } =
    require('@/src/components/ui/TransactionDetailsRow') as typeof import('@/src/components/ui/TransactionDetailsRow');

type Node = { type: unknown; key: string | null; props: Record<string, any> };
const flat = (node: any): Node[] =>
    node && typeof node === 'object'
        ? Array.isArray(node)
            ? node.flatMap(flat)
            : [
                  ...(node.type ? [node] : []),
                  ...[node.props?.children].flat(Infinity).flatMap(child => flat(child)),
              ]
        : [];
const find = (tree: unknown, type: unknown) => flat(tree).find(node => node.type === type);
/** Draws a child the harness does not descend into: these take no hooks of the harness's. */
const draw = (node: Node | undefined) => (node!.type as (props: unknown) => unknown)(node!.props);
const priceRows = (tree: unknown) =>
    flat(tree).filter(node => node.type === 'DetailsRow' && node.props.label === 'Price');

const SOURCE = { kind: 'netuid', netuid: 5 } as const;
const DEST = { kind: 'netuid', netuid: 9 } as const;
const EXECUTION: SwapExecution = {
    source: null,
    dest: null,
    allowPartial: false,
    mevShield: 'Off',
};
const LIVE: SwapPriceRow = { key: 'source', label: 'Apex', value: '0.0123 τ', live: true };
const STALE: SwapPriceRow = { key: 'dest', label: 'Targon', value: '0.0542 τ', live: false };
const UNSAID: SwapPriceRow = { key: 'dest', label: 'Targon', value: '0.0542 τ' };

const blocks = (prices: readonly SwapPriceRow[]) =>
    SwapDetailsBlocks({
        source: { side: SOURCE, name: 'Apex' },
        dest: { side: DEST, name: 'Targon' },
        impact: [],
        prices,
        protection: [],
        costs: [],
        totalFees: '0.001 τ',
        execution: EXECUTION,
        sourceTaoRate: null,
        sourceUnit: 'α',
        showValidators: false,
        expanded: false,
        onToggle: () => undefined,
        stacked: false,
        idPrefix: 'swap-details',
    });

const details = (props: { priceWarning?: boolean; state?: 'loading' | 'ready' }) =>
    mockHarness.render(() =>
        SwapTransactionDetails({
            priceWarning: props.priceWarning,
            source: SOURCE,
            dest: DEST,
            sourceName: 'Apex',
            destName: 'Targon',
            state: props.state ?? 'ready',
            totalRao: 1_000_000n,
            costs: [],
            execution: EXECUTION,
            sourceTaoRate: null,
            sourceUnit: 'α',
            showValidators: false,
            prices: [LIVE, STALE],
            impact: [],
            protection: [],
            warnings: [],
        })
    );

const SNAPSHOT: SwapSnapshot = {
    operation: 'swap',
    route: {
        operation: 'swap',
        selectedNetuid: 5,
        destinationNetuid: 9,
        unstakeAll: false,
        allPositions: false,
        usesMoveStake: false,
        protectedMoves: true,
    },
    source: SOURCE,
    dest: DEST,
    amountRao: 30_000_000n,
    actualTotalRao: 30_000_000n,
    outputRao: 1_120_000_000n,
    limitPriceRao: '6900000',
    limitPriceUnit: 'τ/α',
    slippagePercent: 0.3,
    sourceImpact: null,
    destImpact: null,
    priceRows: [LIVE, STALE],
    sourcePriceRao: 12_300_000n,
    destPriceRao: 54_200_000n,
    allowPartial: false,
    mevMode: 'off',
    address: '5Trader',
    hotkey: '5Hot',
    destHotkey: '5DestHot',
    batchEntries: [{ hotkey: '5Hot', amountRao: 30_000_000n }],
    fullExit: false,
    feeRao: 945_000n,
    feeComponents: [],
    feeKey: 'key',
    relay: null,
    personalRelay: null,
    quoteKey: 'quote',
    takenAt: 1_758_000_000_000,
};

describe('a price that is not the pool read now, in the swap sheet and on its row', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
    });
    afterEach(() => mockHarness.unmount());

    it('marks only the price row that is not live, by name', () => {
        const rows = priceRows(blocks([LIVE, STALE]));
        expect(rows.map(row => [row.props.value, row.props.warning])).toEqual([
            ['0.0123 τ', undefined],
            ['0.0542 τ', 'swap-price-not-live'],
        ]);
    });

    it('does not mark a row frozen before liveness was recorded', () => {
        const rows = priceRows(blocks([UNSAID]));
        expect(rows).toHaveLength(1);
        expect(rows[0].props.warning).toBeUndefined();
    });

    it('marks the stale price in the live sheet’s body', () => {
        const tree = details({ priceWarning: true });
        const rows = priceRows(draw(find(tree, SwapDetailsBlocks)));
        expect(rows.map(row => row.props.warning)).toEqual([undefined, 'swap-price-not-live']);
    });

    it('marks the stale price the frozen review recorded', () => {
        const tree = mockHarness.render(() =>
            SwapReviewSummary({
                snapshot: SNAPSHOT,
                sourceName: 'Apex',
                destName: 'Targon',
                sourceUnit: 'α',
                destUnit: 'β',
                payerNames: {} as never,
                validatorNames: new Map(),
            })
        );
        const rows = priceRows(draw(find(tree, SwapDetailsBlocks)));
        expect(rows.map(row => row.props.warning)).toEqual([undefined, 'swap-price-not-live']);
    });

    it('wears the (!) on the closed row of a priced trade, and says it to VoiceOver', () => {
        const row = draw(find(details({ priceWarning: true }), TransactionDetailsRow)) as Node;
        expect(row.props.accessibilityLabel).toBe('Transaction details, price not live');
        expect(find(row, 'HelpHint')?.props.topic).toBe('swap-price-not-live');
    });

    it('keeps the closed row plain while no price is stale', () => {
        const row = draw(find(details({ priceWarning: false }), TransactionDetailsRow)) as Node;
        expect(row.props.accessibilityLabel).toBe('Transaction details');
        expect(find(row, 'HelpHint')).toBeUndefined();
    });

    it('does not wear the (!) on a row with nothing priced behind it yet', () => {
        const row = draw(
            find(details({ priceWarning: true, state: 'loading' }), TransactionDetailsRow)
        ) as Node;
        expect(row.props.accessibilityLabel).toBe('Transaction details');
        expect(find(row, 'HelpHint')).toBeUndefined();
    });

    it('opens for a sentence of its own before the trade is priced, but warns only once it is', () => {
        const row = (state: 'loading' | 'ready') =>
            TransactionDetailsRow({
                state,
                onPress: () => undefined,
                hasNote: true,
                warning: { topic: 'swap-price-not-live', spoken: 'price not live' },
            }) as unknown as Node;
        // Still being priced: the row opens for the slider's sentence, with no (!) yet.
        expect(row('loading').props.disabled).toBe(false);
        expect(row('loading').props.accessibilityLabel).toBe('Transaction details');
        expect(find(row('loading'), 'HelpHint')).toBeUndefined();
        // Priced: the (!) is worn and said.
        expect(row('ready').props.accessibilityLabel).toBe('Transaction details, price not live');
        expect(find(row('ready'), 'HelpHint')?.props.topic).toBe('swap-price-not-live');
    });
});

describe('the frozen review under Reduce Motion', () => {
    let snapshot: SwapSnapshot;
    const review = () =>
        SwapReviewSummary({
            snapshot,
            sourceName: 'Apex',
            destName: 'Targon',
            sourceUnit: 'α',
            destUnit: 'β',
            payerNames: {} as never,
            validatorNames: new Map(),
        });
    beforeEach(() => {
        mockReducedMotion = true;
        mockFlashes.length = 0;
        mockLayoutAnimations.mockClear();
        snapshot = SNAPSHOT;
        mockHarness = new ReactHookHarness();
        mockHarness.render(review);
    });
    afterEach(() => {
        mockHarness.unmount();
        mockReducedMotion = false;
    });

    it('still flashes a figure that changed: a colour signal is not motion', () => {
        expect(mockFlashes).toEqual([]);
        snapshot = { ...SNAPSHOT, actualTotalRao: 31_000_000n };
        mockHarness.render();
        expect(mockFlashes).toEqual([{ toValue: 0, duration: 900 }]);
    });

    it('unfolds its details without the layout animation', () => {
        const blocks = () => find(mockHarness.output, SwapDetailsBlocks)!;
        blocks().props.onToggle();
        mockHarness.render();
        expect(blocks().props.expanded).toBe(true);
        expect(mockLayoutAnimations).not.toHaveBeenCalled();
        mockReducedMotion = false;
        mockHarness.render();
        blocks().props.onToggle();
        mockHarness.render();
        expect(mockLayoutAnimations).toHaveBeenCalledTimes(1);
    });
});

describe('Transaction details under a blocked page', () => {
    let blocked = false;
    let state: 'ready' | 'loading' = 'ready';

    function drawDetails() {
        mockHarness.render(() =>
            SwapTransactionDetails({
                source: { kind: 'tao' },
                dest: { kind: 'netuid', netuid: 1 },
                sourceName: 'TAO',
                destName: 'Apex',
                state,
                totalRao: 1_000n,
                prices: [],
                costs: [],
                execution: {},
                sourceTaoRate: null,
                sourceUnit: 'τ',
                showValidators: false,
                impact: [],
                protection: [],
                warnings: [],
                blocked,
                testID: 'swap-details',
            } as any)
        );
    }
    const parts = () => {
        const [rowElement, modal] = (mockHarness.output as any).props.children;
        expect(rowElement.type).toBe(TransactionDetailsRow);
        return { row: TransactionDetailsRow(rowElement.props).props, modal: modal.props };
    };

    beforeEach(() => {
        blocked = false;
        state = 'ready';
        mockHarness = new ReactHookHarness();
        drawDetails();
    });
    afterEach(() => mockHarness.unmount());

    it('opens on a priced transaction while the page is free', () => {
        expect(parts().row.disabled).toBe(false);
        expect(parts().row.accessibilityState).toEqual({ disabled: false });
        parts().row.onPress();
        mockHarness.render();
        expect(parts().modal.visible).toBe(true);
    });

    it('is no live button while blocked, however priced', () => {
        blocked = true;
        drawDetails();
        expect(parts().row.disabled).toBe(true);
        expect(parts().row.accessibilityState).toEqual({ disabled: true });
        expect(parts().modal.visible).toBe(false);
    });

    it('stays shut while nothing is priced', () => {
        state = 'loading';
        drawDetails();
        expect(parts().row.disabled).toBe(true);
    });

    it('closes an open sheet when the page is blocked, and keeps it shut once free', () => {
        parts().row.onPress();
        mockHarness.render();
        expect(parts().modal.visible).toBe(true);
        blocked = true;
        drawDetails();
        expect(parts().modal.visible).toBe(false);
        blocked = false;
        drawDetails();
        expect(parts().modal.visible).toBe(false);
    });
});
