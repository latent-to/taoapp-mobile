/**
 * The position sheet's subject row opens the subnet page only when its host handed it a way
 * there (the screener has the subnet); without one the row is inert and wears no chevron.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
/** The app around the sheet; a test that reads figures sets the dollar price it has. */
let mockUsd = {
    offered: false,
    taoUsdPrice: 0,
    readyGeneration: null as number | null,
    errorGeneration: null as number | null,
    fxKnown: false,
};

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/SubnetLogo', () => ({ SubnetLogo: 'Logo' }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ui/SegmentedControl', () => ({ SegmentedControl: 'Segments' }));
jest.mock('@/src/components/PositionHistoryChart', () => ({ PositionHistoryChart: 'Chart' }));
jest.mock('@/src/lib/historical-stake-cache', () => ({
    HistoricalStakeCache: { getByNetuid: () => [], isStale: () => true },
}));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ address: null }) }));
jest.mock('@/src/contexts/PortfolioContext', () => ({ usePortfolio: () => ({}) }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: {}, generation: 1 }),
}));
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({
    useTaoUsdPrice: () => ({
        taoUsdPrice: mockUsd.taoUsdPrice,
        readyGeneration: mockUsd.readyGeneration,
        errorGeneration: mockUsd.errorGeneration,
    }),
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({
        fxRatio: mockUsd.fxKnown ? { n: 1n, d: 1n } : null,
        fxNumber: mockUsd.fxKnown ? 1 : null,
        meta: jest.requireActual('@/src/lib/fiat-currencies').USD_META,
    }),
}));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ BalanceSkeleton: 'Skeleton' }));
jest.mock('@/src/hooks/useMinStakeRao', () => ({ useMinStakeRao: () => null }));
let mockLockData: unknown = null;
jest.mock('@/src/hooks/useLockSnapshot', () => ({
    useLockSnapshot: () => ({ data: mockLockData, failed: false, refresh: async () => undefined }),
}));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/backendless/identities', () => ({
    loadValidatorIdentityNames: async () => new Map(),
}));
jest.mock('@/src/backendless/features', () => ({
    offers: (_capabilities: unknown, feature: string) => feature === 'usd' && mockUsd.offered,
}));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: { text: {}, background: {}, status: {}, accent: {} } }),
}));
/** Off, every style sheet is empty; on, the app's own palette and layout build it. */
let mockAppStyles = false;
jest.mock('@/src/theme/styles-cache', () => ({
    memoStyles: (factory: (...args: object[]) => unknown) => () => {
        if (!mockAppStyles) return {};
        const theme = jest.requireActual('@/src/theme');
        return factory(theme.default, theme.appLayout);
    },
}));

const { PositionSheet } = require('../PositionSheet') as typeof import('../PositionSheet');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children), ...walk(node.props?.header)];
}
function draw(onOpenSubnet?: () => void, onOpenLock?: () => void) {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() =>
        PositionSheet({
            visible: true,
            onClose: jest.fn(),
            onCloseComplete: jest.fn(),
            netuid: 5,
            subnetName: 'Apex',
            priceRao: undefined,
            holding: null,
            unitSymbol: 'α',
            canTrade: false,
            onTrade: jest.fn(),
            onOpenSubnet,
            onOpenLock,
        })
    );
    const subject = walk(mockHarness.output).find(
        node => node.props?.testID === 'open-subnet-button'
    );
    return {
        row: subject.props,
        chevron: walk(subject.props.children).some(node => node.type === 'Icon'),
    };
}

beforeEach(() => {
    mockUsd = {
        offered: false,
        taoUsdPrice: 0,
        readyGeneration: null,
        errorGeneration: null,
        fxKnown: false,
    };
    mockAppStyles = false;
    mockLockData = null;
});
afterEach(() => mockHarness.unmount());

describe('the position sheet’s subnet link', () => {
    it('opens the subnet page where the host found it', () => {
        const open = jest.fn();
        const { row, chevron } = draw(open);
        expect(row.disabled).toBe(false);
        expect(chevron).toBe(true);
        row.onPress();
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('is inert, with no chevron, where the screener has no page for it', () => {
        const { row, chevron } = draw(undefined);
        expect(row.disabled).toBe(true);
        expect(chevron).toBe(false);
    });
});

describe('the position sheet’s Locked row', () => {
    // SN5's snapshot as the chain answers it: the real subnetHeldParts reads it.
    const held = (lockedRao: bigint, collateralRao: bigint, lockNetuids: number[]) => ({
        kind: 'data',
        locks: lockNetuids.map(netuid => ({
            netuid,
            hotkey: 'h',
            lockedMassRao: 5n,
            convictionRao: 0n,
            perpetual: false,
        })),
        perpetualFlags: new Map(),
        availability: new Map([
            [5, { totalRao: 100n, lockedRao, availableRao: 100n - lockedRao - collateralRao }],
        ]),
        collateral: collateralRao ? [{ netuid: 5, hotkey: 'h', lockedRao: collateralRao }] : [],
        unlockRateBlocks: 1n,
        nominatorMinFactor: 0n,
        rootHold: null,
    });
    const link = () => {
        const node = walk(mockHarness.output).find(
            entry => entry.props?.testID === 'position-locked-link'
        );
        return node
            ? {
                  props: node.props,
                  chevron: walk(node.props.children).some(entry => entry.type === 'Icon'),
              }
            : null;
    };

    it('opens the lock where Locked stake lists one for this subnet', () => {
        mockLockData = held(5n, 0n, [5]);
        const open = jest.fn();
        draw(undefined, open);
        const row = link()!;
        expect(row.props.disabled).toBe(false);
        expect(row.props.accessibilityRole).toBe('button');
        expect(row.chevron).toBe(true);
        row.props.onPress();
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('stays a plain figure where the lock list has none for it', () => {
        mockLockData = held(5n, 0n, [7]);
        draw(undefined, jest.fn());
        expect(link()!.props.disabled).toBe(true);
        expect(link()!.chevron).toBe(false);
    });

    it('stays a plain figure for collateral alone, and where the host offers no lock page', () => {
        mockLockData = held(0n, 3n, []);
        draw(undefined, jest.fn());
        expect(link()!.props.disabled).toBe(true);
        mockHarness.unmount();

        mockLockData = held(5n, 0n, [5]);
        draw(undefined, undefined);
        expect(link()!.props.disabled).toBe(true);
        expect(link()!.chevron).toBe(false);
    });

    it('draws no row at all where nothing is held', () => {
        draw(undefined, jest.fn());
        expect(link()).toBeNull();
    });
});

describe('the position sheet’s header', () => {
    it('keeps the sheet’s own spacing under its figures, with no search in it', () => {
        draw(undefined);
        const sheet = mockHarness.output;
        expect(sheet.type).toBe('BottomModal');
        expect(sheet.props.header).toBeDefined();
        expect(sheet.props.headerGap).toBeUndefined();
        expect(sheet.props.titleSearch).toBeUndefined();
    });
});

describe('the position sheet’s figures', () => {
    const TAO = 1_000_000_000n;
    const H1 = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
    const H2 = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
    // 40.123456789 α of SN5 at 0.25 τ, on two validators, as the wallet row values it.
    const holding = {
        netuid: 5,
        alphaRao: 40_123_456_789n,
        taoValueRao: 10_030_864_197n,
        share: null,
        positions: [
            { netuid: 5, hotkey: H1, alphaRao: 30_000_000_001n, taoValueRao: 7_500_000_000n },
            { netuid: 5, hotkey: H2, alphaRao: 10_123_456_788n, taoValueRao: 2_530_864_197n },
        ],
    };
    const nodes = () => walk(mockHarness.output);
    const textOf = (node: any): string =>
        typeof node === 'string'
            ? node
            : Array.isArray(node)
              ? node.map(textOf).join('')
              : node?.props
                ? textOf(node.props.children)
                : '';
    /** The figure a value row states, by its label: a skeleton, a dash, or the text. */
    const row = (label: string) => {
        const labelNode = nodes().find(node => node.type === 'Text' && textOf(node) === label);
        if (!labelNode) return undefined;
        const holder = nodes().find(
            node => node.type === 'View' && [node.props.children].flat().includes(labelNode)
        )!;
        const figure = [holder.props.children].flat()[1];
        return figure.type === 'Skeleton' ? 'loading' : textOf(figure);
    };
    const chart = () => nodes().find(node => node.type === 'Chart')!.props;
    function open(withPrice = true) {
        const priceRao = withPrice ? 250_000_000n : undefined;
        mockHarness = new ReactHookHarness();
        mockHarness.render(() =>
            PositionSheet({
                visible: true,
                onClose: jest.fn(),
                onCloseComplete: jest.fn(),
                netuid: 5,
                subnetName: 'Apex',
                priceRao,
                holding: holding as never,
                unitSymbol: 'α',
                canTrade: false,
                onTrade: jest.fn(),
            })
        );
    }
    const priced = () =>
        Object.assign(mockUsd, {
            offered: true,
            taoUsdPrice: 400,
            readyGeneration: 1,
            fxKnown: true,
        });

    it('states the holding the wallet row sums, to four places rounded down, on the sheet and its chart', () => {
        priced();
        open();
        expect([row('Stake'), row('TAO Value'), row('USD Value')]).toEqual([
            '40.1234 α',
            '10.0308 τ',
            '$4,012.34',
        ]);
        expect(chart()).toMatchObject({
            currentStakeText: '40.1234',
            currentTaoText: '10.0308',
            currentUsdText: '$4,012.34',
            usdAvailable: true,
            valuationAvailable: true,
        });
    });

    it('states each validator’s share of it from rao, rounded down', () => {
        open();
        nodes()
            .find(node => node.type === 'Segments')!
            .props.onValueChange('positions');
        mockHarness.render();
        const shares = nodes()
            .filter(node => node.type === 'Row')
            .map(node =>
                walk(node.props.trailing)
                    .filter(child => child.type === 'AmountText')
                    .map(textOf)
            );
        expect(shares).toEqual([
            ['30.0000 α', '7.5000 τ'],
            ['10.1234 α', '2.5308 τ'],
        ]);
    });

    it('says unknown, never $0.00, where this network’s dollar price came back unusable', () => {
        Object.assign(mockUsd, {
            offered: true,
            taoUsdPrice: 0,
            errorGeneration: 1,
            fxKnown: true,
        });
        open();
        expect(row('USD Value')).toBe('—');
        expect(chart()).toMatchObject({ usdAvailable: false, currentUsdText: null });
    });

    it('waits while this network’s dollar price has not answered, whatever another network said', () => {
        // The answer on hand is the network before's (generation 0); this one is 1.
        Object.assign(mockUsd, {
            offered: true,
            taoUsdPrice: 400,
            readyGeneration: 0,
            errorGeneration: 0,
            fxKnown: true,
        });
        open();
        expect(row('USD Value')).toBe('loading');
    });

    it('draws no dollar row where the network has no dollar price', () => {
        open();
        expect(row('USD Value')).toBeUndefined();
        expect(row('TAO Value')).toBe('10.0308 τ');
    });

    it('says unknown for every worth of a subnet with no price', () => {
        priced();
        open(false);
        expect(row('Stake')).toBe('40.1234 α');
        expect(row('TAO Value')).toBe('—');
        expect(row('USD Value')).toBe('—');
        expect(chart().valuationAvailable).toBe(false);
    });
});

describe('the position sheet’s validators', () => {
    it('stand on the content edges, under their column titles', () => {
        mockAppStyles = true;
        const TAO = 1_000_000_000n;
        const positions = ['5Validator1', '5Validator2'].map((hotkey, at) => ({
            netuid: 5,
            hotkey,
            alphaRao: BigInt(at + 2) * TAO,
            taoValueRao: BigInt(at + 2) * TAO,
        }));
        mockHarness = new ReactHookHarness();
        mockHarness.render(() =>
            PositionSheet({
                visible: true,
                onClose: jest.fn(),
                onCloseComplete: jest.fn(),
                netuid: 5,
                subnetName: 'Apex',
                priceRao: TAO,
                holding: {
                    netuid: 5,
                    alphaRao: 5n * TAO,
                    taoValueRao: 5n * TAO,
                    share: null,
                    positions,
                },
                unitSymbol: 'α',
                canTrade: false,
                onTrade: jest.fn(),
            })
        );
        walk(mockHarness.output)
            .find(node => node.type === 'Segments')
            .props.onValueChange('positions');
        mockHarness.render();
        const nodes = walk(mockHarness.output);
        const rows = nodes.filter(node => node.type === 'Row');
        expect(rows.map(row => row.props.address)).toEqual(['5Validator2', '5Validator1']);
        expect(rows.map(row => row.props.flush)).toEqual(['both', 'both']);
        const titles = nodes.find(
            node =>
                node.type === 'View' &&
                [node.props.children]
                    .flat()
                    .some((child: any) => child?.props?.children === 'Validator')
        );
        const style = Object.assign({}, ...[titles.props.style].flat(Infinity));
        for (const side of ['padding', 'paddingHorizontal', 'paddingLeft', 'paddingRight'])
            expect(style[side] ?? 0).toBe(0);
        for (const side of ['marginHorizontal', 'marginLeft', 'marginRight'])
            expect(style[side] ?? 0).toBe(0);
    });
});
