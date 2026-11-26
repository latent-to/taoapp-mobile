/**
 * WalletProvider, drawn with one setup. Each group below keeps the stand-ins its tests were
 * written against: a module a group stands in for is its group's (`mockRegister`) while that
 * group runs, and the real one in every other group.
 */
import { encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { WalletContextValue, StoredWallet, TransactionPayload } from '@/src/types/wallet';

let mockHarness: ReactHookHarness<React.ReactElement>;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
        useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
    };
});
jest.mock('react-native-get-random-values', () => ({}));
jest.mock('uuid', () => ({ v4: jest.fn(() => 'wallet-id') }));

/** The group whose tests run, and each group's stand-ins by module, each made once. */
let mockGroup = '';
const mockFactories = new Map<string, () => object>();
const mockInstances = new Map<string, object>();
function mockRegister(group: string, name: string, factory: () => object): void {
    mockFactories.set(`${group}|${name}`, factory);
}
function mockModule(name: string): object {
    const current = (): Record<PropertyKey, unknown> => {
        const key = `${mockGroup}|${name}`;
        const factory = mockFactories.get(key);
        if (!factory) return jest.requireActual(name);
        if (!mockInstances.has(key)) mockInstances.set(key, factory());
        return mockInstances.get(key) as Record<PropertyKey, unknown>;
    };
    return new Proxy(
        {},
        {
            get: (_target, prop) => (prop === '__esModule' ? true : current()[prop]),
            has: (_target, prop) => prop in current(),
            ownKeys: () => Reflect.ownKeys(current()),
            getOwnPropertyDescriptor: (_target, prop) => {
                const descriptor = Reflect.getOwnPropertyDescriptor(current(), prop);
                return descriptor && { ...descriptor, configurable: true };
            },
        }
    );
}
jest.mock('@/src/lib/ledger-auto-connect', () => mockModule('@/src/lib/ledger-auto-connect'));
jest.mock('@/src/contexts/AppLockContext', () => mockModule('@/src/contexts/AppLockContext'));
jest.mock('@/src/contexts/NetworkContext', () => mockModule('@/src/contexts/NetworkContext'));
jest.mock('@/src/wallets', () => mockModule('@/src/wallets'));
jest.mock('@/src/lib/subtensor-client-owner', () => mockModule('@/src/lib/subtensor-client-owner'));
jest.mock('@/src/lib/ledger-transaction', () => mockModule('@/src/lib/ledger-transaction'));
jest.mock('@/src/lib/wallet-store', () => mockModule('@/src/lib/wallet-store'));
jest.mock('@/src/lib/auth-service', () => mockModule('@/src/lib/auth-service'));
jest.mock('@/src/lib/in-app-wallet', () => mockModule('@/src/lib/in-app-wallet'));
jest.mock('@/src/lib/subtensor-ws-client', () => mockModule('@/src/lib/subtensor-ws-client'));
jest.mock('@/src/lib/sentry-utils', () => mockModule('@/src/lib/sentry-utils'));
jest.mock('@/src/lib/app-lock', () => mockModule('@/src/lib/app-lock'));
jest.mock('@/src/lib/app-lock-onboarding', () => mockModule('@/src/lib/app-lock-onboarding'));
jest.mock('@/src/lib/network-boundaries', () => mockModule('@/src/lib/network-boundaries'));
jest.mock('@/src/lib/wallet-reconnect', () => mockModule('@/src/lib/wallet-reconnect'));
jest.mock('@react-native-async-storage/async-storage', () =>
    mockModule('@react-native-async-storage/async-storage')
);
jest.mock('@/src/lib/wallet-recovery-store', () => mockModule('@/src/lib/wallet-recovery-store'));
jest.mock('@/src/lib/account-cache-clear', () => mockModule('@/src/lib/account-cache-clear'));
jest.mock('@/src/lib/proxy-relationships-store', () =>
    mockModule('@/src/lib/proxy-relationships-store')
);
jest.mock('@/src/lib/storage', () => mockModule('@/src/lib/storage'));
jest.mock('react-native-url-polyfill', () => mockModule('react-native-url-polyfill'));
jest.mock('react-native', () => mockModule('react-native'));

/**
 * The scope a group's network answers with: Finney's verified genesis, as a running app has. A
 * scope without one sends the pure-proxy read down its failure path on every render.
 */
const mockFinneyScope = (generation: number) => {
    const genesis = (
        jest.requireActual('@/src/config/tao-network') as typeof import('@/src/config/tao-network')
    ).TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
    return {
        generation,
        expectedGenesisHash: genesis,
        verifiedGenesisHash: genesis,
        apiBaseUrl: null,
        customSessionId: null,
        persistence: 'persistent' as const,
    };
};
/** An empty device store, for a group that reads it through the real modules. */
const mockEmptyAsyncStorage = () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async () => undefined),
        getItem: jest.fn(async () => null),
        removeItem: jest.fn(async () => undefined),
        getAllKeys: jest.fn(async () => []),
        multiRemove: jest.fn(async () => undefined),
    },
});

let WalletProvider: typeof import('@/src/contexts/WalletContext').WalletProvider;
beforeAll(() => {
    ({ WalletProvider } =
        require('@/src/contexts/WalletContext') as typeof import('@/src/contexts/WalletContext'));
});
// Every spy a test or its setup takes is put back after it, whether its assertions passed or
// not: a spy left in place would answer for the next test.
afterEach(() => jest.restoreAllMocks());

describe('signing for a site through the provider', () => {
    /**
     * Signing for a site passes one chokepoint: a locked session refuses before any prompt; a
     * key on this phone is asked for Face ID or the passcode only while App Lock's "Confirm
     * transactions" is on, as the app's own signatures are, and a Ledger never — its own screen
     * confirms (2026-10-23); then the lease is taken at once.
     *
     * In-app signing passes the "Confirm transactions" chokepoint the same way: every signature
     * by a key on this phone is asked for, the lease it signs with is taken after the answer, and
     * an intent asks once for all its signatures.
     */
    mockGroup = 'site';
    beforeAll(() => {
        mockGroup = 'site';
    });
    const wallet: StoredWallet = {
        id: 'main',
        label: 'Main',
        source: 'created',
        address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        createdAt: '2026-08-20T00:00:00.000Z',
    };
    const ledgerKey = new Uint8Array(32).fill(1);
    const mockLedgerWallet: StoredWallet = {
        id: 'ledger',
        label: 'Ledger 1',
        source: 'ledger',
        address: encodeAddress(ledgerKey, 42),
        createdAt: '2026-10-06T00:00:00.000Z',
        ledger: {
            version: 1,
            protocol: 'generic',
            app: 'Polkadot',
            cryptoType: 'ed25519',
            ss58Prefix: 42,
            publicKey: u8aToHex(ledgerKey),
            derivationPath: "m/44'/354'/0'/0'/0'",
            accountIndex: 0,
            addressOffset: 0,
            deviceId: 'device-1',
        },
    };
    /** Another key on this phone: a relay, or the key a route signs with. */
    const mockRelayWallet: StoredWallet = {
        id: 'relay',
        label: 'Relay',
        source: 'imported',
        address: encodeAddress(new Uint8Array(32).fill(7), 42),
        createdAt: '2026-10-15T00:00:00.000Z',
    };
    function sitePayload(address: string): TransactionPayload {
        return {
            address,
            blockHash: '0x01',
            blockNumber: '0x01',
            era: '0x00',
            genesisHash: '0x02',
            method: '0x0000',
            nonce: '0x00',
            specVersion: '0x01',
            tip: '0x00',
            transactionVersion: '0x01',
            signedExtensions: [],
            version: 4,
            withSignedTransaction: true,
            mode: 0,
        };
    }

    const mockOrder: string[] = [];
    let mockAuth: { ok: true } | { ok: false; reason: string } = { ok: true };
    const mockRequireFreshAuthentication = jest.fn(async (prompt: string) => {
        mockOrder.push(`ask:${prompt}`);
        return mockAuth;
    });
    let mockLocked = false;
    let mockLeases = 0;
    const mockAcquireOperationLease = jest.fn(() => {
        mockOrder.push('lease');
        if (mockLocked) {
            const { AppLockOperationBlockedError } = jest.requireActual('@/src/lib/app-lock');
            throw new AppLockOperationBlockedError();
        }
        mockLeases += 1;
        return { policy: 'disabled', generation: null, taken: mockLeases };
    });
    let mockLockGeneration = 1;
    let mockActiveId: string | null = null;
    const mockInAppSignTransaction = jest.fn(async (_walletId: string) => {
        mockOrder.push('sign');
        return '0xinapp';
    });
    const mockActiveAdapter = {
        connect: jest.fn(async () => '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY'),
        signTransaction: jest.fn(async () => {
            mockOrder.push('sign');
            return '0xactive';
        }),
    };
    const mockSignWrappedBytes = jest.fn(async () => {
        mockOrder.push('sign');
        return '0xsig';
    });
    const mockSignPayload = jest.fn(async () => {
        mockOrder.push('sign');
        return '0xpayloadsig';
    });
    const mockLedgerAdapter = {
        connect: jest.fn(async () => undefined),
        cancelOperation: jest.fn(),
        signMessageBytes: jest.fn(async () => {
            mockOrder.push('device');
            return '0xledgersig';
        }),
        signTransaction: jest.fn(async () => {
            mockOrder.push('device');
            return '0xextrinsic';
        }),
    };

    mockRegister('site', '@/src/lib/ledger-auto-connect', () => ({
        useLedgerAutoConnectEnabled: () => true,
    }));
    mockRegister('site', '@/src/contexts/AppLockContext', () => ({
        useAppLock: () => ({
            acquireOperationLease: mockAcquireOperationLease,
            requireFreshAuthentication: mockRequireFreshAuthentication,
            getState: () => ({ status: 'enabled', generation: mockLockGeneration }),
        }),
    }));
    mockRegister('site', '@/src/contexts/NetworkContext', () => ({
        useNetwork: () => ({ generation: 1 }),
    }));
    mockRegister('site', '@/src/wallets', () => ({
        WalletRegistry: {
            getAdapter: jest.fn(() => mockActiveAdapter),
            setActiveInAppWallet: jest.fn(),
            getLedgerAdapter: () => mockLedgerAdapter,
        },
    }));
    mockRegister('site', '@/src/lib/subtensor-client-owner', () => ({
        getActiveSubtensorClient: () => ({
            prepareLedgerSiteTransaction: async (payload: object) => ({
                payload: { ...payload, mode: 1 },
            }),
            prepareLedgerTransaction: async (payload: object) => ({ payload }),
        }),
    }));
    mockRegister('site', '@/src/lib/ledger-transaction', () => ({
        assertLedgerPreparedTransaction: jest.fn(),
        revalidateLedgerPreparedTransaction: jest.fn(async () => undefined),
        ledgerSiteSignatureOf: () => '0xsitesig',
    }));
    mockRegister('site', '@/src/lib/wallet-store', () => ({
        getDurableWallets: jest.fn(async () => [wallet, mockLedgerWallet, mockRelayWallet]),
        subscribeWallets: jest.fn(() => () => undefined),
        getWallets: jest.fn(async () => [wallet, mockLedgerWallet, mockRelayWallet]),
        getActiveWalletId: jest.fn(async () => mockActiveId),
        setActiveWalletId: jest.fn(async () => undefined),
        clearActiveWalletId: jest.fn(async () => undefined),
    }));
    mockRegister('site', '@/src/lib/auth-service', () => ({ logout: jest.fn() }));
    mockRegister('site', '@/src/lib/in-app-wallet', () => ({
        generateMnemonicPreview: jest.fn(),
        importWallet: jest.fn(),
        deleteWallet: jest.fn(),
        deriveAddressFromMnemonic: jest.fn(),
        signWrappedBytes: () => mockSignWrappedBytes(),
        signPayload: () => mockSignPayload(),
        signTransaction: (walletId: string) => mockInAppSignTransaction(walletId),
    }));
    mockRegister('site', '@/src/lib/subtensor-ws-client', () => ({
        isValidSubstrateAddress: jest.fn(),
    }));
    mockRegister('site', '@/src/lib/sentry-utils', () => ({
        syncWalletContext: jest.fn(),
        captureError: jest.fn(),
    }));
    mockRegister('site', '@/src/lib/app-lock', () => ({
        ...jest.requireActual('@/src/lib/app-lock'),
        executeWithAppLockOperationLease: jest.fn((_lease: unknown, operation: () => unknown) =>
            operation()
        ),
    }));
    mockRegister('site', '@/src/lib/app-lock-onboarding', () => ({
        hasNoPersistedLocalWallet: jest.fn(() => false),
    }));
    mockRegister('site', '@/src/lib/network-boundaries', () => ({
        assertActiveNetworkCapability: jest.fn(),
        getActiveNetworkScope: () => mockFinneyScope(1),
    }));
    mockRegister('site', '@react-native-async-storage/async-storage', mockEmptyAsyncStorage);

    const { confirmTransactionsStore } =
        require('@/src/lib/app-lock-preference') as typeof import('@/src/lib/app-lock-preference');
    /** The site group's lease runner: the one the provider signs through. */
    const executeWithAppLockOperationLease = () =>
        jest.mocked(
            (require('@/src/lib/app-lock') as typeof import('@/src/lib/app-lock'))
                .executeWithAppLockOperationLease
        );

    function walletValue(): WalletContextValue {
        return (mockHarness.output.props as { value: WalletContextValue }).value;
    }

    describe('signing for a site', () => {
        let mockConfirm = true;

        beforeEach(async () => {
            mockHarness = new ReactHookHarness();
            mockOrder.length = 0;
            mockAuth = { ok: true };
            mockLocked = false;
            mockConfirm = true;
            jest.spyOn(confirmTransactionsStore, 'load').mockImplementation(
                async () => mockConfirm
            );
            mockSignWrappedBytes.mockClear();
            mockSignPayload.mockClear();
            mockLedgerAdapter.signMessageBytes.mockClear();
            mockLedgerAdapter.signTransaction.mockClear();
            mockRequireFreshAuthentication.mockClear();
            mockHarness.render(() => WalletProvider({ children: null }));
            await mockHarness.flush();
            await mockHarness.flush();
        });

        afterEach(() => {
            mockHarness.unmount();
            jest.restoreAllMocks();
        });

        /** Every site-signing path the provider offers, each with the account it signs for. */
        const paths = {
            'a transaction by a key': () =>
                walletValue().signPayloadForSite(wallet.address, sitePayload(wallet.address), 'x'),
            'a sign-in by a key': () =>
                walletValue().signBytesForSite(wallet.address, new Uint8Array([1]), 'x'),
            'a transaction on a Ledger': () =>
                walletValue().signSitePayloadOnLedger(
                    mockLedgerWallet.address,
                    sitePayload(mockLedgerWallet.address),
                    'x'
                ),
            'a sign-in on a Ledger': () =>
                walletValue().signBytesForSite(mockLedgerWallet.address, new Uint8Array([1]), 'x'),
        };

        it('asks, takes the lease, then signs', async () => {
            await expect(
                walletValue().signBytesForSite(wallet.address, new Uint8Array([1]), 'Sign in to x')
            ).resolves.toBe('0xsig');
            expect(mockOrder).toEqual(['lease', 'ask:Sign in to x', 'lease', 'sign']);
        });

        it('asks for a key on this phone under Confirm transactions, for a transaction and a sign-in', async () => {
            await expect(paths['a transaction by a key']()).resolves.toBe('0xpayloadsig');
            expect(mockOrder).toEqual(['lease', 'ask:x', 'lease', 'sign']);
            mockOrder.length = 0;
            await expect(paths['a sign-in by a key']()).resolves.toBe('0xsig');
            expect(mockOrder).toEqual(['lease', 'ask:x', 'lease', 'sign']);
        });

        it('signs a key without asking when Confirm transactions is off', async () => {
            mockConfirm = false;
            await expect(paths['a transaction by a key']()).resolves.toBe('0xpayloadsig');
            await expect(paths['a sign-in by a key']()).resolves.toBe('0xsig');
            expect(mockRequireFreshAuthentication).not.toHaveBeenCalled();
            expect(mockOrder).toEqual(['lease', 'lease', 'sign', 'lease', 'lease', 'sign']);
        });

        it('never asks for a Ledger, even under Confirm transactions: its own screen confirms', async () => {
            await expect(paths['a transaction on a Ledger']()).resolves.toEqual({
                signature: '0xsitesig',
                signedExtrinsic: '0xextrinsic',
            });
            await expect(paths['a sign-in on a Ledger']()).resolves.toBe('0xledgersig');
            expect(mockRequireFreshAuthentication).not.toHaveBeenCalled();
            expect(mockLedgerAdapter.signTransaction).toHaveBeenCalledTimes(1);
            expect(mockLedgerAdapter.signMessageBytes).toHaveBeenCalledTimes(1);
            expect(mockSignPayload).not.toHaveBeenCalled();
            expect(mockSignWrappedBytes).not.toHaveBeenCalled();
        });

        it('signs with the swipe alone on a phone with no screen lock', async () => {
            mockAuth = { ok: false, reason: 'not-configured' };
            await expect(
                walletValue().signBytesForSite(wallet.address, new Uint8Array([1]), 'x')
            ).resolves.toBe('0xsig');
        });

        it('does not sign when the check is cancelled or fails', async () => {
            mockAuth = { ok: false, reason: 'cancelled' };
            await expect(
                walletValue().signBytesForSite(wallet.address, new Uint8Array([1]), 'x')
            ).rejects.toMatchObject({ name: 'SiteAuthenticationError', silent: true });
            mockAuth = { ok: false, reason: 'failed' };
            await expect(
                walletValue().signBytesForSite(wallet.address, new Uint8Array([1]), 'x')
            ).rejects.toThrow('Not recognised');
            expect(mockSignWrappedBytes).not.toHaveBeenCalled();
        });

        it.each(Object.keys(paths) as (keyof typeof paths)[])(
            'refuses under a locked session before any prompt: %s',
            async path => {
                mockLocked = true;
                await expect(paths[path]()).rejects.toThrow('Unlock');
                expect(mockRequireFreshAuthentication).not.toHaveBeenCalled();
                expect(mockSignPayload).not.toHaveBeenCalled();
                expect(mockSignWrappedBytes).not.toHaveBeenCalled();
                expect(mockLedgerAdapter.signTransaction).not.toHaveBeenCalled();
                expect(mockLedgerAdapter.signMessageBytes).not.toHaveBeenCalled();
            }
        );
    });

    describe('signing in the app under Confirm transactions', () => {
        const route = (leaf: string) => ({ leaf, target: wallet.address });
        const payloadOf = (address: string, mode: 0 | 1 = 0): TransactionPayload => ({
            ...sitePayload(address),
            mode,
        });

        /** Every in-app signing path the provider offers, each signing by a key on this phone. */
        const paths = {
            'the account in view': () => walletValue().signTransaction(payloadOf(wallet.address)),
            'a relay': () =>
                walletValue().signTransactionAs(
                    mockRelayWallet.id,
                    payloadOf(mockRelayWallet.address)
                ),
            "a route's key": () =>
                walletValue().signAsLeaf(
                    route(mockRelayWallet.id),
                    payloadOf(mockRelayWallet.address)
                ),
        };
        type Path = keyof typeof paths;

        beforeEach(async () => {
            mockHarness = new ReactHookHarness();
            mockOrder.length = 0;
            mockAuth = { ok: true };
            mockLocked = false;
            mockLeases = 0;
            mockLockGeneration = 1;
            mockActiveId = wallet.id;
            jest.spyOn(confirmTransactionsStore, 'load').mockImplementation(async () => true);
            mockRequireFreshAuthentication.mockClear();
            mockInAppSignTransaction.mockClear();
            mockActiveAdapter.signTransaction.mockClear();
            mockLedgerAdapter.signTransaction.mockClear();
            executeWithAppLockOperationLease().mockClear();
            mockHarness.render(() => WalletProvider({ children: null }));
            await mockHarness.flush();
            await mockHarness.flush();
            mockOrder.length = 0;
            mockLeases = 0;
        });

        afterEach(() => {
            mockHarness.unmount();
            mockActiveId = null;
            jest.restoreAllMocks();
        });

        it.each(Object.keys(paths) as Path[])('asks before it signs: %s', async path => {
            await expect(paths[path]()).resolves.toMatch(/^0x/);
            expect(mockOrder).toEqual(['lease', 'ask:Confirm transaction', 'lease', 'sign']);
        });

        it.each(Object.keys(paths) as Path[])(
            'signs nothing when the check is cancelled: %s',
            async path => {
                mockAuth = { ok: false, reason: 'cancelled' };
                await expect(paths[path]()).rejects.toMatchObject({
                    name: 'TransactionConfirmationError',
                    reason: 'cancelled',
                });
                expect(mockOrder).not.toContain('sign');
            }
        );

        it.each(Object.keys(paths) as Path[])(
            'signs with the lease taken after the check, never the one taken before: %s',
            async path => {
                await paths[path]();
                const signedWith = executeWithAppLockOperationLease().mock.calls.at(-1)![0];
                expect(signedWith).toMatchObject({ taken: mockLeases });
                expect(mockLeases).toBe(2);
            }
        );

        it.each(Object.keys(paths) as Path[])(
            'declines when the session locks while the check is open: %s',
            async path => {
                mockRequireFreshAuthentication.mockImplementationOnce(async (prompt: string) => {
                    mockOrder.push(`ask:${prompt}`);
                    mockLocked = true;
                    return { ok: true };
                });
                await expect(paths[path]()).rejects.toMatchObject({
                    name: 'TransactionConfirmationError',
                    reason: 'cancelled',
                });
                expect(mockOrder).not.toContain('sign');
            }
        );

        it("does not ask for a route's Ledger key: its device confirms", async () => {
            await expect(
                walletValue().signAsLeaf(
                    route(mockLedgerWallet.id),
                    payloadOf(mockLedgerWallet.address, 1)
                )
            ).resolves.toBe('0xextrinsic');
            expect(mockRequireFreshAuthentication).not.toHaveBeenCalled();
            expect(mockLedgerAdapter.signTransaction).toHaveBeenCalledTimes(1);
        });

        it('asks once for all the signatures of an intent, and again once the lock has turned over', async () => {
            const intent = walletValue().createTransactionIntent({ deviceConfirmed: false });
            await intent.signTransaction(payloadOf(wallet.address));
            await intent.signTransactionAs(mockRelayWallet.id, payloadOf(mockRelayWallet.address));
            await intent.signAsLeaf(route(mockRelayWallet.id), payloadOf(mockRelayWallet.address));
            expect(mockRequireFreshAuthentication).toHaveBeenCalledTimes(1);
            expect(mockOrder.filter(step => step === 'sign')).toHaveLength(3);

            mockLockGeneration = 2;
            await intent.signTransaction(payloadOf(wallet.address));
            expect(mockRequireFreshAuthentication).toHaveBeenCalledTimes(2);
        });

        it('asks nothing for an intent its device confirms, and still takes a fresh lease to sign', async () => {
            const intent = walletValue().createTransactionIntent({ deviceConfirmed: true });
            await intent.signTransaction(payloadOf(wallet.address));
            expect(mockRequireFreshAuthentication).not.toHaveBeenCalled();
            expect(mockOrder).toEqual(['lease', 'lease', 'sign']);
        });
    });
});

describe('the provider’s hydration', () => {
    mockGroup = 'hydration';
    beforeAll(() => {
        mockGroup = 'hydration';
    });
    type Deferred<T> = {
        promise: Promise<T>;
        resolve: (value: T) => void;
        reject: (reason: Error) => void;
    };

    function deferred<T>(): Deferred<T> {
        let resolve!: (value: T) => void;
        let reject!: (reason: Error) => void;
        const promise = new Promise<T>((resolvePromise, rejectPromise) => {
            resolve = resolvePromise;
            reject = rejectPromise;
        });
        return { promise, resolve, reject };
    }

    const wallet: StoredWallet = {
        id: 'main-wallet',
        label: 'Main',
        source: 'created',
        address: '5MainAddress',
        createdAt: '2026-08-20T00:00:00.000Z',
    };

    let mockNetworkState = { generation: 1 };
    let mockGetAddress = jest.fn<Promise<string | null>, []>();

    mockRegister('hydration', '@/src/lib/ledger-auto-connect', () => ({
        useLedgerAutoConnectEnabled: () => true,
    }));
    mockRegister('hydration', '@/src/contexts/AppLockContext', () => ({
        useAppLock: () => ({ acquireOperationLease: jest.fn() }),
    }));
    mockRegister('hydration', '@/src/contexts/NetworkContext', () => ({
        useNetwork: () => mockNetworkState,
    }));
    mockRegister('hydration', '@/src/wallets', () => ({
        WalletRegistry: {
            getAdapter: jest.fn(() => ({
                getAddress: () => mockGetAddress(),
                connect: jest.fn(),
                disconnect: jest.fn(),
                checkSessionValid: jest.fn(),
            })),
            setActiveInAppWallet: jest.fn(),
        },
    }));
    mockRegister('hydration', '@/src/lib/wallet-store', () => ({
        getDurableWallets: jest.fn(async () => [wallet]),
        subscribeWallets: jest.fn(() => () => undefined),
        getWallets: jest.fn(async () => [wallet]),
        getActiveWalletId: jest.fn(async () => wallet.id),
        setActiveWalletId: jest.fn(async () => undefined),
        clearActiveWalletId: jest.fn(async () => undefined),
    }));
    mockRegister('hydration', '@/src/lib/auth-service', () => ({ logout: jest.fn() }));
    mockRegister('hydration', '@/src/lib/in-app-wallet', () => ({
        generateMnemonicPreview: jest.fn(),
        importWallet: jest.fn(),
        deleteWallet: jest.fn(),
        deriveAddressFromMnemonic: jest.fn(),
    }));
    mockRegister('hydration', '@/src/lib/subtensor-ws-client', () => ({
        isValidSubstrateAddress: jest.fn(),
    }));
    mockRegister('hydration', '@/src/lib/sentry-utils', () => ({
        syncWalletContext: jest.fn(),
        captureError: jest.fn(),
    }));
    mockRegister('hydration', '@/src/lib/app-lock', () => ({
        executeWithAppLockOperationLease: jest.fn((_lease: unknown, operation: () => unknown) =>
            operation()
        ),
    }));
    mockRegister('hydration', '@/src/lib/app-lock-onboarding', () => ({
        hasNoPersistedLocalWallet: jest.fn(() => false),
    }));
    mockRegister('hydration', '@/src/lib/wallet-reconnect', () => ({
        isReconnectValid: ({
            returnedAddress,
            expectedAddress,
        }: {
            returnedAddress: string | null;
            expectedAddress: string;
        }) => returnedAddress === expectedAddress,
    }));
    mockRegister('hydration', '@/src/lib/network-boundaries', () => ({
        assertActiveNetworkCapability: jest.fn(),
        getActiveNetworkScope: () => mockFinneyScope(mockNetworkState.generation),
    }));
    mockRegister('hydration', '@react-native-async-storage/async-storage', mockEmptyAsyncStorage);

    function walletValue(output: React.ReactElement): WalletContextValue {
        return (output.props as { value: WalletContextValue }).value;
    }

    /** A failed hydration is logged by the provider that asked for it, and only while it still owns the state. */
    it.each(['unmounted', 'replaced', 'current'])(
        'logs a hydration error only for its current mounted owner (%s)',
        async owner => {
            mockHarness = new ReactHookHarness();
            mockNetworkState = { generation: 1 };
            const held = deferred<StoredWallet[]>();
            const failure = new Error('Storage unavailable');
            require('@/src/lib/wallet-store').getWallets.mockImplementationOnce(() => held.promise);
            const log = jest.spyOn(console, 'error').mockImplementation(() => {});
            try {
                mockHarness.render(() => WalletProvider({ children: null }));
                if (owner === 'unmounted') mockHarness.unmount();
                if (owner === 'replaced') walletValue(mockHarness.output).beginLedgerOperation();
                held.reject(failure);
                if (owner === 'unmounted')
                    await new Promise<void>(resolve => setImmediate(resolve));
                else await mockHarness.flush();
                expect(log).toHaveBeenCalledTimes(owner === 'current' ? 1 : 0);
                if (owner === 'current')
                    expect(log).toHaveBeenCalledWith('[Wallet] Error syncing state:', failure);
            } finally {
                log.mockRestore();
            }
        }
    );
});

describe('a pure proxy, by the network in view', () => {
    /**
     * A pure proxy exists only on the chain it was created on: the list shows it only on the network
     * its creation point is kept for, as the extension does; the store keeps it, and names count it:
     * an account the user did not name is named after every account on the phone, any network's.
     */
    mockGroup = 'pure';
    beforeAll(() => {
        mockGroup = 'pure';
    });
    const account = (id: string): StoredWallet => ({
        id,
        label: id,
        source: 'created',
        address: `5${id}Address`,
        createdAt: '2026-08-20T00:00:00.000Z',
        cryptoType: 'sr25519',
    });
    const first = account('first');
    // A pure kept for network A only: it exists on A's chain alone.
    const PURE = encodeAddress(new Uint8Array(32).fill(7), 42);
    const pure: StoredWallet = {
        id: 'pure',
        label: 'PP check',
        source: 'viewonly',
        address: PURE,
        createdAt: '2026-10-28T00:00:00.000Z',
        signer: { v: 1, kind: 'pure_proxy' },
    };
    const GENESIS_A = `0x${'a1'.repeat(32)}`;
    const GENESIS_B = `0x${'b2'.repeat(32)}`;
    let mockGeneration = 1;
    let mockGenesis = GENESIS_A;
    let mockPackageRead: () => Promise<unknown> = async () => packageWithPureOn(GENESIS_A);
    // A node kept until you leave names its session; a durable network none.
    let mockSessionId: string | null = null;
    // Whom the app is signed in as.
    let mockSignedIn: string | null = null;

    function packageWithPureOn(genesis: string) {
        const { emptyRecoveryPackage } = jest.requireActual('@/src/lib/wallet-recovery');
        return {
            ...emptyRecoveryPackage(),
            networks: {
                [genesis]: {
                    pureMetas: { [PURE]: { address: PURE, status: 'verified' } },
                    multisigPreimages: {},
                    announcementPreimages: {},
                    blob: {},
                },
            },
        };
    }

    let mockStoredWallets: StoredWallet[] = [];
    let mockStoredActiveId: string | null = null;
    let mockInAppWalletId: string | null = null;
    const mockDisconnect = jest.fn(async () => undefined);
    let mockWalletsListener: (() => void) | null = null;
    let mockPackageListener: (() => void) | null = null;
    const mockSign = jest.fn(async (..._args: unknown[]) => '0xsigned');

    mockRegister('pure', '@react-native-async-storage/async-storage', mockEmptyAsyncStorage);
    mockRegister('pure', '@/src/lib/ledger-auto-connect', () => ({
        useLedgerAutoConnectEnabled: () => true,
    }));
    mockRegister('pure', '@/src/contexts/AppLockContext', () => ({
        useAppLock: () => ({
            acquireOperationLease: jest.fn(() => ({})),
            requireFreshAuthentication: jest.fn(async () => ({ ok: true })),
        }),
    }));
    mockRegister('pure', '@/src/contexts/NetworkContext', () => ({
        useNetwork: () => ({ generation: mockGeneration }),
    }));
    mockRegister('pure', '@/src/wallets', () => ({
        WalletRegistry: {
            getAdapter: jest.fn(() => ({
                getAddress: jest.fn(),
                connect: jest.fn(async () => account(mockInAppWalletId ?? 'first').address),
                disconnect: mockDisconnect,
                checkSessionValid: jest.fn(),
            })),
            setActiveInAppWallet: jest.fn((wallet: StoredWallet) => {
                mockInAppWalletId = wallet.id;
            }),
        },
    }));
    mockRegister('pure', '@/src/lib/wallet-store', () => ({
        getDurableWallets: jest.fn(async () =>
            mockStoredWallets.filter(wallet => !wallet.ephemeral)
        ),
        subscribeWallets: jest.fn((listener: () => void) => {
            mockWalletsListener = listener;
            return () => undefined;
        }),
        getWallets: jest.fn(async () => mockStoredWallets),
        getActiveWalletId: jest.fn(async () => mockStoredActiveId),
        setActiveWalletId: jest.fn(async (id: string) => {
            mockStoredActiveId = id;
        }),
        clearActiveWalletId: jest.fn(async () => undefined),
        addWallet: jest.fn(async (wallet: StoredWallet) => {
            mockStoredWallets = [...mockStoredWallets, wallet];
        }),
        removeWallet: jest.fn(async () => undefined),
        keepSessionRow: jest.fn(async (id: string, kept: Partial<StoredWallet>) => {
            const row = mockStoredWallets.find(wallet => wallet.id === id);
            if (!row) return null;
            const { ephemeral: _ephemeral, ...plain } = row;
            const next = { ...plain, ...kept } as StoredWallet;
            mockStoredWallets = mockStoredWallets.map(wallet => (wallet.id === id ? next : wallet));
            return next;
        }),
        isSessionRow: jest.fn(
            (id: string) => mockStoredWallets.find(wallet => wallet.id === id)?.ephemeral === true
        ),
    }));
    mockRegister('pure', '@/src/lib/wallet-recovery-store', () => ({
        ...jest.requireActual('@/src/lib/wallet-recovery-store'),
        forgetAccountRecords: jest.fn(async () => false),
        loadRecoveryPackage: jest.fn(() => mockPackageRead()),
        loadScopedRecoveryPackage: jest.fn(() => mockPackageRead()),
        subscribeRecoveryPackage: jest.fn((listener: () => void) => {
            mockPackageListener = listener;
            return () => undefined;
        }),
    }));
    mockRegister('pure', '@/src/lib/account-cache-clear', () => ({
        clearAccountCaches: jest.fn(async () => {}),
    }));
    mockRegister('pure', '@/src/lib/proxy-relationships-store', () => ({
        forgetRelationshipsNaming: jest.fn(async () => undefined),
    }));
    mockRegister('pure', '@/src/lib/auth-service', () => ({
        logout: jest.fn(),
        getAuthStatus: jest.fn(async () => ({
            authenticated: mockSignedIn !== null,
            address: mockSignedIn,
            expires_at: null,
        })),
    }));
    mockRegister('pure', '@/src/lib/in-app-wallet', () => ({
        generateMnemonicPreview: jest.fn(),
        importWallet: jest.fn(),
        deleteWallet: jest.fn(),
        deriveAddressFromMnemonic: jest.fn(),
        deriveAddressFromSecret: jest.fn(),
        signWrappedBytes: (...args: unknown[]) => mockSign(...args),
        signPayload: (...args: unknown[]) => mockSign(...args),
        signTransaction: (...args: unknown[]) => mockSign(...args),
    }));
    mockRegister('pure', '@/src/lib/subtensor-ws-client', () => ({
        isValidSubstrateAddress: jest.fn(() => true),
    }));
    mockRegister('pure', '@/src/lib/sentry-utils', () => ({
        syncWalletContext: jest.fn(),
        captureError: jest.fn(),
    }));
    mockRegister('pure', '@/src/lib/app-lock', () => ({
        executeWithAppLockOperationLease: jest.fn((_lease: unknown, operation: () => unknown) =>
            operation()
        ),
    }));
    mockRegister('pure', '@/src/lib/app-lock-onboarding', () => ({
        hasNoPersistedLocalWallet: jest.fn(() => false),
    }));
    mockRegister('pure', '@/src/lib/network-boundaries', () => ({
        assertActiveNetworkCapability: jest.fn(),
        getActiveNetworkScope: () => ({
            generation: mockGeneration,
            expectedGenesisHash: mockGenesis,
            verifiedGenesisHash: mockGenesis,
            apiBaseUrl: null,
            customSessionId: mockSessionId,
            persistence: mockSessionId ? 'memory-only' : 'persistent',
        }),
    }));

    const walletStore = require('@/src/lib/wallet-store');

    const value = (): WalletContextValue =>
        (mockHarness.output.props as { value: WalletContextValue }).value;

    const ids = () => value().wallets.map(wallet => wallet.id);

    async function hydrate(): Promise<void> {
        mockHarness.render(() => WalletProvider({ children: null }));
        await mockHarness.flush();
    }

    /** Moves to network B, as a switch does: a new session and its chain. */
    async function switchToB(): Promise<void> {
        mockGeneration += 1;
        mockGenesis = GENESIS_B;
        mockHarness.render(() => WalletProvider({ children: null }));
        await mockHarness.flush();
    }

    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockInAppWalletId = null;
        mockGeneration = 1;
        mockGenesis = GENESIS_A;
        mockPackageRead = async () => packageWithPureOn(GENESIS_A);
        mockStoredWallets = [first, pure];
        mockStoredActiveId = 'first';
        mockSessionId = null;
        mockSignedIn = null;
        walletStore.setActiveWalletId.mockClear();
        walletStore.removeWallet.mockClear();
        walletStore.addWallet.mockClear();
        jest.requireMock('@/src/lib/wallet-recovery-store').forgetAccountRecords.mockClear();
        jest.requireMock(
            '@/src/lib/proxy-relationships-store'
        ).forgetRelationshipsNaming.mockClear();
        jest.requireMock('@/src/lib/account-cache-clear').clearAccountCaches.mockClear();
        jest.requireMock('@/src/lib/auth-service').logout.mockClear();
    });

    afterEach(() => mockHarness.unmount());

    it('lists a pure on the network it is kept for, and not on another', async () => {
        await hydrate();
        expect(ids()).toEqual(['first', 'pure']);
        await switchToB();
        expect(ids()).toEqual(['first']);
        // Not gone: stored, and its name still counts.
        expect(mockStoredWallets.map(wallet => wallet.id)).toEqual(['first', 'pure']);
        expect(value().labelsOnDevice).toEqual(['first', 'PP check']);
    });

    it('leaves a pure in view for the first account the new network shows', async () => {
        mockStoredActiveId = 'pure';
        await hydrate();
        expect(value().activeWallet?.id).toBe('pure');
        walletStore.setActiveWalletId.mockClear();
        await switchToB();
        expect(value().activeWallet?.id).toBe('first');
        // Moved by the app, not by the person: a launch on the pure's network opens on it again.
        expect(walletStore.setActiveWalletId).not.toHaveBeenCalled();
        expect(mockStoredActiveId).toBe('pure');
    });

    it('is left with no account when that pure was the only one', async () => {
        mockStoredWallets = [pure];
        mockStoredActiveId = 'pure';
        await hydrate();
        await switchToB();
        expect(value().activeWallet).toBeNull();
        expect(mockStoredWallets).toEqual([pure]);
    });

    describe('a leave that fails', () => {
        // The pure is the only account: leaving it lets its adapter go, and that can fail.
        let log: jest.SpyInstance;

        beforeEach(async () => {
            jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
            mockStoredWallets = [pure];
            mockStoredActiveId = 'pure';
            await hydrate();
            expect(value().activeWallet?.id).toBe('pure');
            mockDisconnect.mockClear();
            log = jest.spyOn(console, 'error').mockImplementation(() => {});
        });

        afterEach(() => {
            log.mockRestore();
            jest.useRealTimers();
            // A failing implementation must not leak into the next test.
            mockDisconnect.mockReset();
            mockDisconnect.mockImplementation(async () => undefined);
        });

        it('re-arms itself: the retry needs no unrelated change, and the pure is left', async () => {
            mockDisconnect.mockRejectedValueOnce(new Error('disconnect failed'));

            await switchToB();
            // The first attempt failed: still on the pure, and nothing else will re-run the
            // effect — only the re-arm can.
            expect(value().activeWallet?.id).toBe('pure');
            expect(mockDisconnect).toHaveBeenCalledTimes(1);
            await mockHarness.flush();
            expect(mockDisconnect).toHaveBeenCalledTimes(1);

            jest.advanceTimersByTime(3_000);
            await mockHarness.flush();
            expect(value().activeWallet).toBeNull();
        });

        it('retries one paced attempt per pause while the leave keeps failing, never a storm', async () => {
            mockDisconnect.mockImplementation(async () => {
                throw new Error('adapter stuck');
            });

            await switchToB();
            expect(mockDisconnect).toHaveBeenCalledTimes(1);
            // Nothing between the pauses: no synchronous loop, no second timer.
            await mockHarness.flush();
            expect(mockDisconnect).toHaveBeenCalledTimes(1);
            for (let pause = 2; pause <= 4; pause += 1) {
                jest.advanceTimersByTime(3_000);
                await mockHarness.flush();
                expect(mockDisconnect).toHaveBeenCalledTimes(pause);
            }
            expect(value().activeWallet?.id).toBe('pure');

            // The adapter lets go again: the next paced attempt leaves the pure.
            mockDisconnect.mockImplementation(async () => undefined);
            jest.advanceTimersByTime(3_000);
            await mockHarness.flush();
            expect(value().activeWallet).toBeNull();
            // Never written: the launch on the pure's network opens on it again.
            expect(mockStoredActiveId).toBe('pure');
        });
    });

    it('shows no pure and leaves none while the network’s pures are not read yet', async () => {
        mockStoredActiveId = 'pure';
        let read: (pkg: unknown) => void = () => undefined;
        mockPackageRead = () => new Promise(resolve => (read = resolve));
        await hydrate();
        expect(ids()).toEqual(['first']);
        expect(value().activeWallet?.id).toBe('pure');
        read(packageWithPureOn(GENESIS_A));
        await mockHarness.flush();
        expect(ids()).toEqual(['first', 'pure']);
        expect(value().activeWallet?.id).toBe('pure');
    });

    describe('rows a node kept until you leave adds, and a package that does not read', () => {
        const session: StoredWallet = {
            id: 'session',
            label: 'Session',
            source: 'viewonly',
            address: encodeAddress(new Uint8Array(32).fill(9), 42),
            createdAt: '2026-10-29T00:00:00.000Z',
            signer: { v: 1, kind: 'delegated' },
            ephemeral: true,
        };

        it('takes a session’s row over for good when its address is restored or watched', async () => {
            mockStoredWallets = [first, session];
            await hydrate();
            await value().switchWallet('session');
            await mockHarness.flush();
            walletStore.setActiveWalletId.mockClear();
            const kept = { id: 'from-file', createdAt: '2026-01-01T00:00:00.000Z' };
            await value().addViewOnlyWallet(session.address, 'Restored', {
                activate: 'if-none',
                kept,
            });
            await mockHarness.flush();
            expect(walletStore.keepSessionRow).toHaveBeenCalledWith('session', {
                ...kept,
                label: 'Restored',
            });
            expect(ids()).toEqual(['first', 'from-file']);
            // It was in view: the kept row is, and its id is the one a launch opens on.
            expect(value().activeWallet?.id).toBe('from-file');
            expect(walletStore.setActiveWalletId).toHaveBeenCalledWith('from-file');
        });

        it('takes over a pure a session proved by a restore alone, and adds nothing into a session', async () => {
            walletStore.keepSessionRow.mockClear();
            const pure = { ...session, signer: { v: 1, kind: 'pure_proxy' } } as StoredWallet;
            mockStoredWallets = [first, pure];
            await hydrate();
            await expect(value().addViewOnlyWallet(session.address)).rejects.toThrow(
                'already in your wallet list'
            );
            // A restore's row of its address takes it over: the session keeps what it proved.
            await value().addViewOnlyWallet(session.address, 'Restored', {
                activate: 'if-none',
                kept: { id: 'from-file', createdAt: '2026-01-01T00:00:00.000Z' },
            });
            expect(walletStore.keepSessionRow).toHaveBeenCalledWith('session', expect.anything());
            walletStore.keepSessionRow.mockClear();
            mockStoredWallets = [first, session];
            await hydrate();
            await expect(
                value().addViewOnlyWallet(session.address, undefined, {
                    scope: { persistence: 'memory-only' } as never,
                })
            ).rejects.toThrow('already in your wallet list');
            expect(walletStore.keepSessionRow).not.toHaveBeenCalled();
        });

        it('says a switch another one took over as superseded, not as a failure', async () => {
            const watched = { ...pure, id: 'watched', signer: undefined } as StoredWallet;
            mockStoredWallets = [first, watched, pure];
            await hydrate();
            let release: () => void = () => undefined;
            walletStore.setActiveWalletId.mockImplementationOnce(
                () => new Promise<void>(resolve => (release = resolve))
            );
            const superseded = value().switchWallet('watched');
            await mockHarness.flush();
            const next = value().switchWallet('pure');
            release();
            await expect(superseded).rejects.toBeInstanceOf(
                require('@/src/lib/account-switch').SwitchSupersededError
            );
            await next;
        });

        it('never makes a session’s row the account a launch opens on', async () => {
            mockStoredWallets = [first, session];
            await hydrate();
            walletStore.setActiveWalletId.mockClear();
            await value().switchWallet('session');
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe('session');
            expect(walletStore.setActiveWalletId).not.toHaveBeenCalled();
        });

        it('lets a session’s row go with the session, the stored active id kept', async () => {
            mockStoredWallets = [first, session];
            await hydrate();
            await value().switchWallet('session');
            await mockHarness.flush();
            walletStore.setActiveWalletId.mockClear();
            mockStoredWallets = [first];
            mockWalletsListener?.();
            await mockHarness.flush();
            expect(ids()).toEqual(['first']);
            expect(value().activeWallet?.id).toBe('first');
            expect(walletStore.setActiveWalletId).not.toHaveBeenCalled();
        });

        it('removes a session’s row without touching what is stored about its address', async () => {
            const recovery = require('@/src/lib/wallet-recovery-store');
            const caches = require('@/src/lib/account-cache-clear');
            const relations = require('@/src/lib/proxy-relationships-store');
            const auth = require('@/src/lib/auth-service');
            mockStoredWallets = [first, session];
            // Signed in as it: still no sign-out, the row was never the account's stored one.
            mockSignedIn = session.address;
            await hydrate();
            recovery.forgetAccountRecords.mockClear();
            await value().removeWallet('session');
            await mockHarness.flush();
            // The network in view keeps its data for good: the session that held the row is gone.
            expect(recovery.forgetAccountRecords).not.toHaveBeenCalled();
            expect(relations.forgetRelationshipsNaming).not.toHaveBeenCalled();
            expect(caches.clearAccountCaches).not.toHaveBeenCalled();
            expect(auth.logout).not.toHaveBeenCalled();
            expect(walletStore.removeWallet).toHaveBeenCalledWith('session');
        });

        it('moves on from a session’s row in view once, by its removal alone', async () => {
            mockStoredWallets = [first, session];
            await hydrate();
            await value().switchWallet('session');
            await mockHarness.flush();
            // The move to the next account waits: the list already shows the row gone meanwhile.
            let release: () => void = () => undefined;
            walletStore.setActiveWalletId.mockImplementationOnce(
                (id: string) =>
                    new Promise<void>(resolve => {
                        release = () => {
                            mockStoredActiveId = id;
                            resolve();
                        };
                    })
            );
            const removal = value().removeWallet('session');
            await mockHarness.flush();
            release();
            await expect(removal).resolves.toBeUndefined();
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe('first');
        });

        it('leaves a removed session’s row in view even when its removal could not move on', async () => {
            mockStoredWallets = [first, session];
            await hydrate();
            await value().switchWallet('session');
            await mockHarness.flush();
            const error = jest.spyOn(console, 'error').mockImplementation(() => {});
            // The move to the next account fails once the list has shown the row gone.
            let fail: () => void = () => undefined;
            walletStore.setActiveWalletId.mockImplementationOnce(
                () =>
                    new Promise<void>(
                        (_resolve, reject) => (fail = () => reject(new Error('storage full')))
                    )
            );
            const removal = value().removeWallet('session');
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe('session');
            fail();
            await expect(removal).rejects.toThrow('storage full');
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe('first');
        });

        it('keeps the lists it had when a read brings nothing new', async () => {
            await hydrate();
            const durable = value().walletsDurable;
            const keptOn = value().pureKeptOn;
            mockWalletsListener?.();
            mockPackageListener?.();
            await mockHarness.flush();
            expect(value().walletsDurable).toBe(durable);
            expect(value().pureKeptOn).toBe(keptOn);
        });

        it('leaves the session’s records of an address a stored row still holds', async () => {
            const recovery = require('@/src/lib/wallet-recovery-store');
            const caches = require('@/src/lib/account-cache-clear');
            const relations = require('@/src/lib/proxy-relationships-store');
            const auth = require('@/src/lib/auth-service');
            // A delegate the session read in, at the address of an account stored for good.
            const stored: StoredWallet = { ...session, id: 'stored', ephemeral: undefined };
            delete (stored as { ephemeral?: true }).ephemeral;
            mockSessionId = 'custom-s';
            mockSignedIn = session.address;
            mockStoredWallets = [first, stored, session];
            await hydrate();
            await value().removeWallet('session');
            await mockHarness.flush();
            const sessionScope = expect.objectContaining({
                customSessionId: 'custom-s',
                persistence: 'memory-only',
            });
            // The stored row is in view in the session too: what the session keeps of its address
            // stays with it.
            expect(recovery.forgetAccountRecords).not.toHaveBeenCalledWith(
                session.address,
                sessionScope
            );
            expect(relations.forgetRelationshipsNaming).not.toHaveBeenCalledWith(
                session.address,
                sessionScope
            );
            // Nothing durable: neither the file's records nor the account's caches and sign-in.
            expect(recovery.forgetAccountRecords).not.toHaveBeenCalledWith(
                session.address,
                'durable'
            );
            expect(relations.forgetRelationshipsNaming).not.toHaveBeenCalledWith(
                session.address,
                'durable'
            );
            expect(caches.clearAccountCaches).not.toHaveBeenCalled();
            expect(auth.logout).not.toHaveBeenCalled();
            expect(walletStore.removeWallet).toHaveBeenCalledWith('session');
            expect(walletStore.removeWallet).not.toHaveBeenCalledWith('stored');
        });

        it('removes a session’s row whose session ended meanwhile, its definition gone with it', async () => {
            const recovery = require('@/src/lib/wallet-recovery-store');
            const { NotKeptError } = jest.requireActual('@/src/lib/wallet-recovery-store');
            mockSessionId = 'custom-s';
            mockStoredWallets = [first, session];
            await hydrate();
            recovery.forgetAccountRecords.mockRejectedValueOnce(
                new NotKeptError('this', 'network-changed')
            );
            await expect(value().removeWallet('session')).resolves.toBeUndefined();
            expect(walletStore.removeWallet).toHaveBeenCalledWith('session');
        });

        it('cleans up an address once, after the last of its stored rows a batch removes', async () => {
            const recovery = require('@/src/lib/wallet-recovery-store');
            const caches = require('@/src/lib/account-cache-clear');
            const auth = require('@/src/lib/auth-service');
            // Two stored rows of one account: each would see the other left, were they read one by one.
            const ADDRESS = encodeAddress(new Uint8Array(32).fill(5), 42);
            const one: StoredWallet = { ...first, id: 'one', address: ADDRESS };
            const twin: StoredWallet = { ...one, id: 'twin' };
            mockSignedIn = ADDRESS;
            mockStoredWallets = [first, one, twin];
            await hydrate();
            await value().removeWallets(['one', 'twin']);
            await mockHarness.flush();
            expect(recovery.forgetAccountRecords.mock.calls).toEqual([[ADDRESS, 'durable']]);
            expect(auth.logout).toHaveBeenCalledTimes(1);
            expect(caches.clearAccountCaches.mock.calls).toEqual([[ADDRESS]]);
        });

        it('removes a pure kept for another network, out of view here, by its id', async () => {
            const recovery = require('@/src/lib/wallet-recovery-store');
            mockPackageRead = async () => packageWithPureOn(GENESIS_B);
            mockStoredWallets = [first, pure];
            await hydrate();
            expect(ids()).toEqual(['first']);
            await value().removeWallets(['first', 'pure']);
            expect(walletStore.removeWallet).toHaveBeenCalledWith('pure');
            expect(recovery.forgetAccountRecords).toHaveBeenCalledWith(PURE, 'durable');
        });

        it('removes a stored row with its definition, then its proxy records', async () => {
            const recovery = require('@/src/lib/wallet-recovery-store');
            const relations = require('@/src/lib/proxy-relationships-store');
            mockStoredWallets = [first, pure];
            await hydrate();
            await value().removeWallet('pure');
            expect(recovery.forgetAccountRecords).toHaveBeenCalledWith(PURE, 'durable');
            expect(relations.forgetRelationshipsNaming).toHaveBeenCalledWith(PURE, 'durable');
        });

        it('lists every stored pure while the package does not read, each to be removed', async () => {
            mockPackageRead = async () => {
                throw new Error('Unknown recovery package schema');
            };
            const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
            await hydrate();
            expect(ids()).toEqual(['first', 'pure']);
            // Known, so sites and leaves go on: a failed read is not a read still due.
            expect(value().puresKnown).toBe(true);
            // Where it is kept is not known: unknown, never "not kept".
            expect(value().pureKeptOn(PURE, GENESIS_A)).toBeNull();
            await switchToB();
            expect(ids()).toEqual(['first', 'pure']);
            await value().removeWallet('pure');
            expect(walletStore.removeWallet).toHaveBeenCalledWith('pure');
        });

        it('says the list unread until a read succeeds, and reads it again as a launch does', async () => {
            const error = jest.spyOn(console, 'error').mockImplementation(() => {});
            const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
            mockStoredWallets = [first, pure];
            mockStoredActiveId = 'first';
            walletStore.getWallets.mockRejectedValueOnce(new Error('disk'));
            await hydrate();
            expect(value().walletsRead).toBe(false);
            expect(value().activeWallet).toBeNull();
            await value().readWalletsAgain();
            await mockHarness.flush();
            expect(value().walletsRead).toBe(true);
            expect(value().activeWallet?.id).toBe('first');
        });

        it('shows a pure once its creation point is kept for a row already here', async () => {
            mockPackageRead = async () => packageWithPureOn(GENESIS_B);
            await hydrate();
            expect(ids()).toEqual(['first']);
            mockPackageRead = async () => packageWithPureOn(GENESIS_A);
            mockPackageListener?.();
            await mockHarness.flush();
            expect(ids()).toEqual(['first', 'pure']);
            expect(value().pureKeptOn(PURE, GENESIS_A)).toBe(true);
            expect(value().pureKeptOn(PURE, GENESIS_B)).toBe(false);
        });

        it('goes on with a removal whose proxy records cannot be forgotten', async () => {
            const relations = require('@/src/lib/proxy-relationships-store');
            relations.forgetRelationshipsNaming.mockRejectedValueOnce(new Error('unreadable'));
            const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
            mockStoredWallets = [first, pure];
            await hydrate();
            await expect(value().removeWallets(['pure', 'first'])).resolves.toBeUndefined();
            expect(walletStore.removeWallet).toHaveBeenCalledWith('pure');
            expect(walletStore.removeWallet).toHaveBeenCalledWith('first');
        });

        it('refuses to watch a pure this network does not show: it is on this phone', async () => {
            await hydrate();
            await switchToB();
            expect(ids()).toEqual(['first']);
            await expect(value().addViewOnlyWallet(PURE)).rejects.toThrow(
                'This wallet is already in your wallet list.'
            );
            expect(walletStore.addWallet).not.toHaveBeenCalled();
        });

        it('keeps the stored rows for a backup whatever network is in view', async () => {
            mockStoredWallets = [first, pure, session];
            await hydrate();
            await switchToB();
            expect(value().walletsDurable.map(wallet => wallet.id)).toEqual(['first', 'pure']);
        });
    });

    describe('an account the user did not name', () => {
        const inAppWallet = jest.requireMock('@/src/lib/in-app-wallet');
        const WATCHED = encodeAddress(new Uint8Array(32).fill(3), 42);
        const KEY = encodeAddress(new Uint8Array(32).fill(4), 42);
        const storedLabel = (id: string) =>
            mockStoredWallets.find(wallet => wallet.id === id)?.label;

        // On network B the pure is out of the list, still on the phone: one account shown, two held.
        beforeEach(async () => {
            inAppWallet.importWallet.mockResolvedValue({ address: KEY });
            inAppWallet.deriveAddressFromSecret.mockResolvedValue({ address: KEY });
            await hydrate();
            await switchToB();
            expect(ids()).toEqual(['first']);
        });

        afterEach(() => {
            inAppWallet.importWallet.mockReset();
            inAppWallet.deriveAddressFromSecret.mockReset();
        });

        it('names a watched address after every account on the phone', async () => {
            await value().addViewOnlyWallet(WATCHED);
            expect(storedLabel('wallet-id')).toBe('Account 3');
        });

        it('names a created account the same way', async () => {
            await value().finalizeWalletCreation('created-id', '   ', 'words', 'sr25519');
            expect(storedLabel('created-id')).toBe('Account 3');
        });

        it('names an imported account the same way', async () => {
            await value().importInAppWallet('words', '', 'sr25519');
            expect(storedLabel('wallet-id')).toBe('Account 3');
        });

        it('keeps a name the user gave, trimmed', async () => {
            await value().addViewOnlyWallet(WATCHED, '  Savings  ');
            expect(storedLabel('wallet-id')).toBe('Savings');
        });
    });
});

describe('a Ledger’s connection', () => {
    mockGroup = 'ledger';
    beforeAll(() => {
        mockGroup = 'ledger';
    });
    const key = new Uint8Array(32).fill(1);
    const address = encodeAddress(key, 42);
    const finneyCapabilities = {};
    const mockWallet: StoredWallet = {
        id: 'a',
        label: 'Ledger 1',
        source: 'ledger',
        address,
        createdAt: '2026-10-06',
        ledger: {
            version: 1,
            protocol: 'generic',
            app: 'Polkadot',
            cryptoType: 'ed25519',
            ss58Prefix: 42,
            publicKey: u8aToHex(key),
            derivationPath: "m/44'/354'/0'/0'/0'",
            accountIndex: 0,
            addressOffset: 0,
            deviceId: 'device-1',
        },
    };
    const mockSecond: StoredWallet = { ...mockWallet, id: 'b', label: 'Ledger 2' };
    /** A Ledger account with its own key at its own path, on the same device: a route's leaf. */
    const leafKey = new Uint8Array(32).fill(3);
    const leafAddress = encodeAddress(leafKey, 42);
    const mockLeaf: StoredWallet = {
        ...mockWallet,
        id: 'c',
        label: 'Ledger leaf',
        address: leafAddress,
        ledger: {
            ...mockWallet.ledger!,
            publicKey: u8aToHex(leafKey),
            derivationPath: "m/44'/354'/3'/0'/0'",
            accountIndex: 3,
        },
    };
    const mockPhone: StoredWallet = {
        id: 'phone',
        label: 'Phone key',
        source: 'created',
        address: encodeAddress(new Uint8Array(32).fill(4), 42),
        createdAt: '2026-10-15',
    };
    let mockAdapter: LedgerWalletAdapter;
    let mockSdk: any;
    let mockConnected = false;
    let mockAvailable: any[] = [];
    const mockDiscovery = new Set<(devices: any[]) => void>();
    const savedDevice = { id: 'device-1', name: 'TEST', model: 'nanoX' };
    function advertise(devices: any[]) {
        mockAvailable = devices;
        for (const next of [...mockDiscovery]) next(devices);
    }

    let mockStatus = 'ready';
    const mockObservers = new Set<(status: string) => void>();
    let mockAppState: ((value: string) => void) | undefined;
    let mockLocked = false;
    let mockLease = { policy: 'disabled', generation: 0 };
    let mockNetworkState = { capabilities: finneyCapabilities, generation: 1 };
    const mockFreshAuthentication = jest.fn(async (_prompt: string) => ({ ok: true }));

    let mockAutoConnect: boolean | null = true;
    mockRegister('ledger', '@/src/lib/ledger-auto-connect', () => ({
        useLedgerAutoConnectEnabled: () =>
            mockAutoConnect ??
            jest.requireActual('@/src/lib/ledger-auto-connect').useLedgerAutoConnectEnabled(),
    }));
    const mockPreferenceRead = jest.fn();
    mockRegister('ledger', '@/src/lib/storage', () => ({
        getData: () => mockPreferenceRead(),
        storeData: jest.fn(async () => {}),
    }));
    mockRegister('ledger', 'react-native-url-polyfill', () => ({ URL: global.URL }));
    mockRegister('ledger', '@/src/contexts/AppLockContext', () => ({
        useAppLock: () => ({
            state: { status: 'disabled' },
            acquireOperationLease: () => {
                if (mockLocked) throw new Error('Locked');
                return mockLease;
            },
            requireFreshAuthentication: (prompt: string) => mockFreshAuthentication(prompt),
        }),
    }));
    const mockRevalidate = jest.fn(async () => {});
    const mockClient = {
        getConnectionGeneration: () => 1,
        prepareLedgerTransaction: async (payload: unknown) => ({ payload }),
    };
    mockRegister('ledger', '@/src/lib/ledger-transaction', () => ({
        assertLedgerPreparedTransaction: jest.fn(),
        revalidateLedgerPreparedTransaction: () => mockRevalidate(),
        verifyAndAssembleLedgerTransaction: () => '0xsigned',
    }));
    mockRegister('ledger', '@/src/lib/subtensor-client-owner', () => ({
        getActiveSubtensorClient: () => mockClient,
    }));
    mockRegister('ledger', '@/src/contexts/NetworkContext', () => ({
        useNetwork: () => mockNetworkState,
    }));
    mockRegister('ledger', 'react-native', () => ({
        AppState: {
            currentState: 'active',
            addEventListener: (_event: string, callback: any) => {
                mockAppState = callback;
                return { remove: jest.fn() };
            },
        },
        Platform: { OS: 'ios' },
    }));
    mockRegister('ledger', '@/src/wallets', () => ({
        WalletRegistry: {
            getAdapter: () => mockAdapter,
            getLedgerAdapter: () => mockAdapter,
            setActiveLedgerWallet: (w: StoredWallet) => mockAdapter.setActiveWallet(w),
            setActiveInAppWallet: jest.fn(),
        },
    }));
    mockRegister('ledger', '@/src/lib/wallet-store', () => ({
        getDurableWallets: jest.fn(async () => [
            mockWallet,
            mockSecond,
            { ...mockWallet, id: 'watch', source: 'viewonly' },
        ]),
        subscribeWallets: jest.fn(() => () => undefined),
        getWallets: jest.fn(async () => [
            mockWallet,
            mockSecond,
            { ...mockWallet, id: 'watch', source: 'viewonly' },
        ]),
        getActiveWalletId: jest.fn(async () => mockWallet.id),
        setActiveWalletId: jest.fn(async () => undefined),
        clearActiveWalletId: jest.fn(async () => undefined),
        removeWallet: jest.fn(async () => undefined),
        isSessionRow: jest.fn(() => false),
        renameWallet: jest.fn(async () => undefined),
        updateLedgerDevice: jest.fn(async () => null),
        addWallet: jest.fn(async () => undefined),
        upgradeWatchedToLedger: jest.fn(
            async (id: string, address: string, ledger: unknown, label: string) => ({
                id,
                address,
                label,
                ledger,
                source: 'ledger',
                createdAt: '',
            })
        ),
    }));
    mockRegister('ledger', '@/src/lib/wallet-recovery-store', () => ({
        NotKeptError: jest.requireActual('@/src/lib/wallet-recovery-store').NotKeptError,
        forgetAccountRecords: jest.fn(async () => false),
        renameDefinition: jest.fn(async () => false),
        loadRecoveryPackage: jest.fn(async () => ({ networks: {} })),
        loadScopedRecoveryPackage: jest.fn(async () => ({ networks: {} })),
        subscribeRecoveryPackage: jest.fn(() => () => undefined),
    }));
    mockRegister('ledger', '@/src/lib/auth-service', () => ({
        logout: jest.fn(),
        getAuthStatus: jest.fn(async () => ({
            authenticated: false,
            address: null,
            expires_at: null,
        })),
    }));
    mockRegister('ledger', '@/src/lib/account-cache-clear', () => ({
        clearAccountCaches: jest.fn(async () => {}),
    }));
    mockRegister('ledger', '@/src/lib/in-app-wallet', () => ({
        signTransaction: jest.fn(async () => '0xsigned-in-app'),
        generateMnemonicPreview: jest.fn(),
        importWallet: jest.fn(),
        deleteWallet: jest.fn(),
        deriveAddressFromMnemonic: jest.fn(),
    }));
    mockRegister('ledger', '@/src/lib/subtensor-ws-client', () => ({
        isValidSubstrateAddress: jest.fn(),
    }));
    mockRegister('ledger', '@/src/lib/sentry-utils', () => ({
        syncWalletContext: jest.fn(),
        captureError: jest.fn(),
    }));
    mockRegister('ledger', '@/src/lib/app-lock', () => ({
        executeWithAppLockOperationLease: jest.fn((_lease: unknown, operation: () => unknown) =>
            operation()
        ),
    }));
    mockRegister('ledger', '@/src/lib/app-lock-onboarding', () => ({
        hasNoPersistedLocalWallet: jest.fn(() => false),
    }));
    mockRegister('ledger', '@/src/lib/network-boundaries', () => ({
        assertActiveNetworkCapability: jest.fn(),
        getActiveNetworkScope: () => mockFinneyScope(mockNetworkState.generation),
    }));
    mockRegister('ledger', '@react-native-async-storage/async-storage', mockEmptyAsyncStorage);

    const { LedgerWalletAdapter } =
        require('@/src/wallets/LedgerWalletAdapter') as typeof import('@/src/wallets/LedgerWalletAdapter');
    type LedgerWalletAdapter = import('@/src/wallets/LedgerWalletAdapter').LedgerWalletAdapter;
    const { confirmTransactionsStore } =
        require('@/src/lib/app-lock-preference') as typeof import('@/src/lib/app-lock-preference');

    function walletValue(output: React.ReactElement): WalletContextValue {
        return (output.props as { value: WalletContextValue }).value;
    }

    async function boot() {
        mockHarness.render(() => WalletProvider({ children: null }));
        await mockHarness.flush();
        await mockHarness.flush();
    }
    const value = () => walletValue(mockHarness.output);
    beforeEach(() => {
        mockAutoConnect = true;
        mockHarness = new ReactHookHarness();
        mockObservers.clear();
        mockDiscovery.clear();
        mockAvailable = [savedDevice];
        mockRevalidate.mockReset().mockResolvedValue(undefined);
        mockLocked = false;
        mockConnected = false;
        mockStatus = 'ready';
        mockLease = { policy: 'disabled', generation: 0 };
        mockNetworkState = { capabilities: finneyCapabilities, generation: 1 };
        mockSdk = {
            listenToAvailableDevices: jest.fn((next: any) => {
                mockDiscovery.add(next);
                next(mockAvailable);
                return () => mockDiscovery.delete(next);
            }),
            stopDiscovering: jest.fn(async () => {}),
            connect: jest.fn(async () => {
                mockConnected = true;
                return 'session-1';
            }),
            disconnect: jest.fn(async () => {
                mockConnected = false;
            }),
            isConnected: () => mockConnected,
            observeDeviceStatus: (_id: string, next: any) => {
                mockObservers.add(next);
                next(mockStatus);
                return () => {
                    mockObservers.delete(next);
                };
            },
            // The device answers with the key at the path asked for.
            getAddress: (_session: string, path: string) => ({
                cancel: () => {},
                subscribe: (next: any) => {
                    next({
                        output:
                            path === mockLeaf.ledger!.derivationPath
                                ? { address: leafAddress, publicKey: leafKey }
                                : { address, publicKey: key },
                    });
                    return () => {};
                },
            }),
            signTransaction: jest.fn(),
        };
        mockAdapter = new LedgerWalletAdapter(async () => mockSdk, true);
    });
    afterEach(async () => {
        mockHarness.unmount();
        await mockAdapter.disconnect();
        jest.useRealTimers();
    });
    it('connects the saved account and shares its idle session across accounts', async () => {
        await boot();
        expect(value().isConnected).toBe(true);
        expect(mockSdk.connect).toHaveBeenCalledTimes(1);
        await value().switchWallet('b');
        await mockHarness.flush();
        expect(value().activeWallet?.id).toBe('b');
        expect(value().isConnected).toBe(true);
        expect(mockSdk.connect).toHaveBeenCalledTimes(1);
        expect(mockSdk.disconnect).not.toHaveBeenCalled();
    });
    it('records the device an account connected through, on that account', async () => {
        const store = require('@/src/lib/wallet-store');
        store.updateLedgerDevice.mockImplementationOnce(async () => ({
            ...mockWallet,
            ledger: { ...mockWallet.ledger, deviceModel: 'nanoX', deviceName: 'TEST' },
        }));
        await boot();
        expect(value().isConnected).toBe(true);
        expect(store.updateLedgerDevice).toHaveBeenCalledWith('a', {
            deviceId: 'device-1',
            deviceModel: 'nanoX',
            deviceName: 'TEST',
        });
        await mockHarness.flush();
        // Mirrored on screen without a reload, and still connected.
        expect(value().activeWallet?.ledger?.deviceName).toBe('TEST');
        expect(value().wallets.find(w => w.id === 'a')?.ledger?.deviceModel).toBe('nanoX');
        expect(value().isConnected).toBe(true);
    });
    it('starts no automatic Bluetooth work while the real preference is loading or undecided', async () => {
        mockAutoConnect = null;
        const reading = Promise.withResolvers<boolean | null>();
        mockPreferenceRead.mockReturnValue(reading.promise);
        await boot();
        expect(mockSdk.listenToAvailableDevices).not.toHaveBeenCalled();
        expect(mockSdk.connect).not.toHaveBeenCalled();
        reading.resolve(null);
        await jest.requireActual('@/src/lib/ledger-auto-connect').ledgerAutoConnectStore.load();
        mockHarness.render();
        mockAppState?.('background');
        mockAppState?.('active');
        await mockHarness.flush();
        expect(mockSdk.listenToAvailableDevices).not.toHaveBeenCalled();
        expect(mockSdk.connect).not.toHaveBeenCalled();
        expect(mockDiscovery.size).toBe(0);
    });

    it.each(['saved', 'failed', 'missing'])(
        'waits for a restored account device record before manual completion: %s',
        async outcome => {
            mockAutoConnect = false;
            const store = require('@/src/lib/wallet-store');
            store.getWallets.mockResolvedValueOnce([
                { ...mockWallet, ledger: { ...mockWallet.ledger, deviceId: undefined } },
            ]);
            await boot();
            const recording = Promise.withResolvers<any>();
            store.updateLedgerDevice.mockReturnValueOnce(recording.promise);
            const operation = value().beginLedgerOperation();
            const reconnecting = value().reconnect({ deviceId: savedDevice.id, operation });
            let settled = false;
            const result = reconnecting.then(
                () => {
                    settled = true;
                    return 'saved';
                },
                () => {
                    settled = true;
                    return 'failed';
                }
            );
            await mockHarness.flush();
            expect(settled).toBe(false);
            if (outcome === 'failed') recording.reject(new Error('disk unavailable'));
            else recording.resolve(outcome === 'saved' ? mockWallet : null);
            expect(await result).toBe(outcome === 'saved' ? 'saved' : 'failed');
        }
    );
    it('reads rows another store wrote back, the account in view with its new fields', async () => {
        await boot();
        const store = require('@/src/lib/wallet-store');
        const kept = {
            id: 'kept-multisig',
            label: 'Treasury',
            source: 'viewonly',
            address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            createdAt: '2026-10-15T00:00:00.000Z',
        };
        store.getWallets.mockResolvedValueOnce([
            { ...mockWallet, label: 'Renamed elsewhere' },
            kept,
        ]);
        await value().reloadWallets();
        await mockHarness.flush();
        expect(value().wallets.map(wallet => wallet.id)).toEqual([mockWallet.id, 'kept-multisig']);
        expect(value().activeWallet).toMatchObject({
            id: mockWallet.id,
            label: 'Renamed elsewhere',
        });
    });
    it('never records a device for a connection the account has since moved on from', async () => {
        const store = require('@/src/lib/wallet-store');
        const records = () => store.updateLedgerDevice.mock.calls.length;
        const before = records();
        let release!: () => void;
        store.updateLedgerDevice.mockImplementationOnce(
            () => new Promise(resolve => (release = () => resolve(null)))
        );
        // The first connection's record holds the account list's queue.
        await boot();
        expect(records() - before).toBe(1);
        // A second connection queues its record behind it; then the account moves on.
        await value().reconnect();
        const moving = value().switchWallet('watch');
        release();
        await moving;
        await mockHarness.flush();
        expect(records() - before).toBe(1);
    });
    it('removes a device\u2019s accounts at once and moves on to an account that is left', async () => {
        const store = require('@/src/lib/wallet-store');
        await boot();
        expect(value().activeWallet?.id).toBe('a');
        await value().removeWallets(['a', 'b']);
        await mockHarness.flush();
        expect(store.removeWallet).toHaveBeenCalledWith('a');
        expect(store.removeWallet).toHaveBeenCalledWith('b');
        // One at a time, the first removal would have moved on to 'b', removed right after.
        expect(value().activeWallet?.id).toBe('watch');
        expect(value().wallets.map(w => w.id)).toEqual(['watch']);
    });
    it('forgets a removed account\u2019s definition before its row, so nothing lists it again', async () => {
        const store = require('@/src/lib/wallet-store');
        const recovery = require('@/src/lib/wallet-recovery-store');
        const order: string[] = [];
        recovery.forgetAccountRecords.mockImplementationOnce(async (address: string) => {
            order.push(`definition:${address}`);
            return true;
        });
        store.removeWallet.mockImplementationOnce(async (id: string) => {
            order.push(`row:${id}`);
        });
        store.getWallets.mockResolvedValueOnce([mockWallet, mockPhone]);
        await boot();
        await value().removeWallet('phone');
        expect(order).toEqual([`definition:${mockPhone.address}`, 'row:phone']);
    });
    it('clears a removed account\u2019s caches last, once the account in view has moved on, without waiting on it', async () => {
        const store = require('@/src/lib/wallet-store');
        const caches = require('@/src/lib/account-cache-clear');
        const order: string[] = [];
        store.getWallets.mockResolvedValueOnce([mockWallet, mockPhone]);
        store.getActiveWalletId.mockResolvedValueOnce(mockPhone.id);
        await boot();
        expect(value().activeWallet?.id).toBe('phone');
        store.setActiveWalletId.mockImplementation(async (id: string) => {
            order.push(`active:${id}`);
        });
        // A cleanup that never settles: the removal is done without it.
        caches.clearAccountCaches.mockImplementationOnce((address: string) => {
            order.push(`caches:${address}`);
            return new Promise(() => {});
        });
        await value().removeWallet('phone');
        expect(order).toEqual(['active:a', `caches:${mockPhone.address}`]);
        await mockHarness.flush();
        expect(value().activeWallet?.id).toBe('a');
        store.setActiveWalletId.mockImplementation(async () => undefined);
    });
    it('keeps a removal done when clearing its caches fails', async () => {
        const store = require('@/src/lib/wallet-store');
        const caches = require('@/src/lib/account-cache-clear');
        const error = jest.spyOn(console, 'error').mockImplementation(() => {});
        store.getWallets.mockResolvedValueOnce([mockWallet, mockPhone]);
        await boot();
        caches.clearAccountCaches.mockRejectedValueOnce(new Error('disk unreadable'));
        await expect(value().removeWallet('phone')).resolves.toBeUndefined();
        await mockHarness.flush();
        expect(caches.clearAccountCaches).toHaveBeenCalledWith(mockPhone.address);
        expect(value().wallets.map(w => w.id)).not.toContain('phone');
    });
    it('forgets nothing about an account while another stored row of it stays', async () => {
        const store = require('@/src/lib/wallet-store');
        const recovery = require('@/src/lib/wallet-recovery-store');
        await boot();
        recovery.forgetAccountRecords.mockClear();
        store.removeWallet.mockClear();
        // `watch` shares its address with the stored Ledger rows.
        await value().removeWallet('watch');
        expect(recovery.forgetAccountRecords).not.toHaveBeenCalled();
        expect(store.removeWallet).toHaveBeenCalledWith('watch');
    });
    it('keeps a key\u2019s secret while its definition cannot be forgotten', async () => {
        const store = require('@/src/lib/wallet-store');
        const recovery = require('@/src/lib/wallet-recovery-store');
        const inApp = require('@/src/lib/in-app-wallet');
        store.getWallets.mockResolvedValueOnce([mockWallet, mockPhone]);
        await boot();
        recovery.forgetAccountRecords.mockRejectedValueOnce(new Error('package unreadable'));
        inApp.deleteWallet.mockClear();
        store.removeWallet.mockClear();
        await expect(value().removeWallet('phone')).rejects.toThrow('package unreadable');
        expect(inApp.deleteWallet).not.toHaveBeenCalled();
        expect(store.removeWallet).not.toHaveBeenCalled();
    });
    it('writes a new name into the account\u2019s definition too', async () => {
        const recovery = require('@/src/lib/wallet-recovery-store');
        await boot();
        await value().renameWallet('watch', 'Treasury');
        await mockHarness.flush();
        // And into a memory-only session's own definition, when the network in view is one.
        expect(recovery.renameDefinition).toHaveBeenCalledWith(
            mockWallet.address,
            'Treasury',
            expect.objectContaining({ generation: 1 })
        );
        expect(value().wallets.find(w => w.id === 'watch')?.label).toBe('Treasury');
    });
    it('reports why a removal failed, not the move to the account left that failed after it', async () => {
        const store = require('@/src/lib/wallet-store');
        await boot();
        store.removeWallet.mockImplementation(async (id: string) => {
            if (id === 'b') throw new Error('remove failed');
        });
        store.setActiveWalletId.mockRejectedValueOnce(new Error('switch failed'));
        const logged = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            await expect(value().removeWallets(['a', 'b'])).rejects.toThrow('remove failed');
            await mockHarness.flush();
            // What did go is gone from the screen.
            expect(value().wallets.map(w => w.id)).not.toContain('a');
            // The failed move is logged, not thrown over the removal's own reason.
            expect(logged).toHaveBeenCalledWith(
                '[Wallet] Moving on after a failed removal failed:',
                expect.objectContaining({ message: 'switch failed' })
            );
        } finally {
            store.removeWallet.mockImplementation(async () => undefined);
        }
    });
    it.each(['inactive', 'background'])('handles %s without stale readiness', async phase => {
        await boot();
        mockAppState?.(phase);
        await mockHarness.flush();
        expect(value().isConnected).toBe(phase === 'inactive');
        mockAppState?.('active');
        await mockHarness.flush();
        expect(value().isConnected).toBe(true);
        expect(mockSdk.connect).toHaveBeenCalledTimes(phase === 'background' ? 2 : 1);
    });
    it.each(['open-app', 'unlock-device', 'disconnected'])(
        'publishes %s from the device',
        async status => {
            await boot();
            mockStatus = status;
            if (status === 'disconnected') mockConnected = false;
            for (const next of [...mockObservers]) next(status);
            await mockHarness.flush();
            expect(value().isConnected).toBe(false);
            expect(value().ledgerConnection?.status).toBe(status);
            if (status !== 'disconnected') {
                mockStatus = 'ready';
                for (const next of [...mockObservers]) next('ready');
                await mockHarness.flush();
                expect(value().isConnected).toBe(true);
                expect(mockSdk.connect).toHaveBeenCalledTimes(1);
            }
        }
    );
    it('coalesces concurrent reconnect and does not retry a declined attempt on rerender', async () => {
        mockSdk.connect.mockRejectedValue(new Error('PermissionDenied'));
        await boot();
        expect(value().isConnected).toBe(false);
        expect(value().ledgerConnection?.status).toBe('disconnected');
        mockHarness.render();
        await mockHarness.flush();
        expect(mockSdk.connect).toHaveBeenCalledTimes(1);
        let release!: (id: string) => void;
        mockSdk.connect.mockImplementation(
            () =>
                new Promise<string>(resolve => {
                    release = resolve;
                })
        );
        const first = value().reconnect();
        const second = value().reconnect();
        await mockHarness.flush();
        expect(mockSdk.connect).toHaveBeenCalledTimes(2);
        mockConnected = true;
        release('session-2');
        await Promise.all([first, second]);
        await mockHarness.flush();
        expect(value().isConnected).toBe(true);
    });
    it('revokes old account requests while retaining the idle transport', async () => {
        await boot();
        const old = value().captureLedgerOperation('a');
        await value().switchWallet('b');
        await mockHarness.flush();
        expect(old.signal.aborted).toBe(true);
        expect(old.isCurrent()).toBe(false);
        expect(value().isConnected).toBe(true);
        expect(mockSdk.disconnect).not.toHaveBeenCalled();
    });
    it('cancels a request before device use without revoking the connection', async () => {
        await boot();
        const request = value().captureLedgerOperation('a');
        request.cancel();
        await mockHarness.flush();
        expect(request.isCurrent()).toBe(false);
        expect(value().isConnected).toBe(true);
        expect(mockSdk.disconnect).not.toHaveBeenCalled();
    });
    it('revalidates after a network generation change without unnecessary BLE reconnect', async () => {
        await boot();
        const old = value().captureLedgerOperation('a');
        mockNetworkState = { ...mockNetworkState, generation: 2 };
        mockHarness.render();
        await mockHarness.flush();
        expect(old.signal.aborted).toBe(true);
        expect(value().isConnected).toBe(true);
        expect(mockSdk.connect).toHaveBeenCalledTimes(1);
    });

    it.each(['approved', 'rejected', 'cancelled', 'account-switch'])(
        'keeps signing authority separate when %s',
        async outcome => {
            await boot();
            let reply!: (event: unknown) => void;
            mockSdk.signTransaction.mockImplementation(() => ({
                cancel: () => {},
                subscribe: (next: typeof reply) => {
                    reply = next;
                    return () => {};
                },
            }));
            const request = value().captureLedgerOperation('a');
            const work = value().signTransaction({ address, mode: 1 } as never, {
                signal: request.signal,
                isCurrent: request.isCurrent,
            });
            const result = work.then(
                value => ({ value }),
                error => ({ error })
            );
            await mockHarness.flush();
            expect(mockSdk.signTransaction).toHaveBeenCalledTimes(1);
            expect(value().isConnected).toBe(true);
            expect(value().ledgerConnection?.operationProgress).toBe('approve-transaction');
            for (const next of [...mockObservers]) next('ready');
            await mockHarness.flush();
            expect(value().ledgerConnection?.operationProgress).toBe('approve-transaction');
            if (outcome === 'approved') {
                reply({ output: new Uint8Array(65) });
                expect(await result).toEqual({ value: '0xsigned' });
                request.cancel();
                await mockHarness.flush();
                expect(value().isConnected).toBe(true);
                expect(mockSdk.disconnect).not.toHaveBeenCalled();
            } else {
                if (outcome === 'cancelled') request.cancel();
                else if (outcome === 'rejected') reply({ error: new Error('UserRejected') });
                else await value().switchWallet('b');
                expect(await result).toHaveProperty('error');
                await mockHarness.flush();
                expect(mockSdk.disconnect).toHaveBeenCalledTimes(1);
                reply({ output: new Uint8Array(65) });
                await mockHarness.flush();
                expect(value().isConnected).toBe(outcome === 'account-switch');
            }
            expect(value().ledgerConnection?.operationProgress).toBeUndefined();
        }
    );
    it('releases an unfinished import before a fresh automatic connection', async () => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
        await boot();
        const operation = value().beginLedgerOperation();
        await mockAdapter.connect({ signal: operation.signal, isCurrent: operation.isCurrent });
        operation.cancel();
        await mockHarness.flush();
        expect(mockSdk.disconnect).toHaveBeenCalledTimes(1);
        expect(value().isConnected).toBe(false);
        expect(mockSdk.connect).toHaveBeenCalledTimes(1);
        expect(operation.isCurrent()).toBe(false);
        expect(mockConnected).toBe(false);

        // A new saved-device advertisement may reconnect only after the cancelled import
        // has released its transport. Advance that separate automatic attempt explicitly.
        await jest.advanceTimersByTimeAsync(0);
        await mockHarness.flush();
        expect(mockSdk.connect).toHaveBeenCalledTimes(2);
        expect(mockSdk.disconnect).toHaveBeenCalledTimes(1);
        expect(value().isConnected).toBe(true);
        expect(operation.isCurrent()).toBe(false);
    });

    it('does not overwrite a device event arriving at the end of connection', async () => {
        const connect = mockAdapter.connect.bind(mockAdapter);
        jest.spyOn(mockAdapter, 'connect').mockImplementation(async options => {
            const address = await connect(options);
            mockStatus = 'open-app';
            for (const next of [...mockObservers]) next(mockStatus);
            return address;
        });
        await boot();
        expect(value().isConnected).toBe(false);
        expect(value().ledgerConnection?.status).toBe('open-app');
    });
    it('waits for app unlock and revokes old requests when the lease changes', async () => {
        mockLocked = true;
        await boot();
        expect(mockSdk.connect).not.toHaveBeenCalled();
        mockLocked = false;
        mockHarness.render();
        await mockHarness.flush();
        expect(value().isConnected).toBe(true);
        const request = value().captureLedgerOperation('a');
        mockLocked = true;
        mockHarness.render();
        await mockHarness.flush();
        expect(request.signal.aborted).toBe(true);
        expect(value().isConnected).toBe(false);
        mockLocked = false;
        mockLease = { policy: 'enabled', generation: 1 };
        mockHarness.render();
        await mockHarness.flush();
        expect(value().isConnected).toBe(true);
        expect(mockSdk.connect).toHaveBeenCalledTimes(1);
    });

    it('automatically reconnects after leaving Ledger and selecting it again', async () => {
        await boot();
        await value().switchWallet('watch');
        await mockHarness.flush();
        await value().switchWallet('a');
        await mockHarness.flush();
        expect(value().isConnected).toBe(true);
        expect(mockSdk.connect).toHaveBeenCalledTimes(2);
    });

    it('leaves an account that names no device quietly disconnected, for Reconnect to connect', async () => {
        // A Ledger restored from a backup has not met its device on this phone yet: there is no
        // device to reach automatically, so nothing is attempted and nothing is reported as failed.
        const deviceId = mockWallet.ledger!.deviceId;
        delete mockWallet.ledger!.deviceId;
        try {
            await boot();
            expect(value().isConnected).toBe(false);
            expect(value().ledgerConnection?.status).toBe('disconnected');
            expect(value().address).toBe(address);
            expect(value().error).toBeNull();
            expect(mockSdk.connect).not.toHaveBeenCalled();
        } finally {
            mockWallet.ledger!.deviceId = deviceId;
        }
    });

    describe('accounts added by a restore', () => {
        const store = jest.requireMock('@/src/lib/wallet-store') as {
            addWallet: jest.Mock;
            setActiveWalletId: jest.Mock;
        };
        const restoredKey = new Uint8Array(32).fill(9);
        const restoredAddress = encodeAddress(restoredKey, 42);
        const restored = {
            ...mockWallet.ledger!,
            publicKey: u8aToHex(restoredKey),
            deviceId: undefined,
            deviceModel: 'nanoX',
            deviceModelName: 'Ledger Nano X',
        };
        delete (restored as { deviceId?: string }).deviceId;

        it('restores a Ledger from its record, without its device, and makes it the active account', async () => {
            await boot();
            store.setActiveWalletId.mockClear();
            await value().restoreLedgerWallet(
                { address: restoredAddress, descriptor: restored },
                'Cold'
            );
            await mockHarness.flush();

            expect(store.addWallet).toHaveBeenCalledWith(
                expect.objectContaining({
                    source: 'ledger',
                    address: restoredAddress,
                    label: 'Cold',
                    ledger: restored,
                })
            );
            expect(value().activeWallet?.address).toBe(restoredAddress);
            // No device is named yet: nothing reaches for one until it is linked or connected by hand.
            expect(value().activeWallet?.ledger?.deviceId).toBeUndefined();
        });

        it('turns a watched address into the Ledger in place, keeping the name it was given', async () => {
            const upgrade = (
                jest.requireMock('@/src/lib/wallet-store') as { upgradeWatchedToLedger: jest.Mock }
            ).upgradeWatchedToLedger;
            const getWallets = (
                jest.requireMock('@/src/lib/wallet-store') as { getWallets: jest.Mock }
            ).getWallets;
            await boot();
            getWallets.mockResolvedValueOnce([
                mockWallet,
                { id: 'cold', source: 'viewonly', address: restoredAddress, label: 'My cold' },
            ]);
            // The file gave this account no name: the one already here stays.
            await value().restoreLedgerWallet({ address: restoredAddress, descriptor: restored });
            expect(upgrade).toHaveBeenCalledWith('cold', restoredAddress, restored, 'My cold');
        });

        it('refuses an address this device already holds as a Ledger', async () => {
            await boot();
            const { deviceId: _device, ...sameAccount } = mockWallet.ledger!;
            await expect(
                value().restoreLedgerWallet({ address, descriptor: sameAccount }, 'Twin')
            ).rejects.toThrow('already in your wallet list');
        });

        it('refuses to watch an account already here, whatever ss58 spelling it comes in', async () => {
            const subtensor = jest.requireMock('@/src/lib/subtensor-ws-client') as {
                isValidSubstrateAddress: jest.Mock;
            };
            subtensor.isValidSubstrateAddress.mockReturnValue(true);
            await boot();
            store.addWallet.mockClear();
            const respelled = encodeAddress(mockWallet.ledger!.publicKey, 0);
            expect(respelled).not.toBe(mockWallet.address);
            await expect(value().addViewOnlyWallet(respelled, 'Twin')).rejects.toThrow(
                'already in your wallet list'
            );
            expect(store.addWallet).not.toHaveBeenCalled();
        });

        it('watches an address without taking over the active account when asked to', async () => {
            const subtensor = jest.requireMock('@/src/lib/subtensor-ws-client') as {
                isValidSubstrateAddress: jest.Mock;
            };
            subtensor.isValidSubstrateAddress.mockReturnValue(true);
            await boot();
            store.setActiveWalletId.mockClear();
            await value().addViewOnlyWallet(restoredAddress, 'Watched', { activate: 'if-none' });
            await mockHarness.flush();

            expect(store.addWallet).toHaveBeenCalledWith(
                expect.objectContaining({ source: 'viewonly', address: restoredAddress }),
                { scope: undefined }
            );
            expect(store.setActiveWalletId).not.toHaveBeenCalled();
            expect(value().activeWallet?.id).toBe(mockWallet.id);
        });
    });

    function holdDisconnect() {
        const held = Promise.withResolvers<void>();
        mockSdk.disconnect.mockImplementationOnce(() => held.promise);
        return held.resolve;
    }
    function holdPostValidation() {
        const held = Promise.withResolvers<void>();
        mockRevalidate.mockResolvedValueOnce(undefined).mockImplementationOnce(() => held.promise);
        mockSdk.signTransaction.mockImplementation(() => ({
            cancel: () => {},
            subscribe: (next: (event: unknown) => void) => {
                next({ output: new Uint8Array(65) });
                return () => {};
            },
        }));
        return held.resolve;
    }
    async function bootPassive() {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
        mockAvailable = [];
        await boot();
        await jest.advanceTimersByTimeAsync(15_000);
        await mockHarness.flush();
    }
    it('waits passively beyond the initial timeout and connects immediately when the saved device appears', async () => {
        await bootPassive();
        expect(value().isConnecting).toBe(false);
        expect(value().ledgerConnection?.status).toBe('disconnected');
        expect(mockDiscovery.size).toBe(1);
        await jest.advanceTimersByTimeAsync(90_000);
        advertise([{ ...savedDevice, id: 'unrelated' }]);
        await mockHarness.flush();
        expect(mockSdk.connect).not.toHaveBeenCalled();
        advertise([savedDevice]);
        advertise([savedDevice]);
        await jest.advanceTimersByTimeAsync(0);
        await mockHarness.flush();
        expect(mockSdk.connect).toHaveBeenCalledTimes(1);
        expect(mockDiscovery.size).toBe(0);
        expect(value().isConnected).toBe(true);
    });

    it('starts fresh discovery after disconnect and waits for old native cleanup before power-on reconnect', async () => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
        await boot();
        const release = holdDisconnect();
        advertise([]);
        mockConnected = false;
        for (const next of [...mockObservers]) next('disconnected');
        await mockHarness.flush();
        expect(mockDiscovery.size).toBe(0);
        expect(value().isConnecting).toBe(false);
        release();
        await mockHarness.flush();
        expect(mockDiscovery.size).toBe(1);
        expect(mockSdk.connect).toHaveBeenCalledTimes(1);
        advertise([savedDevice]);
        await jest.advanceTimersByTimeAsync(0);
        await mockHarness.flush();
        expect(mockSdk.connect).toHaveBeenCalledTimes(2);
        expect(value().isConnected).toBe(true);
    });

    it.each(['background', 'lock', 'account', 'import', 'unmount'])(
        'cancels passive discovery and ignores late advertisements on %s',
        async action => {
            await bootPassive();
            const late = [...mockDiscovery][0];
            expect(late).toBeDefined();
            if (action === 'background') mockAppState?.('background');
            if (action === 'lock') {
                mockLocked = true;
                mockHarness.render();
            }
            if (action === 'account') await value().switchWallet('watch');
            if (action === 'import') value().beginLedgerOperation();
            if (action === 'unmount') mockHarness.unmount();
            if (action !== 'unmount') await mockHarness.flush();
            late([savedDevice]);
            await jest.advanceTimersByTimeAsync(0);
            if (action !== 'unmount') await mockHarness.flush();
            expect(mockDiscovery.size).toBe(0);
            expect(mockSdk.connect).not.toHaveBeenCalled();
        }
    );

    it.each(['device-error', 'permission-denied', 'wrong-account'])(
        'bounds automatic retries after %s',
        async code => {
            jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
            const { LedgerOperationError } = require('@/src/types/ledger');
            mockSdk.connect.mockRejectedValue(new LedgerOperationError(code));
            await boot();
            expect(mockSdk.connect).toHaveBeenCalledTimes(1);
            for (let i = 0; i < 5; i++) advertise([savedDevice]);
            await jest.advanceTimersByTimeAsync(29_999);
            await mockHarness.flush();
            expect(mockSdk.connect).toHaveBeenCalledTimes(1);
            await jest.advanceTimersByTimeAsync(1);
            await mockHarness.flush();
            expect(mockSdk.connect).toHaveBeenCalledTimes(code === 'device-error' ? 2 : 1);
            expect(value().isConnecting).toBe(false);
            expect(value().isConnected).toBe(false);
        }
    );

    it('announces validation, keeps signing ownership and waits before resuming discovery', async () => {
        await boot();
        const release = holdPostValidation();
        const progress = jest.fn();
        const work = value().signTransaction({ address, mode: 1 } as never, {
            onProgress: progress,
        });
        await mockHarness.flush();
        expect(progress.mock.lastCall![0]).toBe('validating-transaction');
        expect(value().ledgerConnection?.operationProgress).toBeUndefined();
        await expect(value().reconnect()).rejects.toMatchObject({ code: 'busy' });
        advertise([]);
        mockConnected = false;
        for (const next of [...mockObservers]) next('disconnected');
        await mockHarness.flush();
        expect(mockDiscovery.size).toBe(0);
        release();
        await work;
        await mockHarness.flush();
        expect(mockDiscovery.size).toBe(1);
        expect(mockSdk.signTransaction).toHaveBeenCalledTimes(1);
    });

    it('signs on the Ledger in view without the Confirm transactions check: the device confirms', async () => {
        jest.spyOn(confirmTransactionsStore, 'load').mockResolvedValue(true);
        mockFreshAuthentication.mockClear();
        await boot();
        mockSdk.signTransaction.mockImplementation(() => ({
            cancel: () => {},
            subscribe: (next: (event: unknown) => void) => {
                next({ output: new Uint8Array(65) });
                return () => {};
            },
        }));
        await expect(value().signTransaction({ address, mode: 1 } as never)).resolves.toBe(
            '0xsigned'
        );
        expect(mockSdk.signTransaction).toHaveBeenCalledTimes(1);
        expect(mockFreshAuthentication).not.toHaveBeenCalled();
    });

    it.each(['unlock-device', 'open-app'])(
        'does not start passive discovery while reconnect is waiting for %s',
        async status => {
            mockStatus = status;
            await boot();
            expect(value().ledgerConnection?.status).toBe(status);
            expect(mockDiscovery.size).toBe(0);
            const manual = value().reconnect();
            await mockHarness.flush();
            expect(mockSdk.connect).toHaveBeenCalledTimes(1);
            mockStatus = 'ready';
            for (const next of [...mockObservers]) next('ready');
            await manual;
            await mockHarness.flush();
            expect(value().isConnected).toBe(true);
            expect(mockSdk.listenToAvailableDevices).toHaveBeenCalledTimes(1);
        }
    );

    it('account switch survives an automatic reconciliation during native disconnect', async () => {
        await boot();
        const release = holdDisconnect();
        const switching = value().switchWallet('watch');
        const outcome = switching.then(
            () => 'resolved',
            error => error.code ?? error.message
        );
        await mockHarness.flush();
        expect(release).toBeDefined();
        release();
        await mockHarness.flush();
        expect(await outcome).toBe('resolved');
        expect(value().activeWallet?.id).toBe('watch');
    });

    it.each([
        ['switch', 'success'],
        ['switch', 'failure'],
        ['remove', 'success'],
        ['remove', 'failure'],
    ])(
        'keeps %s ownership during pending storage and reconciles after %s',
        async (action, outcome) => {
            await boot();
            advertise([]);
            const store = require('@/src/lib/wallet-store');
            let release!: () => void;
            const error = new Error('storage failed');
            store[
                action === 'switch' ? 'setActiveWalletId' : 'removeWallet'
            ].mockImplementationOnce(
                () =>
                    new Promise<void>((resolve, reject) => {
                        release = () => (outcome === 'success' ? resolve() : reject(error));
                    })
            );
            const work =
                action === 'switch' ? value().switchWallet('b') : value().removeWallet('a');
            const result = work.then(
                () => 'resolved',
                error => error
            );
            await mockHarness.flush();
            expect(mockSdk.listenToAvailableDevices).toHaveBeenCalledTimes(1);
            expect(value().activeWallet?.id).toBe('a');
            await expect(value().reconnect()).rejects.toMatchObject({ code: 'busy' });
            release();
            expect(await result).toBe(outcome === 'success' ? 'resolved' : error);
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe(outcome === 'success' ? 'b' : 'a');
            if (outcome === 'failure') expect(mockDiscovery.size).toBe(1);
        }
    );

    it('an older transition finally cannot release a newer pending selection', async () => {
        await boot();
        const disconnect = holdDisconnect();
        // Superseded by the newer selection: said as such, not as a Ledger cancel.
        const old = value()
            .switchWallet('watch')
            .catch(error => error.name);
        await mockHarness.flush();
        let persist!: () => void;
        require('@/src/lib/wallet-store').setActiveWalletId.mockImplementationOnce(
            () =>
                new Promise<void>(resolve => {
                    persist = resolve;
                })
        );
        const latest = value().switchWallet('b');
        await mockHarness.flush();
        disconnect();
        expect(await old).toBe('SwitchSupersededError');
        await mockHarness.flush();
        expect(mockSdk.listenToAvailableDevices).toHaveBeenCalledTimes(1);
        expect(value().activeWallet?.id).toBe('a');
        persist();
        await latest;
        await mockHarness.flush();
        expect(value().activeWallet?.id).toBe('b');
        expect(value().isConnected).toBe(true);
    });

    it('manual reconnect preserves import ownership while its explicit reconnect route can proceed', async () => {
        await boot();
        const operation = value().beginLedgerOperation();
        await expect(value().reconnect()).rejects.toMatchObject({ code: 'busy' });
        expect(operation.isCurrent()).toBe(true);
        expect(operation.signal.aborted).toBe(false);
        await expect(value().reconnect({ operation })).resolves.toBe(address);
        expect(operation.isCurrent()).toBe(true);
        expect(mockSdk.connect).toHaveBeenCalledTimes(1);
    });

    it.each(['off-at-boot', 'passive', 'automatic-attempt', 'ready', 'manual-attempt'])(
        'honors auto-connect off during %s without taking manual or ready ownership',
        async stage => {
            if (stage === 'off-at-boot' || stage === 'manual-attempt') mockAutoConnect = false;
            if (stage === 'passive' || stage === 'automatic-attempt') mockAvailable = [];
            if (stage === 'passive') await bootPassive();
            else await boot();
            const manual = stage === 'manual-attempt' ? value().reconnect() : undefined;
            mockAutoConnect = false;
            mockHarness.render();
            await mockHarness.flush();
            expect(mockDiscovery.size).toBe(0);
            if (manual) await manual;
            if (stage === 'ready' || stage === 'manual-attempt') {
                expect(value().isConnected).toBe(true);
                expect(mockSdk.disconnect).not.toHaveBeenCalled();
            } else {
                expect(mockSdk.connect).not.toHaveBeenCalled();
                expect(value().isConnecting).toBe(false);
                mockAvailable = [savedDevice];
                mockAutoConnect = true;
                mockHarness.render();
                await mockHarness.flush();
                expect(value().isConnected).toBe(true);
            }
        }
    );

    it.each([true, false])(
        'connects once on explicit selection with auto-search off and device available=%s',
        async available => {
            jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
            mockAutoConnect = false;
            mockAvailable = available ? [savedDevice] : [];
            await boot();
            expect(mockSdk.listenToAvailableDevices).not.toHaveBeenCalled();
            await value().switchWallet('b');
            await mockHarness.flush();
            expect(mockSdk.listenToAvailableDevices).toHaveBeenCalledTimes(1);
            if (available) {
                expect(value().isConnected).toBe(true);
                mockConnected = false;
                for (const next of [...mockObservers]) next('disconnected');
            } else {
                await jest.advanceTimersByTimeAsync(15_001);
            }
            await mockHarness.flush();
            mockAppState?.('background');
            mockAppState?.('active');
            await mockHarness.flush();
            advertise([savedDevice]);
            await jest.advanceTimersByTimeAsync(30_000);
            await mockHarness.flush();
            expect(value().isConnected).toBe(false);
            expect(value().isConnecting).toBe(false);
            expect(mockDiscovery.size).toBe(0);
            expect(mockSdk.listenToAvailableDevices).toHaveBeenCalledTimes(1);
        }
    );

    describe("a route's Ledger leaf signing for the account in view", () => {
        /** The device's accounts plus a leaf with its own key, an in-app key and a second watch. */
        const withLeaves = () =>
            require('@/src/lib/wallet-store').getWallets.mockResolvedValueOnce([
                mockWallet,
                mockSecond,
                { ...mockWallet, id: 'watch', source: 'viewonly' },
                mockLeaf,
                mockPhone,
                { ...mockWallet, id: 'watch-2', source: 'viewonly', address: mockLeaf.address },
            ]);
        const leafPayload = (mode = 1) => ({ address: leafAddress, mode }) as never;
        const immediateSignature = () =>
            mockSdk.signTransaction.mockImplementation(() => ({
                cancel: () => {},
                subscribe: (next: (event: unknown) => void) => {
                    next({ output: new Uint8Array(65) });
                    return () => {};
                },
            }));
        /** A review the device never answers: only a cancellation can end it. */
        const pendingSignature = () => {
            const cancelled = jest.fn();
            mockSdk.signTransaction.mockImplementation(() => ({
                cancel: cancelled,
                subscribe: () => () => {},
            }));
            return cancelled;
        };
        const settle = (work: Promise<string>) =>
            work.then(
                () => 'signed',
                error => error
            );
        /** The account in view: the target every route signed here acts for. */
        const inView = () => value().activeWallet!.address;

        async function viewing(id: string) {
            withLeaves();
            await boot();
            await value().switchWallet(id);
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe(id);
        }

        it('signs as the leaf, its own key at its own path, while a watched account is in view', async () => {
            await viewing('watch');
            immediateSignature();
            expect(await value().signAsLeaf({ leaf: 'c', target: inView() }, leafPayload())).toBe(
                '0xsigned'
            );
            expect(mockSdk.signTransaction).toHaveBeenCalledWith(
                expect.anything(),
                mockLeaf.ledger!.derivationPath,
                expect.anything(),
                expect.anything()
            );
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe('watch');
        });

        it('never shows the Ledger in view as connected through the leaf, and connects it again after', async () => {
            mockAutoConnect = false;
            withLeaves();
            await boot();
            await value().reconnect();
            await mockHarness.flush();
            expect(value().isConnected).toBe(true);
            const cancelled = pendingSignature();
            const work = settle(value().signAsLeaf({ leaf: 'c', target: inView() }, leafPayload()));
            await mockHarness.flush();
            // The device works for the leaf: the account in view is neither connected nor asked to approve.
            expect(value().isConnected).toBe(false);
            expect(value().ledgerConnection?.operationProgress).toBeUndefined();
            mockSdk.signTransaction.mockReset();
            // Refused while the leaf holds the device.
            expect(() => value().beginLedgerOperation()).toThrow(
                expect.objectContaining({ code: 'busy' })
            );
            mockAppState?.('background');
            expect(await work).toMatchObject({ code: 'cancelled' });
            expect(cancelled).toHaveBeenCalled();
            mockAppState?.('active');
            await mockHarness.flush();
            await mockHarness.flush();
            // Automatic connection is off, yet the Ledger in view is connected again, as a selection is.
            expect(value().isConnected).toBe(true);
        });

        it.each([
            ['the account in view changes', async () => value().switchWallet('a')],
            [
                'App Lock’s lease changes',
                async () => {
                    mockLease = { policy: 'disabled', generation: 9 };
                    mockHarness.render();
                },
            ],
            [
                'the network changes',
                async () => {
                    mockNetworkState = { capabilities: finneyCapabilities, generation: 9 };
                    mockHarness.render();
                },
            ],
            ['the leaf is removed', async () => value().removeWallet('c')],
        ])('stops the device review at once when %s', async (_what, change) => {
            await viewing('watch');
            const cancelled = pendingSignature();
            const work = settle(value().signAsLeaf({ leaf: 'c', target: inView() }, leafPayload()));
            await mockHarness.flush();
            expect(mockSdk.signTransaction).toHaveBeenCalledTimes(1);
            await change();
            await mockHarness.flush();
            expect(await work).toMatchObject({ code: 'cancelled' });
            expect(cancelled).toHaveBeenCalled();
        });

        it('one leaf at a time, and no import or reconnect while it holds the device', async () => {
            await viewing('watch');
            pendingSignature();
            const first = settle(
                value().signAsLeaf({ leaf: 'c', target: inView() }, leafPayload())
            );
            await mockHarness.flush();
            await expect(
                value().signAsLeaf({ leaf: 'c', target: inView() }, leafPayload())
            ).rejects.toMatchObject({
                code: 'busy',
            });
            expect(() => value().beginLedgerOperation()).toThrow(
                expect.objectContaining({ code: 'busy' })
            );
            mockAppState?.('background');
            await first;
        });

        it('refuses a leaf while an import holds the device', async () => {
            await viewing('watch');
            const importing = value().beginLedgerOperation();
            await expect(
                value().signAsLeaf({ leaf: 'c', target: inView() }, leafPayload())
            ).rejects.toMatchObject({
                code: 'busy',
            });
            expect(importing.isCurrent()).toBe(true);
            importing.cancel();
        });

        it('refuses what cannot be a leaf: gone, no key, itself, no device yet, not mode1', async () => {
            await viewing('watch');
            await expect(
                value().signAsLeaf({ leaf: 'gone', target: inView() }, leafPayload())
            ).rejects.toThrow('no longer on this device');
            await expect(
                value().signAsLeaf({ leaf: 'watch-2', target: inView() }, leafPayload())
            ).rejects.toThrow('holds no key');
            await expect(
                value().signAsLeaf({ leaf: 'watch', target: inView() }, leafPayload())
            ).rejects.toThrow('signs for itself');
            await expect(
                value().signAsLeaf({ leaf: 'c', target: inView() }, leafPayload(0))
            ).rejects.toThrow('mode1');
            expect(mockSdk.signTransaction).not.toHaveBeenCalled();
        });

        it('an in-app leaf signs after the confirmation, and not once its request is withdrawn', async () => {
            const inApp = require('@/src/lib/in-app-wallet');
            await viewing('watch');
            await expect(
                value().signAsLeaf({ leaf: 'phone', target: inView() }, {
                    address: mockPhone.address,
                } as never)
            ).resolves.toBe('0xsigned-in-app');
            inApp.signTransaction.mockClear();
            await expect(
                value().signAsLeaf(
                    { leaf: 'phone', target: inView() },
                    { address: mockPhone.address } as never,
                    {
                        isCurrent: () => false,
                    }
                )
            ).rejects.toMatchObject({ name: 'TransactionConfirmationError' });
            expect(inApp.signTransaction).not.toHaveBeenCalled();
        });

        it('a leaf signs only for the account in view, never for a route to another', async () => {
            const inApp = require('@/src/lib/in-app-wallet');
            await viewing('watch');
            inApp.signTransaction.mockClear();
            await expect(
                value().signAsLeaf({ leaf: 'phone', target: mockLeaf.address }, {
                    address: mockPhone.address,
                } as never)
            ).rejects.toThrow('not the one this route signs for');
            await expect(
                value().signAsLeaf({ leaf: 'c', target: mockPhone.address }, leafPayload())
            ).rejects.toThrow('not the one this route signs for');
            expect(inApp.signTransaction).not.toHaveBeenCalled();
            expect(mockSdk.signTransaction).not.toHaveBeenCalled();
        });

        it('an in-app leaf signs only a payload that names it', async () => {
            const inApp = require('@/src/lib/in-app-wallet');
            await viewing('watch');
            inApp.signTransaction.mockClear();
            await expect(
                value().signAsLeaf({ leaf: 'phone', target: inView() }, {
                    address: mockLeaf.address,
                } as never)
            ).rejects.toThrow('names another signing account');
            expect(inApp.signTransaction).not.toHaveBeenCalled();
        });
    });
});

describe('dev accounts in the wallet’s list', () => {
    mockGroup = 'dev';
    beforeAll(() => {
        mockGroup = 'dev';
    });
    const account = (id: string): StoredWallet => ({
        id,
        label: id,
        source: 'created',
        address: `5${id}Address`,
        createdAt: '2026-08-20T00:00:00.000Z',
        cryptoType: 'sr25519',
    });
    const first = account('first');
    const previous = account('previous');

    let mockStoredWallets: StoredWallet[] = [];
    let mockStoredActiveId: string | null = null;
    let mockInAppWalletId: string | null = null;
    const mockDisconnect = jest.fn(async () => undefined);
    const mockSign = jest.fn(async (..._args: unknown[]) => '0xsigned');

    mockRegister('dev', '@react-native-async-storage/async-storage', mockEmptyAsyncStorage);
    mockRegister('dev', '@/src/lib/ledger-auto-connect', () => ({
        useLedgerAutoConnectEnabled: () => true,
    }));
    mockRegister('dev', '@/src/contexts/AppLockContext', () => ({
        useAppLock: () => ({
            acquireOperationLease: jest.fn(() => ({})),
            requireFreshAuthentication: jest.fn(async () => ({ ok: true })),
        }),
    }));
    mockRegister('dev', '@/src/contexts/NetworkContext', () => ({
        useNetwork: () => ({ generation: 1 }),
    }));
    mockRegister('dev', '@/src/wallets', () => ({
        WalletRegistry: {
            getAdapter: jest.fn(() => ({
                getAddress: jest.fn(),
                connect: jest.fn(async () => {
                    const { devAccountAddress } = require('@/src/lib/dev-accounts');
                    return mockInAppWalletId === 'dev-alice'
                        ? devAccountAddress('alice')
                        : account(mockInAppWalletId!).address;
                }),
                disconnect: mockDisconnect,
                checkSessionValid: jest.fn(),
            })),
            setActiveInAppWallet: jest.fn((wallet: StoredWallet) => {
                mockInAppWalletId = wallet.id;
            }),
        },
    }));
    mockRegister('dev', '@/src/lib/wallet-store', () => ({
        getDurableWallets: jest.fn(async () => mockStoredWallets),
        subscribeWallets: jest.fn(() => () => undefined),
        getWallets: jest.fn(async () => mockStoredWallets),
        getActiveWalletId: jest.fn(async () => mockStoredActiveId),
        setActiveWalletId: jest.fn(async (id: string) => {
            mockStoredActiveId = id;
        }),
        clearActiveWalletId: jest.fn(async () => undefined),
        addWallet: jest.fn(async (wallet: StoredWallet) => {
            mockStoredWallets = [...mockStoredWallets, wallet];
        }),
        removeWallet: jest.fn(async (id: string) => {
            mockStoredWallets = mockStoredWallets.filter(wallet => wallet.id !== id);
        }),
        isSessionRow: jest.fn(() => false),
    }));
    mockRegister('dev', '@/src/lib/wallet-recovery-store', () => ({
        ...jest.requireActual('@/src/lib/wallet-recovery-store'),
        forgetAccountRecords: jest.fn(async () => false),
    }));
    mockRegister('dev', '@/src/lib/auth-service', () => ({
        logout: jest.fn(),
        getAuthStatus: jest.fn(async () => ({
            authenticated: false,
            address: null,
            expires_at: null,
        })),
    }));
    mockRegister('dev', '@/src/lib/in-app-wallet', () => ({
        generateMnemonicPreview: jest.fn(),
        importWallet: jest.fn(),
        deleteWallet: jest.fn(),
        deriveAddressFromMnemonic: jest.fn(),
        signWrappedBytes: (...args: unknown[]) => mockSign(...args),
        signPayload: (...args: unknown[]) => mockSign(...args),
        signTransaction: (...args: unknown[]) => mockSign(...args),
    }));
    mockRegister('dev', '@/src/lib/subtensor-ws-client', () => ({
        isValidSubstrateAddress: jest.fn(() => true),
    }));
    mockRegister('dev', '@/src/lib/sentry-utils', () => ({
        syncWalletContext: jest.fn(),
        captureError: jest.fn(),
    }));
    mockRegister('dev', '@/src/lib/app-lock', () => ({
        executeWithAppLockOperationLease: jest.fn((_lease: unknown, operation: () => unknown) =>
            operation()
        ),
    }));
    mockRegister('dev', '@/src/lib/app-lock-onboarding', () => ({
        hasNoPersistedLocalWallet: jest.fn(() => false),
    }));
    mockRegister('dev', '@/src/lib/network-boundaries', () => ({
        assertActiveNetworkCapability: jest.fn(),
        getActiveNetworkScope: () => mockFinneyScope(1),
    }));

    const { awaitDevAccountsVerdict, devAccountAddress, showDevAccounts } =
        require('@/src/lib/dev-accounts') as typeof import('@/src/lib/dev-accounts');
    const walletStore = require('@/src/lib/wallet-store');
    const { forgetAccountRecords } = require('@/src/lib/wallet-recovery-store');
    const { deleteWallet } = require('@/src/lib/in-app-wallet');

    const value = (): WalletContextValue =>
        (mockHarness.output.props as { value: WalletContextValue }).value;

    /** Hydrates on `previous` (if stored), then shows Alice and makes her the active account. */
    async function activeOnAlice(): Promise<void> {
        mockHarness.render(() => WalletProvider({ children: null }));
        await mockHarness.flush();
        showDevAccounts(['alice']);
        await mockHarness.flush();
        await value().switchWallet('dev-alice');
        await mockHarness.flush();
        expect(value().activeWallet?.id).toBe('dev-alice');
        expect(value().address).toBe(devAccountAddress('alice'));
    }

    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockInAppWalletId = null;
        mockDisconnect.mockClear();
        mockSign.mockClear();
        walletStore.setActiveWalletId.mockClear();
    });

    afterEach(() => {
        mockHarness.unmount();
        showDevAccounts([]);
    });

    it('lists a shown dev account with the stored ones, and never stores it as the active one', async () => {
        mockStoredWallets = [first, previous];
        mockStoredActiveId = 'previous';
        await activeOnAlice();
        expect(value().wallets.map(wallet => wallet.id)).toEqual([
            'first',
            'previous',
            'dev-alice',
        ]);
        expect(walletStore.setActiveWalletId).not.toHaveBeenCalledWith('dev-alice');
        expect(mockStoredActiveId).toBe('previous');
    });

    it('goes back to the account it was on when the active dev account is hidden', async () => {
        mockStoredWallets = [first, previous];
        mockStoredActiveId = 'previous';
        await activeOnAlice();

        showDevAccounts([]);
        await mockHarness.flush();
        expect(value().wallets.map(wallet => wallet.id)).toEqual(['first', 'previous']);
        expect(value().activeWallet?.id).toBe('previous');
        expect(value().address).toBe(previous.address);
    });

    it('hides a dev key without removing stored rows or forgetting recovery definitions', async () => {
        mockStoredWallets = [first, previous];
        mockStoredActiveId = 'previous';
        await activeOnAlice();
        const storedRows = mockStoredWallets;
        const listedRows = value().wallets;
        expect(listedRows.map(wallet => wallet.id)).toEqual(['first', 'previous', 'dev-alice']);
        walletStore.removeWallet.mockClear();
        forgetAccountRecords.mockClear();
        deleteWallet.mockClear();

        showDevAccounts([]);
        await mockHarness.flush();

        expect(value().wallets).toEqual(storedRows);
        expect(mockStoredWallets).toBe(storedRows);
        expect(value().activeWallet?.id).toBe('previous');
        expect(value().address).toBe(previous.address);
        expect(walletStore.removeWallet).not.toHaveBeenCalled();
        expect(forgetAccountRecords).not.toHaveBeenCalled();
        expect(deleteWallet).not.toHaveBeenCalled();
    });

    it('goes to the first account when the one it was on is gone', async () => {
        mockStoredWallets = [first, previous];
        mockStoredActiveId = 'previous';
        await activeOnAlice();
        mockStoredActiveId = 'removed';

        showDevAccounts([]);
        await mockHarness.flush();
        expect(value().activeWallet?.id).toBe('first');
    });

    it('is left with no account when the dev account was the only one', async () => {
        mockStoredWallets = [];
        mockStoredActiveId = null;
        await activeOnAlice();

        showDevAccounts([]);
        await mockHarness.flush();
        expect(mockDisconnect).toHaveBeenCalled();
        expect(value().wallets).toEqual([]);
        expect(value().activeWallet).toBeNull();
        expect(value().address).toBeNull();
        expect(value().isConnected).toBe(false);
    });

    it('replaces the phone with a dev account in view: removal first, then the switch, no account left', async () => {
        mockStoredWallets = [first, previous];
        mockStoredActiveId = 'previous';
        await activeOnAlice();
        // Every stored account removed: the dev account in view is none of them, so it stays.
        await value().removeWallets(['first', 'previous']);
        await mockHarness.flush();
        expect(value().activeWallet?.id).toBe('dev-alice');
        // Switched off: nothing is left to move on to — no removed account comes back in view.
        showDevAccounts([]);
        await mockHarness.flush();
        expect(value().activeWallet).toBeNull();
        expect(value().wallets).toEqual([]);
    });

    it('puts a dev account in view when it is switched on and no account is on the phone', async () => {
        mockStoredWallets = [];
        mockStoredActiveId = null;
        mockHarness.render(() => WalletProvider({ children: null }));
        await mockHarness.flush();
        expect(value().activeWallet).toBeNull();

        showDevAccounts(['alice', 'bob']);
        await mockHarness.flush();
        expect(value().activeWallet?.id).toBe('dev-alice');
        expect(value().address).toBe(devAccountAddress('alice'));
        expect(walletStore.setActiveWalletId).not.toHaveBeenCalledWith('dev-alice');
    });

    it('leaves the account in view alone when a dev account is switched on beside stored ones', async () => {
        mockStoredWallets = [first, previous];
        mockStoredActiveId = 'previous';
        mockHarness.render(() => WalletProvider({ children: null }));
        await mockHarness.flush();

        showDevAccounts(['alice']);
        await mockHarness.flush();
        expect(value().activeWallet?.id).toBe('previous');
    });

    it('stays on an account that is not a dev account when they are hidden', async () => {
        mockStoredWallets = [first, previous];
        mockStoredActiveId = 'previous';
        mockHarness.render(() => WalletProvider({ children: null }));
        await mockHarness.flush();
        showDevAccounts(['alice']);
        await mockHarness.flush();
        walletStore.setActiveWalletId.mockClear();

        showDevAccounts([]);
        await mockHarness.flush();
        expect(value().activeWallet?.id).toBe('previous');
        expect(walletStore.setActiveWalletId).not.toHaveBeenCalled();
        expect(mockDisconnect).not.toHaveBeenCalled();
    });

    describe('the active dev account while a new chain is verified', () => {
        beforeEach(async () => {
            mockStoredWallets = [first, previous];
            mockStoredActiveId = 'previous';
            await activeOnAlice();
            mockDisconnect.mockClear();
            walletStore.setActiveWalletId.mockClear();
            awaitDevAccountsVerdict(['alice']);
            await mockHarness.flush();
        });

        it('stays active, out of the list and signing nothing, while the verdict is pending', async () => {
            expect(value().wallets.map(wallet => wallet.id)).toEqual(['first', 'previous']);
            expect(value().activeWallet?.id).toBe('dev-alice');
            expect(value().address).toBe(devAccountAddress('alice'));
            expect(mockDisconnect).not.toHaveBeenCalled();
            expect(walletStore.setActiveWalletId).not.toHaveBeenCalled();
            await expect(
                value().signBytesForSite(devAccountAddress('alice'), new Uint8Array([1]), 'x')
            ).rejects.toThrow('This account is not on this device.');
            expect(mockSign).not.toHaveBeenCalled();
        });

        it('is still the active one, listed again, when the verdict shows it', async () => {
            showDevAccounts(['alice']);
            await mockHarness.flush();
            expect(value().wallets.map(wallet => wallet.id)).toEqual([
                'first',
                'previous',
                'dev-alice',
            ]);
            expect(value().activeWallet?.id).toBe('dev-alice');
            expect(mockDisconnect).not.toHaveBeenCalled();
        });

        it('is left for the account the app was on when the verdict hides it', async () => {
            showDevAccounts([]);
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe('previous');
            expect(value().address).toBe(previous.address);
        });
    });

    describe('the active dev account before the switches are read', () => {
        it('is not left while what is held is unknown, and is left on a hidden verdict', async () => {
            mockStoredWallets = [first, previous];
            mockStoredActiveId = 'previous';
            await activeOnAlice();
            mockDisconnect.mockClear();
            awaitDevAccountsVerdict(null);
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe('dev-alice');
            expect(mockDisconnect).not.toHaveBeenCalled();

            showDevAccounts([]);
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe('previous');
        });
    });

    describe('a stored account restored at the active dev account’s address', () => {
        it('becomes the active account: no dev account stays active out of the list', async () => {
            mockStoredWallets = [first, previous];
            mockStoredActiveId = 'previous';
            await activeOnAlice();

            // A restore adds a watched address without making it active when one is.
            await value().addViewOnlyWallet(devAccountAddress('alice'), 'Real Alice', {
                activate: 'if-none',
            });
            await mockHarness.flush();
            expect(value().wallets.map(wallet => wallet.id)).toEqual([
                'first',
                'previous',
                'wallet-id',
            ]);
            expect(value().activeWallet?.id).toBe('wallet-id');
            expect(value().wallets.some(wallet => wallet.id === value().activeWallet?.id)).toBe(
                true
            );
        });
    });

    describe('a leave that fails', () => {
        const storeWrite = walletStore.setActiveWalletId as jest.Mock;
        let log: jest.SpyInstance;

        beforeEach(async () => {
            jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
            mockStoredWallets = [first, previous];
            mockStoredActiveId = 'previous';
            await activeOnAlice();
            storeWrite.mockClear();
            log = jest.spyOn(console, 'error').mockImplementation(() => {});
        });

        afterEach(() => {
            log.mockRestore();
            jest.useRealTimers();
            // A failing implementation or an unconsumed one-time rejection must not leak
            // into the next test: back to the store write the suite mocks.
            storeWrite.mockReset();
            storeWrite.mockImplementation(async (id: string) => {
                mockStoredActiveId = id;
            });
        });

        it('re-arms itself: the retry needs no unrelated change, and the account is left', async () => {
            storeWrite.mockRejectedValueOnce(new Error('write failed'));

            showDevAccounts([]);
            await mockHarness.flush();
            // The first attempt failed: still on the hidden dev account, and nothing else
            // will re-run the effect — only the re-arm can.
            expect(value().activeWallet?.id).toBe('dev-alice');
            expect(storeWrite).toHaveBeenCalledTimes(1);
            await mockHarness.flush();
            expect(storeWrite).toHaveBeenCalledTimes(1);

            jest.advanceTimersByTime(3_000);
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe('previous');
            expect(value().address).toBe(previous.address);
        });

        it('retries one paced attempt per pause while the switch keeps failing, never a storm', async () => {
            storeWrite.mockImplementation(async () => {
                throw new Error('disk full');
            });

            showDevAccounts([]);
            await mockHarness.flush();
            expect(storeWrite).toHaveBeenCalledTimes(1);
            // Nothing between the pauses: no synchronous loop, no second timer.
            await mockHarness.flush();
            expect(storeWrite).toHaveBeenCalledTimes(1);
            for (let pause = 2; pause <= 4; pause += 1) {
                jest.advanceTimersByTime(3_000);
                await mockHarness.flush();
                expect(storeWrite).toHaveBeenCalledTimes(pause);
            }
            expect(value().activeWallet?.id).toBe('dev-alice');

            // The store answers again: the next paced attempt leaves the account.
            storeWrite.mockImplementation(async (id: string) => {
                mockStoredActiveId = id;
            });
            jest.advanceTimersByTime(3_000);
            await mockHarness.flush();
            expect(value().activeWallet?.id).toBe('previous');
        });
    });

    describe('a dev account and what it signs for beyond this app', () => {
        const alice = () => devAccountAddress('alice');
        const payload = () => ({ address: alice() }) as never;

        beforeEach(async () => {
            mockStoredWallets = [first];
            mockStoredActiveId = 'first';
            mockHarness.render(() => WalletProvider({ children: null }));
            await mockHarness.flush();
            showDevAccounts(['alice']);
            await mockHarness.flush();
        });

        it('signs for a site while it is shown, like any account whose key is here', async () => {
            await expect(value().signBytesForSite(alice(), new Uint8Array([1]), 'x')).resolves.toBe(
                '0xsigned'
            );
            expect(mockSign).toHaveBeenLastCalledWith(
                'dev-alice',
                alice(),
                new Uint8Array([1]),
                'sr25519'
            );
            await expect(value().signPayloadForSite(alice(), payload(), 'x')).resolves.toBe(
                '0xsigned'
            );
            expect(mockSign).toHaveBeenLastCalledWith('dev-alice', payload(), 'sr25519');
        });

        it('signs as the MEV relay while it is shown', async () => {
            await expect(value().signTransactionAs('dev-alice', payload())).resolves.toBe(
                '0xsigned'
            );
            expect(mockSign).toHaveBeenLastCalledWith('dev-alice', payload(), 'sr25519');
        });

        it('signs nothing once hidden: for a site it is not here, as the relay it is gone', async () => {
            showDevAccounts([]);
            await mockHarness.flush();
            await expect(
                value().signBytesForSite(alice(), new Uint8Array([1]), 'x')
            ).rejects.toThrow('This account is not on this device.');
            await expect(value().signPayloadForSite(alice(), payload(), 'x')).rejects.toThrow(
                'This account is not on this device.'
            );
            await expect(value().signTransactionAs('dev-alice', payload())).rejects.toThrow(
                'Relay account is no longer on this device'
            );
            expect(mockSign).not.toHaveBeenCalled();
        });
    });
});
