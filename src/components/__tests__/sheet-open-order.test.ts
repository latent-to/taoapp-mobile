/**
 * A long list in a sheet opens with its first screenful in place and mounts its tail once the
 * sheet has settled; the pickers' headers keep the one title gap. How the sheet itself opens is
 * BottomModal's, in bottom-modal-gates.test.ts; the Accounts sheet's list, in account-sheet.test.ts.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { appLayout, spacing } from '@/src/theme';

let mockHarness: ReactHookHarness<any>;
let mockSettled: boolean | null = null;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        useState: (v: unknown) => mockHarness.useState(v),
        useRef: (v: unknown) => mockHarness.useRef(v),
        useEffect: (fn: () => void | (() => void), deps: unknown[]) =>
            mockHarness.useEffect(fn, deps),
        useLayoutEffect: (fn: () => void | (() => void), deps: unknown[]) =>
            mockHarness.useEffect(fn, deps),
        useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
        useCallback: (fn: () => unknown, deps: unknown[]) => mockHarness.useCallback(fn, deps),
        // Whether the sheet around has settled, as the test says.
        useContext: (context: unknown) =>
            context === jest.requireActual('@/src/contexts/SheetSettledContext').SheetSettledContext
                ? mockSettled
                : actual.useContext(context),
    };
});
jest.mock('react-native', () => ({
    ...jest.requireActual('react-native'),
    View: 'View',
    Text: 'Text',
    ScrollView: 'ScrollView',
    TouchableOpacity: 'TouchableOpacity',
    TouchableWithoutFeedback: 'TouchableWithoutFeedback',
    StyleSheet: { create: (s: unknown) => s, absoluteFill: {} },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
    LayoutAnimation: { configureNext: jest.fn(), Types: {} },
    I18nManager: { isRTL: false },
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'Animated.View' },
    useSharedValue: (value: number) => ({ value }),
    useAnimatedStyle: (style: () => object) => style(),
    withTiming: (target: number) => target,
}));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (fn: () => void) => fn() }));
jest.mock('react-native-gesture-handler', () => {
    const chain: any = new Proxy({}, { get: () => () => chain });
    return {
        Gesture: { Pan: () => chain, Native: () => chain },
        GestureDetector: 'GestureDetector',
        GestureHandlerRootView: 'GestureHandlerRootView',
    };
});
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('@/src/hooks/useKeyboardShown', () => ({ useKeyboardShown: () => false }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@react-navigation/native', () => ({
    NavigationContext: {},
    NavigationRouteContext: {},
}));
jest.mock('@/src/components/SheetHost', () => ({ SheetLayerContext: {} }));
jest.mock('@/src/components/ui/HeaderIconButton', () => ({ HeaderIconButton: 'HeaderIconButton' }));
jest.mock('@/src/components/ui/FoldingSearch', () => ({ FoldingSearch: 'FoldingSearch' }));
jest.mock('@/src/contexts/HelpContext', () => ({ HelpProvider: 'HelpProvider' }));
jest.mock('@/src/contexts/ToastContext', () => ({
    useToast: () => ({ showToast: jest.fn() }),
}));
jest.mock('@/src/lib/sheet-presence', () => ({ registerSheet: () => () => undefined }));
// The lists' own hosts.
jest.mock('@/src/hooks/useSubnetWatchlist', () => ({
    useSubnetWatchlist: () => ({ watchlist: [] }),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ profile: null }) }));
jest.mock('@/src/backendless/availability', () => ({ recommendedValidatorFor: () => null }));
jest.mock('@/src/backendless/useRootValidators', () => ({
    useRootValidators: () => ({ loading: false, validators: [], failed: false }),
}));
let mockChoices: { hotkey: string; name: string; totalStake: number | null }[] = [];
jest.mock('@/src/backendless/useSubnetValidators', () => ({
    useSubnetValidators: () => ({ choices: mockChoices, failed: false }),
}));
jest.mock('@/src/components/ui/KeyboardDoneBar', () => ({
    useKeyboardDone: () => ({ inputAccessoryViewID: undefined, doneBar: null }),
}));
jest.mock('@/src/lib/subtensor-ws-client', () => ({ isValidSubstrateAddress: () => false }));
for (const [path, names] of [
    ['@/src/components/icons', ['Icon']],
    ['@/src/components/AccountAddressField', ['AccountAddressField']],
    ['@/src/components/ui/AccountListDivider', ['AccountListDivider']],
    ['@/src/components/ui/AccountListRow', ['AccountListRow']],
    ['@/src/components/ui/AccountListMark', ['AccountListMark']],
    ['@/src/components/ui/AccountBadge', ['AccountBadge']],
    ['@/src/components/ui/AmountText', ['AmountText']],
    ['@/src/components/ui/AppButton', ['AppButton']],
    ['@/src/components/ui/InlineNotice', ['InlineNotice']],
    ['@/src/components/ui/SegmentedControl', ['SegmentedControl']],
    ['@/src/components/ui/SkeletonBox', ['SkeletonBox']],
    ['@/src/components/ui/StatusBadge', ['StatusBadge']],
] as const) {
    jest.doMock(path, () => Object.fromEntries(names.map(name => [name, name])));
}

jest.doMock('@/src/components/SubnetLogo', () => ({
    SubnetLogo: 'SubnetLogo',
    SUBNET_LOGO_DIMENSIONS: { md: { width: 40, height: 40 } },
}));

const { BottomModal, sheetTitleGap } = require('../BottomModal');
const { DeferredTail, FIRST_SCREEN_ROWS } = require('../ui/DeferredTail');
const { SwapSidePicker } = require('../swap/SwapSidePicker');
const { SwapValidatorPicker } = require('../swap/SwapValidatorPicker');
const { SwapPositionPicker } = require('../swap/SwapPositionPicker');

function walk(root: any): any[] {
    if (!root || typeof root !== 'object') return [];
    if (Array.isArray(root)) return root.flatMap(walk);
    return [root, ...walk(root.props?.children)];
}
const all = () => walk(mockHarness.output);

/** Frames asked for and not run yet. */
let frames: Map<number, () => void>;
let nextFrame = 0;
const runFrames = () => {
    const due = [...frames.values()];
    frames.clear();
    due.forEach(frame => frame());
    mockHarness.render();
};

beforeEach(() => {
    jest.clearAllMocks();
    mockSettled = null;
    frames = new Map();
    (global as any).requestAnimationFrame = (frame: () => void) => {
        nextFrame += 1;
        frames.set(nextFrame, frame);
        return nextFrame;
    };
    (global as any).cancelAnimationFrame = (id: number) => frames.delete(id);
    mockHarness = new ReactHookHarness();
});
const realFrames = {
    request: (global as any).requestAnimationFrame,
    cancel: (global as any).cancelAnimationFrame,
};
afterEach(() => mockHarness.unmount());
afterAll(() => {
    (global as any).requestAnimationFrame = realFrames.request;
    (global as any).cancelAnimationFrame = realFrames.cancel;
});

describe('a long list mounts its first screenful with the sheet and its tail once it settles', () => {
    const tail = { type: 'Tail', props: {}, key: null };
    const tailShown = () => walk(mockHarness.output).some(node => node.type === 'Tail');

    it('mounts the tail only once the sheet has settled, a frame later', () => {
        mockSettled = false;
        mockHarness.render(() => DeferredTail({ children: tail }));
        expect(tailShown()).toBe(false);
        expect(frames.size).toBe(0);
        mockSettled = true;
        mockHarness.render();
        expect(tailShown()).toBe(false);
        runFrames();
        expect(tailShown()).toBe(true);
    });

    it('mounts the tail a frame later outside any sheet', () => {
        mockSettled = null;
        mockHarness.render(() => DeferredTail({ children: tail }));
        expect(tailShown()).toBe(false);
        runFrames();
        expect(tailShown()).toBe(true);
    });

    /** The rows drawn with the sheet and the rows left to its settled tail. */
    const split = (isRow: (node: any) => boolean) => {
        const rows = all().filter(isRow);
        const deferred = all()
            .filter(node => node.type === DeferredTail)
            .flatMap(node => walk(node.props.children))
            .filter(isRow);
        return { head: rows.length - deferred.length, tail: deferred.length };
    };

    it('draws the subnet picker’s first screenful and leaves the rest to the tail', () => {
        const subnets = Array.from({ length: 40 }, (_, at) => ({
            netuid: at + 1,
            subnetName: `Subnet ${at + 1}`,
            tokenSymbol: 'α',
            price: 1,
            alphaLiquidity: 1_000_000,
        }));
        mockHarness.render(() =>
            SwapSidePicker({
                visible: true,
                onClose: jest.fn(),
                subnets,
                selected: { kind: 'tao' },
                freeTaoRao: 0n,
                getStakeRaoForNetuid: () => 0n,
                holdingWorth: () => null,
                priceRaoFor: () => 1_000_000_000n,
                onSelect: jest.fn(),
            })
        );
        expect(split(node => /^swap-picker-row-\d+$/.test(node.props?.testID ?? ''))).toEqual({
            head: FIRST_SCREEN_ROWS,
            tail: 40 - FIRST_SCREEN_ROWS,
        });
    });

    it('draws the validator picker’s first screenful and leaves the rest to the tail', () => {
        mockChoices = Array.from({ length: 30 }, (_, at) => ({
            hotkey: `5Validator${at}`,
            name: `Validator ${at}`,
            totalStake: 10,
        }));
        mockHarness.render(() =>
            SwapValidatorPicker({
                unit: 'α',
                visible: true,
                onClose: jest.fn(),
                netuid: 7,
                selectedHotkey: '',
                onSelect: jest.fn(),
            })
        );
        expect(split(node => node.type === 'AccountListRow')).toEqual({
            head: FIRST_SCREEN_ROWS,
            tail: 30 - FIRST_SCREEN_ROWS,
        });
    });
});

describe('the subnet picker’s rows', () => {
    it('stand on the shared list row height, free TAO’s and each subnet’s, with nothing inside raising it', () => {
        const { listRowHeight } = jest.requireActual('@/src/theme');
        const { flatStyle, innerFloor } = require('@/src/lib/__tests__/row-floor');
        mockHarness.render(() =>
            SwapSidePicker({
                visible: true,
                onClose: jest.fn(),
                subnets: [1, 2].map(netuid => ({
                    netuid,
                    subnetName: `Subnet ${netuid}`,
                    tokenSymbol: 'α',
                    price: 1,
                    alphaLiquidity: 1_000_000,
                })),
                selected: { kind: 'netuid', netuid: 2 },
                freeTaoRao: 5_000_000_000n,
                getStakeRaoForNetuid: () => 3_000_000_000n,
                holdingWorth: () => '$1.00',
                priceRaoFor: () => 1_000_000_000n,
                onSelect: jest.fn(),
            })
        );
        const rows = all().filter(node => /^swap-picker-row-/.test(node.props?.testID ?? ''));
        expect(rows.map(row => row.props.testID)).toEqual([
            'swap-picker-row-free-tao',
            'swap-picker-row-1',
            'swap-picker-row-2',
        ]);
        for (const row of rows) {
            expect(flatStyle(row.props.style).minHeight).toBe(listRowHeight);
            expect(innerFloor(row)).toBeLessThanOrEqual(listRowHeight);
        }
    });
});

describe('the subnet picker’s selection', () => {
    it('recolours the chosen row and moves nothing: every row keeps its inset inside its fill', () => {
        const subnets = [1, 2].map(netuid => ({
            netuid,
            subnetName: `Subnet ${netuid}`,
            tokenSymbol: 'α',
            price: 1,
            alphaLiquidity: 1_000_000,
        }));
        const flat = (style: unknown) =>
            Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
        const geometry = ({ backgroundColor, borderColor, color, ...rest }: any) => rest;
        const rows = ['swap-picker-row-free-tao', 'swap-picker-row-1', 'swap-picker-row-2'];
        for (const selected of [{ kind: 'freeTao' }, { kind: 'netuid', netuid: 1 }]) {
            mockHarness.render(() =>
                SwapSidePicker({
                    visible: true,
                    onClose: jest.fn(),
                    subnets,
                    selected,
                    freeTaoRao: 0n,
                    getStakeRaoForNetuid: () => 0n,
                    holdingWorth: () => null,
                    priceRaoFor: () => 1_000_000_000n,
                    onSelect: jest.fn(),
                })
            );
            const styles = rows.map(id =>
                flat(all().find(node => node.props?.testID === id)!.props.style)
            );
            const chosen = selected.kind === 'freeTao' ? 0 : 1;
            const plain = styles[2];
            // Its fill stays within the page gutter, the words inside it on the inset line.
            expect(plain.paddingHorizontal).toBe(spacing.md);
            expect(plain.marginHorizontal ?? 0).toBe(0);
            expect(plain.borderRadius).toBe(appLayout.radius.control);
            expect(styles[chosen].backgroundColor).not.toBe(plain.backgroundColor);
            for (const style of styles) expect(geometry(style)).toEqual(geometry(plain));
        }
    });
});

describe('a sheet’s header is spaced by the one title gap', () => {
    it('spaces the subnet picker’s sort row by the title gap, its search folded into the title', () => {
        mockHarness.render(() =>
            SwapSidePicker({
                visible: true,
                onClose: jest.fn(),
                subnets: [],
                selected: { kind: 'tao' },
                freeTaoRao: 0n,
                getStakeRaoForNetuid: () => 0n,
                holdingWorth: () => null,
                priceRaoFor: () => 1_000_000_000n,
                onSelect: jest.fn(),
            })
        );
        const sheet = mockHarness.output;
        expect(sheet.type).toBe(BottomModal);
        expect(sheet.props.headerGap).toBe(sheetTitleGap);
        expect(sheet.props.titleSearch.loupeTestID).toBe('swap-picker-search');
        expect(walk(sheet.props.header).some(node => /Search/.test(String(node.type)))).toBe(false);
    });

    it('gives the validator picker no header of its own: its search sits in the title', () => {
        mockChoices = [{ hotkey: '5Validator', name: 'Validator', totalStake: 10 }];
        mockHarness.render(() =>
            SwapValidatorPicker({
                unit: 'α',
                visible: true,
                onClose: jest.fn(),
                netuid: 7,
                selectedHotkey: '',
                onSelect: jest.fn(),
            })
        );
        const sheet = mockHarness.output;
        expect(sheet.props.header).toBeUndefined();
        expect(sheet.props.headerGap).toBeUndefined();
        expect(sheet.props.titleSearch.loupeTestID).toBe('swap-validator-search');
    });
});

describe('the position picker', () => {
    it('draws every position flat, under the all-positions row: one divider between rows', () => {
        const positions = ['5Hot1', '5Hot2', '5Hot3'].map((hotkey, at) => ({
            hotkey,
            alphaRao: BigInt(at + 1) * 1_000_000_000n,
        }));
        mockHarness.render(() =>
            SwapPositionPicker({
                visible: true,
                onClose: jest.fn(),
                positions,
                unit: 'α',
                worth: () => null,
                names: new Map(),
                selectedHotkey: '5Hot2',
                useAllPositions: false,
                onSelect: jest.fn(),
                onSelectAll: jest.fn(),
            })
        );
        const drawn = all().filter(
            node => node.type === 'AccountListRow' || node.type === 'AccountListDivider'
        );
        // The all-positions row wears the shared round mark where the positions wear identicons.
        expect(drawn[0].props.avatar.type).toBe('AccountListMark');
        expect(drawn[0].props.avatar.props).toEqual({ glyph: 'positions' });
        expect(drawn.map(node => node.props.testID ?? node.type)).toEqual([
            'swap-position-row-all',
            'AccountListDivider',
            'swap-position-row-5Hot1',
            'AccountListDivider',
            'swap-position-row-5Hot2',
            'AccountListDivider',
            'swap-position-row-5Hot3',
        ]);
        expect(drawn.every(node => node.props.variant === undefined)).toBe(true);
        expect(all().some(node => node.type === 'SubstrateIdenticon')).toBe(false);
        expect(drawn.filter(node => node.props.selected).map(node => node.props.testID)).toEqual([
            'swap-position-row-5Hot2',
        ]);
    });
});
