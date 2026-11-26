/**
 * The validator page wears the shared header of a page about one thing with a face
 * (`IdentityHeader`): the way back, the mark, and its name over the address that identifies
 * it.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockParams: any = {};
const mockClipboardSet = jest.fn(async (_text: string) => true);
let mockIdentities: { hotkey: string; name: string }[] = [];
/** Whether the page's reads run (off unless a test reads what they bring). */
let mockEffects = false;
/** This network's own subnet list, and the validator's alpha per subnet on the chain. */
let mockSubnets: { netuid: number; subnetName: string; tokenSymbol: string }[] = [];
let mockStakes: { netuid: number; stakeAlphaRao: string }[] = [];
const mockSubtensor = {
    getDelegateTake: jest.fn(async () => null),
    getHotkeyAlphaByNetuid: jest.fn(async () => mockStakes),
};
/** A module of components, each drawn as an element named after it. */
const mockComponents = (extra: object = {}) =>
    new Proxy(
        { __esModule: true, ...extra },
        {
            get: (target: any, name) =>
                name in target ? target[name] : typeof name === 'string' ? name : undefined,
        }
    );

// The page is rendered for what it draws: what it reads is left unread.
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: () => unknown, deps: unknown[]) => mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) =>
        mockEffects ? mockHarness.useEffect(fn, deps) : undefined,
    useLayoutEffect: () => undefined,
}));
jest.mock('react-native', () => ({
    ...jest.requireActual('react-native'),
    View: 'View',
    Text: 'Text',
    FlatList: 'FlatList',
    TouchableOpacity: 'TouchableOpacity',
    StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
    Linking: { canOpenURL: jest.fn(), openURL: jest.fn() },
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: (text: string) => mockClipboardSet(text) }));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn(), setOptions: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
    useFocusEffect: () => undefined,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({
    useTaoUsdPrice: () => ({ taoUsdPrice: null }),
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({ fxNumber: 1, meta: { code: 'USD' } }),
}));
jest.mock('@/src/hooks/useUsdToggle', () => ({
    useUsdToggle: () => ({ isUsdMode: false, toggleUsdMode: jest.fn() }),
}));
jest.mock('@/src/hooks/use-subtensor', () => ({ useSubtensor: () => mockSubtensor }));
jest.mock('@/src/backendless/useRootValidators', () => ({
    useRootValidators: () => ({
        validators: [],
        loading: false,
        failed: false,
        refresh: jest.fn(),
    }),
}));
jest.mock('@/src/backendless/useValidatorIdentities', () => ({
    useValidatorIdentities: () => ({ identities: mockIdentities }),
}));
jest.mock('@/src/backendless/useSubnetList', () => ({ useSubnetList: () => mockSubnets }));
// The backend's screener, which names subnets on Finney only: never this page's source.
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({
        subnetScreenerData: [{ netuid: 7, subnet_name: 'Screener seven', symbol: 'S' }],
    }),
}));
jest.mock('@/src/lib/open-link', () => ({ openLink: jest.fn() }));
jest.mock('@/src/lib/subtensor-ws-client', () => ({ logChainFailure: jest.fn() }));
for (const path of [
    '@/src/components/ScreenWrapper',
    '@/src/components/ui/IdentityHeader',
    // Not used by the page: stubbed so a second header drawn by it would be seen.
    '@/src/components/ui/ScreenHeader',
    '@/src/components/ui/AmountText',
    '@/src/components/ui/GroupTitle',
    '@/src/components/ui/Divider',
    '@/src/components/ui/LoadingState',
    '@/src/components/ui/SkeletonBox',
    '@/src/components/ui/ValidatorLogo',
    '@/src/components/ui/HelpHint',
    '@/src/components/BasketCard',
    '@/src/components/icons',
]) {
    jest.doMock(path, () => mockComponents());
}
// A size no screen would write by hand: the validator's logo takes the subnet logo's md width.
const SUBNET_LOGO_DIMENSIONS = { md: { width: 37, height: 37 } };
jest.doMock('@/src/components/SubnetLogo', () => mockComponents({ SUBNET_LOGO_DIMENSIONS }));

const { ValidatorDetailScreen } = require('@/src/screens/ValidatorDetailScreen');
const { truncateAddress } = require('@/src/lib/address-format');
const { listRowHeight } = jest.requireActual('@/src/theme');
const { flatStyle, innerFloor } = require('@/src/lib/__tests__/row-floor');

/** Every element under the root, inside props that hold elements too (`mark`, `actions`). */
function walk(root: any): any[] {
    if (!root || typeof root !== 'object') return [];
    if (Array.isArray(root)) return root.flatMap(walk);
    if (!('props' in root)) return [];
    const inner = Object.entries(root.props ?? {})
        .filter(([name]) => name !== 'style')
        .flatMap(([, value]) => walk(value));
    return [root, ...inner];
}
const all = () => walk(mockHarness.output);
const byType = (type: unknown) => all().filter(node => node.type === type);

const HOTKEY = '5HK5tp6t2S59DywmHRWPBVJeJ86T61KjurYqeooqj8sREpeN';

beforeEach(() => {
    jest.clearAllMocks();
    mockIdentities = [];
    mockEffects = false;
    mockSubnets = [];
    mockStakes = [];
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('the validator page’s header', () => {
    it('shows its logo, its name over its address, which copies', async () => {
        mockIdentities = [{ hotkey: HOTKEY, name: 'Taostats' }];
        mockParams = { hotkey: HOTKEY };
        mockHarness.render(ValidatorDetailScreen);
        const headers = byType('IdentityHeader');
        expect(headers).toHaveLength(1);
        const { props } = headers[0];
        expect(props.title).toBe('Taostats');
        expect(props.subtitle).toBe(truncateAddress(HOTKEY));
        expect(props.mark.type).toBe('ValidatorLogo');
        expect(props.mark.props).toMatchObject({
            hotkey: HOTKEY,
            size: SUBNET_LOGO_DIMENSIONS.md.width,
        });
        expect(props.subtitleAction).toMatchObject({
            icon: 'copy',
            accessibilityLabel: 'Copy hotkey',
            testID: 'ValidatorDetailHotkey',
        });
        await props.subtitleAction.onPress();
        expect(mockClipboardSet).toHaveBeenCalledWith(HOTKEY);
        // The address moved into the header: no second header, and no second line of it.
        expect(byType('ScreenHeader')).toEqual([]);
        expect(all().filter(node => node.props?.testID === 'ValidatorDetailHotkey')).toEqual([]);
        expect(
            all().filter(node => node.type === 'Text' && node.props.children === props.subtitle)
        ).toEqual([]);
    });
});

describe('the validator page’s subnets', () => {
    it('names each subnet it stakes on from this network’s own subnet list', async () => {
        mockEffects = true;
        mockParams = { hotkey: HOTKEY };
        mockSubnets = [{ netuid: 7, subnetName: 'Seven', tokenSymbol: 'ζ' }];
        mockStakes = [
            { netuid: 0, stakeAlphaRao: '5000000000' },
            { netuid: 7, stakeAlphaRao: '2000000000' },
            { netuid: 9, stakeAlphaRao: '1000000000' },
        ];
        mockHarness.render(ValidatorDetailScreen);
        await mockHarness.flush();
        const rows = byType('FlatList')[0].props.data;
        // Root stands among the stats above; a subnet the list does not name says its number.
        expect(rows.map((row: { netuid: number; subnetName: string }) => row)).toEqual([
            expect.objectContaining({ netuid: 7, subnetName: 'Seven', symbol: 'ζ', stake: 2 }),
            expect.objectContaining({ netuid: 9, subnetName: 'Subnet 9' }),
        ]);
    });
});

describe('the subnets a validator validates', () => {
    it('stand each on the shared list row height, with nothing inside raising it', async () => {
        mockEffects = true;
        mockStakes = [
            { netuid: 3, stakeAlphaRao: '5000000000' },
            { netuid: 8, stakeAlphaRao: '7000000000' },
        ];
        mockParams = { hotkey: HOTKEY };
        mockHarness.render(ValidatorDetailScreen);
        await mockHarness.flush();
        const list = byType('FlatList')[0].props;
        const rows = list.data.map((item: unknown) => list.renderItem({ item }));
        expect(rows.map((row: any) => row.props.testID)).toEqual([
            'ValidatorSubnet-3',
            'ValidatorSubnet-8',
        ]);
        for (const row of rows) {
            expect(flatStyle(row.props.style).minHeight).toBe(listRowHeight);
            expect(innerFloor(row)).toBeLessThanOrEqual(listRowHeight);
        }
    });
});
