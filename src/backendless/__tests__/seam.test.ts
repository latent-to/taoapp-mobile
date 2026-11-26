import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
/** The network the hooks run on: a real profile, its capabilities and its genesis. */
let mockProfile: any;
/** Every feed asked for, with the owner it was asked for (null: switched off). */
const mockAsked: Array<{ feed: unknown; owner: unknown; fetch: (owner: any) => unknown }> = [];
const mockData = new Map<unknown, unknown>();
const mockChainMetagraph = jest.fn();
const mockChainIdentities = jest.fn();
const mockChainSubnetValidators = jest.fn();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({
        profile: mockProfile,
        capabilities: mockProfile.capabilities,
        generation: 1,
    }),
}));
jest.mock('@/src/hooks/use-subtensor', () => ({
    useSubtensor: () => ({
        getRootMetagraphFromChain: mockChainMetagraph,
        getValidatorIdentitiesFromChain: mockChainIdentities,
        getSubnetValidatorsFromChain: mockChainSubnetValidators,
    }),
}));
jest.mock('@/src/hooks/useCachedFeed', () => ({
    useCachedFeed: (feed: unknown, owner: unknown, fetch: (owner: any) => unknown) => {
        mockAsked.push({ feed, owner, fetch });
        return {
            data: owner === null ? null : (mockData.get(feed) ?? null),
            loading: false,
            failed: false,
            refresh: jest.fn(async () => undefined),
        };
    },
}));
const mockEstimatedRootApy = jest.fn();
jest.mock('@/src/lib/tao-api-service', () => ({
    fetchMetagraph: jest.fn(),
    fetchLatestValidatorApy: jest.fn(),
    fetchValidatorIdentities: jest.fn(),
    fetchEstimatedRootApy: () => mockEstimatedRootApy(),
}));

const { useRootValidators } = require('../useRootValidators');
const { useSubnetValidators } = require('../useSubnetValidators');
const { useEstimatedRootApy } = require('../useEstimatedRootApy');
const {
    rootMetagraphFeed,
    validatorApyFeed,
    validatorIdentitiesFeed,
} = require('@/src/lib/validator-feeds');
const {
    chainRootMetagraphFeed,
    chainSubnetValidatorsFeed,
    chainValidatorIdentitiesFeed,
} = require('@/src/backendless/feeds');
const { hotkeySetOwner } = require('@/src/backendless/validators');
const { TAO_NETWORK_PROFILES } = require('@/src/config/tao-network');
const { createCustomNetworkProfile } = require('@/src/lib/custom-rpc');
const { TAO_APP_VALIDATOR } = require('@/src/lib/swap/validators');
const { recommendedValidatorFor } = require('../availability');

const FINNEY = TAO_NETWORK_PROFILES.finney;
const TESTNET = TAO_NETWORK_PROFILES.testnet;
/** A node of one's own on Finney's chain: no backend, Finney's genesis. */
const FINNEY_NODE = createCustomNetworkProfile({
    sessionId: 'own-node',
    endpoint: 'wss://own-node.example',
    verifiedGenesisHash: FINNEY.expectedGenesisHash,
    generation: 2,
    direct: { account: true, receive: true, send: true, stake: true, trade: true, shield: true },
});

const HOT_A = '5CsvRJXuR955WojnGMdok1hbhffZyB4N5ocrv82f3p5A2zVp';
const HOT_B = '5GKH9FPPnWSUoeeTJp19wVtd84XqFW4pyK2ijV2GsFbhTrP1';
const ownerOf = (feed: unknown) => mockAsked.filter(entry => entry.feed === feed).at(-1)?.owner;

beforeEach(() => {
    mockAsked.length = 0;
    mockData.clear();
    mockChainMetagraph.mockReset();
    mockChainIdentities.mockReset();
    mockChainSubnetValidators.mockReset();
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

it('reads Root, stake and names from the chain where there is no backend — never the backend', () => {
    mockProfile = TESTNET;
    mockData.set(chainRootMetagraphFeed, [
        { block_number: 1, netuid: 0, uid: 0, hotkey: HOT_A, alpha_stake: 10 },
        { block_number: 1, netuid: 0, uid: 1, hotkey: HOT_B, alpha_stake: 20 },
    ]);
    mockData.set(chainValidatorIdentitiesFeed, [{ hotkey: HOT_A, name: 'Alpha', image: '' }]);
    const root = mockHarness.render(() => useRootValidators());

    // The backend's three feeds are switched off.
    expect(ownerOf(rootMetagraphFeed)).toBeNull();
    expect(ownerOf(validatorApyFeed)).toBeNull();
    expect(ownerOf(validatorIdentitiesFeed)).toBeNull();
    // The chain is asked for Root and for the names of Root's own validators.
    expect(ownerOf(chainRootMetagraphFeed)).toBe(0);
    expect(ownerOf(chainValidatorIdentitiesFeed)).toBe(hotkeySetOwner([HOT_A, HOT_B]));
    // The read asks for exactly the hotkeys its own owner names.
    const identityRead = mockAsked.find(entry => entry.feed === chainValidatorIdentitiesFeed)!;
    identityRead.fetch(identityRead.owner);
    expect(mockChainIdentities).toHaveBeenCalledWith([HOT_A, HOT_B].sort());

    expect(root.validators).toEqual([
        {
            hotkey: HOT_A,
            name: 'Alpha',
            logoUrl: '',
            stakeTao: 10,
            apy: null,
            dividendsPerDay: null,
        },
        { hotkey: HOT_B, name: '', logoUrl: '', stakeTao: 20, apy: null, dividendsPerDay: null },
    ]);
});

it('reads everything from the backend where there is one — never the chain', () => {
    mockProfile = FINNEY;
    mockData.set(rootMetagraphFeed, [
        { block_number: 1, netuid: 0, uid: 0, hotkey: HOT_A, alpha_stake: 10 },
    ]);
    mockHarness.render(() => useRootValidators());

    expect(ownerOf(rootMetagraphFeed)).toBe(0);
    expect(ownerOf(validatorApyFeed)).toBe(0);
    expect(ownerOf(validatorIdentitiesFeed)).toBe('all');
    expect(ownerOf(chainRootMetagraphFeed)).toBeNull();
    expect(ownerOf(chainValidatorIdentitiesFeed)).toBeNull();
    expect(mockChainMetagraph).not.toHaveBeenCalled();
    expect(mockChainIdentities).not.toHaveBeenCalled();
});

it('reads nothing at all while switched off', () => {
    mockProfile = TESTNET;
    mockHarness.render(() => useRootValidators(false));
    expect(mockAsked.every(entry => entry.owner === null)).toBe(true);
});

describe('a subnet’s validators for the swap picker', () => {
    it('lists them from the chain where there is no backend, named from the chain', () => {
        mockProfile = TESTNET;
        mockData.set(chainSubnetValidatorsFeed, [
            { hotkey: HOT_A, stakeAlpha: 5 },
            { hotkey: HOT_B, stakeAlpha: 50 },
        ]);
        mockData.set(chainValidatorIdentitiesFeed, [{ hotkey: HOT_B, name: 'Bee', image: '' }]);
        const subnet = mockHarness.render(() =>
            useSubnetValidators(3, recommendedValidatorFor(mockProfile))
        );

        expect(ownerOf(validatorApyFeed)).toBeNull();
        expect(ownerOf(validatorIdentitiesFeed)).toBeNull();
        expect(ownerOf(chainSubnetValidatorsFeed)).toBe(3);
        mockAsked.find(entry => entry.feed === chainSubnetValidatorsFeed)!.fetch(3);
        expect(mockChainSubnetValidators).toHaveBeenCalledWith(3);
        expect(ownerOf(chainValidatorIdentitiesFeed)).toBe(hotkeySetOwner([HOT_A, HOT_B]));
        expect(subnet.choices).toEqual([
            { hotkey: HOT_B, name: 'Bee', totalStake: 50 },
            { hotkey: HOT_A, name: '', totalStake: 5 },
        ]);
    });

    it('recommends TAO.app on a node of Finney’s chain, though the list is read from the chain', () => {
        mockProfile = FINNEY_NODE;
        mockData.set(chainSubnetValidatorsFeed, [
            { hotkey: HOT_A, stakeAlpha: 5 },
            { hotkey: HOT_B, stakeAlpha: 50 },
        ]);
        const subnet = mockHarness.render(() =>
            useSubnetValidators(3, recommendedValidatorFor(mockProfile))
        );

        expect(ownerOf(validatorApyFeed)).toBeNull();
        expect(ownerOf(chainSubnetValidatorsFeed)).toBe(3);
        expect(subnet.choices).toEqual([
            { hotkey: TAO_APP_VALIDATOR, name: '', totalStake: null },
            { hotkey: HOT_B, name: '', totalStake: 50 },
            { hotkey: HOT_A, name: '', totalStake: 5 },
        ]);
    });

    it('asks the backend where there is one — never the chain', () => {
        mockProfile = FINNEY;
        mockHarness.render(() => useSubnetValidators(3, recommendedValidatorFor(mockProfile)));
        expect(ownerOf(validatorApyFeed)).toBe(3);
        expect(ownerOf(chainSubnetValidatorsFeed)).toBeNull();
        expect(ownerOf(chainValidatorIdentitiesFeed)).toBeNull();
        expect(mockChainSubnetValidators).not.toHaveBeenCalled();
    });
});

describe('the estimated Root APY', () => {
    beforeEach(() => mockEstimatedRootApy.mockReset());

    it('asks no backend where there is none, and says why there is no figure', async () => {
        mockProfile = TESTNET;
        const apy = mockHarness.render(() => useEstimatedRootApy());
        // Settled on the very first frame: no shimmer before the "—".
        expect(apy.settled).toBe(true);
        await mockHarness.flush();
        expect(mockEstimatedRootApy).not.toHaveBeenCalled();
        expect(mockHarness.output).toEqual({
            value: null,
            settled: true,
            help: 'validator-backend-figures',
        });
        expect(apy.help).toBe('validator-backend-figures');
    });

    it('reads the latest backend figure where there is a backend', async () => {
        mockProfile = FINNEY;
        mockEstimatedRootApy.mockResolvedValue([
            { timestamp: '2026-10-01T00:00:00Z', est_apy: 4.1 },
            { timestamp: '2026-10-02T00:00:00Z', est_apy: 4.2 },
        ]);
        mockHarness.render(() => useEstimatedRootApy());
        await mockHarness.flush();
        expect(mockHarness.output).toEqual({ value: 4.2, settled: true, help: 'validator-apy' });
    });
});
