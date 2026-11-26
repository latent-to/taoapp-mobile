import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { routeStartPoints } from '@/src/lib/watch-capability';
import { devAccountsVerdict } from '@/src/backendless/availability';

let mockHarness: ReactHookHarness<void>;
let mockStorage: Record<string, string> = {};
let mockDeveloperMode = { enabled: true, loaded: true };
let mockGeneration = 1;
let mockClient: FakeClient;
let mockSwitchesRead = true;

interface FakeClient {
    genesis: string | null;
    getVerifiedGenesisHash(): string | null;
    ensureConnected: jest.Mock<Promise<void>, []>;
}

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useEffect: (f: () => void | (() => void), d?: readonly unknown[]) =>
        mockHarness.useEffect(f, d),
    useMemo: (f: () => unknown, d: readonly unknown[]) => mockHarness.useMemo(f, d),
    useCallback: (f: (...a: never[]) => unknown, d: readonly unknown[]) =>
        mockHarness.useCallback(f, d),
    useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
    useRef: (v: unknown) => mockHarness.useRef(v),
}));
const mockForget = jest.fn(async (_addresses: readonly string[]) => undefined);
jest.mock('@/src/lib/proxy-relationships-store', () => ({
    forgetDevAccountsRecords: (addresses: readonly string[]) => mockForget(addresses),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockStorage[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockStorage[key] ?? null),
        removeItem: jest.fn(async (key: string) => {
            delete mockStorage[key];
        }),
    },
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockGeneration }),
}));
jest.mock('@/src/hooks/useDeveloperMode', () => ({
    useDeveloperMode: () => mockDeveloperMode,
}));
// The switches as not yet read, while `mockSwitchesRead` says so; otherwise as the store has them.
jest.mock('@/src/lib/preference-store', () => {
    const actual = jest.requireActual('@/src/lib/preference-store');
    return {
        ...actual,
        usePreferenceLoaded: (store: unknown) =>
            actual.usePreferenceLoaded(store) && mockSwitchesRead,
    };
});
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => mockClient,
}));

const { useDevAccountsSync } = require('../useDevAccounts') as typeof import('../useDevAccounts');
const {
    devAccountAddress,
    enabledDevAccountsStore,
    getHeldDevAccounts,
    getShownDevAccounts,
    shownDevAccountKeypair,
} = require('@/src/lib/dev-accounts') as typeof import('@/src/lib/dev-accounts');
const { TAO_NETWORK_PROFILES } = require('@/src/config/tao-network');

const TESTNET = TAO_NETWORK_PROFILES.testnet.expectedGenesisHash as string;
const FINNEY = TAO_NETWORK_PROFILES.finney.expectedGenesisHash as string;

it.each(['Finney', 'pending'] as const)(
    'offers no dev route start points while the network verdict is %s',
    async verdict => {
        mockClient = client(TESTNET);
        await settle();
        expect(routeStartPoints(getShownDevAccounts())).toHaveLength(2);

        const genesis = verdict === 'Finney' ? FINNEY : null;
        mockClient = client(genesis, () => new Promise<void>(() => undefined));
        mockGeneration += 1;
        await settle();

        expect(devAccountsVerdict({ developerMode: true, verifiedGenesisHash: genesis })).toBe(
            verdict === 'Finney' ? 'hidden' : 'pending'
        );
        expect(getShownDevAccounts()).toEqual([]);
        expect(routeStartPoints(getShownDevAccounts())).toEqual([]);
        expect(shownDevAccountKeypair('dev-alice')).toBeNull();
        expect(shownDevAccountKeypair('dev-eve')).toBeNull();
    }
);

function client(genesis: string | null, connect?: () => Promise<void>): FakeClient {
    const fake: FakeClient = {
        genesis,
        getVerifiedGenesisHash: () => fake.genesis,
        ensureConnected: jest.fn(connect ?? (async () => undefined)),
    };
    return fake;
}

/** Renders, lets every effect and promise run, and renders once more for the stores it read. */
async function settle(): Promise<void> {
    mockHarness.render(() => useDevAccountsSync());
    await mockHarness.flush();
    mockHarness.render();
    await mockHarness.flush();
}

const shownIds = () => getShownDevAccounts().map(wallet => wallet.id);
const heldIds = () => getHeldDevAccounts()?.map(wallet => wallet.id) ?? null;

beforeEach(async () => {
    mockHarness = new ReactHookHarness();
    mockStorage = {};
    mockDeveloperMode = { enabled: true, loaded: true };
    mockGeneration = 1;
    mockSwitchesRead = true;
    await enabledDevAccountsStore.set(['alice', 'eve']);
});

afterEach(() => mockHarness.unmount());

it('shows the accounts switched on, in Developer mode on a verified chain that is not Finney’s', async () => {
    mockClient = client(TESTNET);
    await settle();
    expect(shownIds()).toEqual(['dev-alice', 'dev-eve']);
});

it('hides them outside Developer mode, and forgets which were on', async () => {
    mockClient = client(TESTNET);
    mockDeveloperMode = { enabled: false, loaded: true };
    await settle();
    expect(shownIds()).toEqual([]);
    expect(enabledDevAccountsStore.getCached()).toEqual([]);
    expect(mockStorage).toEqual({ dev_accounts_v1: '[]' });
    // Switched off with Developer mode, they leave as removed accounts do: their records too.
    expect(mockForget).toHaveBeenCalledWith([devAccountAddress('alice'), devAccountAddress('eve')]);
});

it('keeps the names while Developer mode has not been read yet', async () => {
    mockClient = client(TESTNET);
    mockDeveloperMode = { enabled: false, loaded: false };
    await settle();
    expect(shownIds()).toEqual([]);
    expect(enabledDevAccountsStore.getCached()).toEqual(['alice', 'eve']);
});

it('hides them on Finney’s chain, served by a node of one’s own as well', async () => {
    mockClient = client(FINNEY);
    await settle();
    expect(shownIds()).toEqual([]);
});

it('keeps them hidden until the chain is verified, then shows them', async () => {
    let connected!: () => void;
    mockClient = client(null, () => new Promise<void>(resolve => (connected = resolve)));
    await settle();
    expect(mockClient.ensureConnected).toHaveBeenCalledTimes(1);
    expect(shownIds()).toEqual([]);

    mockClient.genesis = TESTNET;
    connected();
    await settle();
    expect(shownIds()).toEqual(['dev-alice', 'dev-eve']);
});

it('keeps them hidden when the chain cannot be reached', async () => {
    mockClient = client(null, () => Promise.reject(new Error('offline')));
    await settle();
    expect(shownIds()).toEqual([]);
});

it('hides them, keys wiped, on a switch to Finney’s chain', async () => {
    mockClient = client(TESTNET);
    await settle();
    const lent = shownDevAccountKeypair('dev-alice')!;
    lent.secretKey.fill(0);

    mockClient = client(FINNEY);
    mockGeneration = 2;
    await settle();
    expect(shownIds()).toEqual([]);
    expect(shownDevAccountKeypair('dev-alice')).toBeNull();
});

describe('a network switch, while the new chain is verified', () => {
    /** On testnet with Alice's key in use, then switched to a client not verified yet. */
    async function switchedToUnverified(): Promise<{ verified: (genesis: string) => void }> {
        mockClient = client(TESTNET);
        await settle();
        shownDevAccountKeypair('dev-alice')!.secretKey.fill(0);

        let connected!: () => void;
        mockClient = client(null, () => new Promise<void>(resolve => (connected = resolve)));
        mockGeneration = 2;
        await settle();
        return {
            verified: genesis => {
                mockClient.genesis = genesis;
                connected();
            },
        };
    }

    it('holds the accounts out of the list, with no key, until there is a verdict', async () => {
        await switchedToUnverified();
        expect(shownIds()).toEqual([]);
        expect(heldIds()).toEqual(['dev-alice', 'dev-eve']);
        expect(shownDevAccountKeypair('dev-alice')).toBeNull();
    });

    it('shows them again once the chain is verified not to be Finney’s', async () => {
        const chain = await switchedToUnverified();
        chain.verified(`0x${'23'.repeat(32)}`);
        await settle();
        expect(shownIds()).toEqual(['dev-alice', 'dev-eve']);
        expect(heldIds()).toEqual(['dev-alice', 'dev-eve']);
    });

    it('lets them go once the chain is verified to be Finney’s', async () => {
        const chain = await switchedToUnverified();
        chain.verified(FINNEY);
        await settle();
        expect(shownIds()).toEqual([]);
        expect(heldIds()).toEqual([]);
    });

    it('lets them go when Developer mode is turned off meanwhile', async () => {
        await switchedToUnverified();
        mockDeveloperMode = { enabled: false, loaded: true };
        await settle();
        expect(heldIds()).toEqual([]);
    });
});

describe('a cold start', () => {
    it('lets nothing go, and holds nothing known, before the switches are read', async () => {
        mockSwitchesRead = false;
        mockDeveloperMode = { enabled: false, loaded: false };
        mockClient = client(TESTNET);
        await settle();
        expect(shownIds()).toEqual([]);
        expect(heldIds()).toBeNull();
    });

    it('holds the accounts switched on while Developer mode is not read, on any chain', async () => {
        mockDeveloperMode = { enabled: false, loaded: false };
        mockClient = client(FINNEY);
        await settle();
        expect(shownIds()).toEqual([]);
        expect(heldIds()).toEqual(['dev-alice', 'dev-eve']);
    });

    it('holds the accounts switched on, keyless, while the chain is verified', async () => {
        mockClient = client(null, () => new Promise<void>(() => undefined));
        await settle();
        expect(shownIds()).toEqual([]);
        expect(heldIds()).toEqual(['dev-alice', 'dev-eve']);
        expect(shownDevAccountKeypair('dev-alice')).toBeNull();
    });

    it('shows them once everything is read and the chain is verified not to be Finney’s', async () => {
        mockSwitchesRead = false;
        mockDeveloperMode = { enabled: true, loaded: false };
        let connected!: () => void;
        mockClient = client(null, () => new Promise<void>(resolve => (connected = resolve)));
        await settle();
        expect(heldIds()).toBeNull();

        mockSwitchesRead = true;
        await settle();
        expect(heldIds()).toEqual(['dev-alice', 'dev-eve']);

        mockDeveloperMode = { enabled: true, loaded: true };
        mockClient.genesis = TESTNET;
        connected();
        await settle();
        expect(shownIds()).toEqual(['dev-alice', 'dev-eve']);
        expect(heldIds()).toEqual(['dev-alice', 'dev-eve']);
    });

    it('lets them go once the chain is verified to be Finney’s', async () => {
        let connected!: () => void;
        mockClient = client(null, () => new Promise<void>(resolve => (connected = resolve)));
        await settle();
        mockClient.genesis = FINNEY;
        connected();
        await settle();
        expect(shownIds()).toEqual([]);
        expect(heldIds()).toEqual([]);
    });
});

it('hides them when the root unmounts', async () => {
    mockClient = client(TESTNET);
    await settle();
    mockHarness.unmount();
    expect(shownIds()).toEqual([]);
});
