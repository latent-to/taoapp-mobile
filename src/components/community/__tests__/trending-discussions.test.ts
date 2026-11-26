/**
 * The Metrics page's discussions: a summary is shown only for the request, network and scope it
 * was asked on, and so is its failure; a restored copy lands only on the network it was read
 * for, and one whose days have all passed waits for the live summary; a failure says so alone
 * when nothing is shown and above what is; and the starred subnets are read again whenever
 * Watchlist opens or the page comes back to it, a failed read keeping the cards shown.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { NetworkCacheScope } from '@/src/lib/network-cache-scope';
import { utcDay } from '@/src/lib/subnet-social';

let mockHarness: ReactHookHarness<any>;
type Pending = { resolve: (value: unknown) => void; reject: (cause: Error) => void };
const mockSummaries: Pending[] = [];
const mockWatchlists: Pending[] = [];
const mockRestores: Pending[] = [];
let mockScopes = 0;
const newScope = (): NetworkCacheScope => ({
    generation: ++mockScopes,
    genesisHash: `0xd${mockScopes}`,
    backendIdentity: 'https://api',
    customSessionId: null,
    persistence: 'persistent',
});
const mockState = { scope: newScope(), generation: 1, focus: 0 };
const deferred = (list: Pending[]) =>
    new Promise((resolve, reject) => list.push({ resolve, reject }));

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    const hooks = {
        useState: (value: unknown) => mockHarness.useState(value),
        useRef: (value: unknown) => mockHarness.useRef(value),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
    return { ...actual, ...hooks, __esModule: true, default: { ...actual, ...hooks } };
});
jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    StyleSheet: { create: (value: unknown) => value },
    TouchableOpacity: 'Touch',
}));
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
// Each return to the screen is a new focus: the effect runs again.
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn() }),
    useFocusEffect: (effect: () => void | (() => void)) =>
        mockHarness.useEffect(effect, [effect, mockState.focus]),
}));
jest.mock('@/src/components/ui/ScreenGround', () => ({ GroundFill: 'GroundFill' }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { text: {}, background: {} } }),
    spacing: {},
    textStyles: () => ({}),
    typography: { fontSize: { sm: 14, base: 15 }, lineHeight: { normal: 1.4 }, fontFamily: {} },
}));
jest.mock('@/src/components/SubnetLogo', () => ({ SubnetLogo: 'Logo' }));
jest.mock('@/src/components/subnet-detail/SocialCard', () => ({
    SOCIAL_MARK_SIZE: 32,
    SocialCard: 'SocialCard',
    SocialMeta: 'SocialMeta',
}));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ SkeletonBox: 'Skeleton' }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/SegmentedControl', () => ({ SegmentedControl: 'Segments' }));
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({ subnetScreenerData: [] }),
}));
jest.mock('@/src/lib/watchlist', () => ({ loadSubnetWatchlist: () => deferred(mockWatchlists) }));
jest.mock('@/src/lib/last-good-cache', () => ({
    createLastGoodCache: () => ({
        load: () => deferred(mockRestores),
        store: async () => undefined,
    }),
}));
jest.mock('@/src/lib/history-feeds', () => ({
    fetchDiscussionSummary: () => deferred(mockSummaries),
}));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/PaginatedListShell', () => ({ ListErrorState: 'ListErrorState' }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockState.generation }),
}));
// The active network stands in at its source, so the scope the section captures and the check
// whether it is still active are the app's own: they compare a scope field by field.
jest.mock('@/src/lib/network-boundaries', () => ({
    ...jest.requireActual('@/src/lib/network-boundaries'),
    getActiveNetworkScope: () => ({
        generation: mockState.scope.generation,
        verifiedGenesisHash: mockState.scope.genesisHash,
        expectedGenesisHash: mockState.scope.genesisHash,
        apiBaseUrl: mockState.scope.backendIdentity,
        customSessionId: mockState.scope.customSessionId,
        persistence: mockState.scope.persistence,
    }),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));

const { useTrendingDiscussions } =
    require('../TrendingDiscussionsSection') as typeof import('../TrendingDiscussionsSection');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
let refreshKey = 0;
const render = () => mockHarness.render(() => useTrendingDiscussions({ refreshKey }));
const body = () => walk(mockHarness.output.body);
/** What the section shows: the headlines, an error and where it stands, or its skeleton. */
const shown = () => {
    const nodes = body();
    return {
        skeleton: nodes.some(node => node.type?.name === 'DiscussionListSkeleton'),
        headlines: nodes
            .filter(node => node.type?.name === 'DiscussionCard')
            .map(node => node.props.discussion.headline),
        errors: nodes.filter(node => node.type === 'ListErrorState').map(node => node.props.error),
        errorAlone: mockHarness.output.body.type === 'ListErrorState',
    };
};
const item = (netuid: number, headline: string, day = utcDay()) => ({
    netuid,
    day,
    headline,
    total_messages: 10,
    unique_authors: 3,
});
const last = (list: Pending[]) => list[list.length - 1];
const openWatchlist = () => {
    walk(mockHarness.output.header)
        .find(node => node.type === 'Segments')
        .props.onValueChange('watchlist');
    render();
};
const refocus = () => {
    mockState.focus += 1;
    render();
};

beforeEach(async () => {
    mockSummaries.length = 0;
    mockWatchlists.length = 0;
    mockRestores.length = 0;
    mockState.scope = newScope();
    mockState.generation += 1;
    refreshKey = 0;
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockHarness = new ReactHookHarness();
    render();
    await mockHarness.flush();
});
afterEach(() => {
    mockHarness.unmount();
    jest.restoreAllMocks();
});

describe('the trending summary', () => {
    it('shows the summary its newest request read', async () => {
        last(mockSummaries).resolve([item(5, 'Live talk')]);
        await mockHarness.flush();
        expect(shown().headlines).toEqual(['Live talk']);
        expect(mockHarness.output.pageSource).toEqual({
            hasVisibleSource: true,
            liveLoading: false,
            liveReadFailed: false,
        });
    });

    it('drops an answer to a request a refresh replaced', async () => {
        const first = last(mockSummaries);
        refreshKey = 1;
        render();
        const second = last(mockSummaries);
        expect(second).not.toBe(first);
        first.resolve([item(5, 'Old talk')]);
        await mockHarness.flush();
        expect(shown().headlines).toEqual([]);
        second.resolve([item(6, 'New talk')]);
        await mockHarness.flush();
        expect(shown().headlines).toEqual(['New talk']);
    });

    it('drops the failure of a request a refresh replaced', async () => {
        const first = last(mockSummaries);
        refreshKey = 1;
        render();
        last(mockSummaries).resolve([item(6, 'New talk')]);
        await mockHarness.flush();
        first.reject(new Error('old request'));
        await mockHarness.flush();
        expect(shown()).toMatchObject({ errors: [], headlines: ['New talk'] });
    });

    it('drops an answer and a failure from another network or scope', async () => {
        const asked = last(mockSummaries);
        mockState.scope = newScope();
        render();
        asked.reject(new Error('old scope'));
        await mockHarness.flush();
        expect(shown().errors).toEqual([]);
        expect(mockHarness.output.pageSource.liveReadFailed).toBe(false);

        refocus();
        const next = last(mockSummaries);
        mockState.generation += 1;
        render();
        next.resolve([item(5, 'Other network')]);
        await mockHarness.flush();
        expect(shown().headlines).toEqual([]);
    });

    it('says a failure alone when nothing is shown, and above what is', async () => {
        last(mockSummaries).reject(new Error('down'));
        await mockHarness.flush();
        expect(shown()).toMatchObject({ errorAlone: true, errors: ["Couldn't load discussions."] });

        // A restored copy is shown: the failure stands above its cards.
        last(mockRestores).resolve({ data: [item(5, 'Kept talk')], observedAt: 1 });
        await mockHarness.flush();
        expect(shown()).toMatchObject({
            errorAlone: false,
            errors: ["Couldn't load discussions."],
            headlines: ['Kept talk'],
        });
    });
});

describe('a restored summary', () => {
    it('lands only on the network it was read for', async () => {
        const restore = last(mockRestores);
        mockState.scope = newScope();
        render();
        restore.resolve({ data: [item(5, 'Kept elsewhere')], observedAt: 1 });
        await mockHarness.flush();
        expect(shown().headlines).toEqual([]);
    });

    it('lands only on the scope it was read for, even one naming the same network', async () => {
        const restore = last(mockRestores);
        // Left and come back: the same network and backend, a new generation.
        mockState.scope = { ...mockState.scope, generation: mockState.scope.generation + 100 };
        render();
        restore.resolve({ data: [item(5, 'Kept before')], observedAt: 1 });
        await mockHarness.flush();
        expect(shown().headlines).toEqual([]);
    });

    it('waits for the live summary when all its days have passed', async () => {
        last(mockRestores).resolve({ data: [item(5, 'Long ago', '2020-01-01')], observedAt: 1 });
        await mockHarness.flush();
        expect(shown().skeleton).toBe(true);
        last(mockSummaries).resolve([]);
        await mockHarness.flush();
        expect(shown().skeleton).toBe(false);
    });
});

describe('the watchlist tab', () => {
    beforeEach(async () => {
        last(mockSummaries).resolve([item(5, 'Starred talk'), item(6, 'Other talk')]);
        await mockHarness.flush();
    });

    it('reads the stars each time it opens, and on each return to the page', async () => {
        expect(mockWatchlists).toHaveLength(0);
        openWatchlist();
        expect(mockWatchlists).toHaveLength(1);
        last(mockWatchlists).resolve([5]);
        await mockHarness.flush();
        expect(shown().headlines).toEqual(['Starred talk']);
        refocus();
        expect(mockWatchlists).toHaveLength(2);
    });

    it('keeps the starred cards shown when a later read fails, the failure above them', async () => {
        openWatchlist();
        last(mockWatchlists).resolve([5]);
        await mockHarness.flush();
        refocus();
        last(mockWatchlists).reject(new Error('storage'));
        await mockHarness.flush();
        expect(shown()).toMatchObject({
            errorAlone: false,
            errors: ["Couldn't load your watchlist."],
            headlines: ['Starred talk'],
        });
    });

    it('says a failed first read alone', async () => {
        openWatchlist();
        last(mockWatchlists).reject(new Error('storage'));
        await mockHarness.flush();
        expect(shown()).toMatchObject({
            errorAlone: true,
            errors: ["Couldn't load your watchlist."],
        });
    });
});
