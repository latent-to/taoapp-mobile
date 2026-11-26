import { signatureVerify, sr25519Sign } from '@polkadot/util-crypto';
import { stringToU8a, u8aToHex } from '@polkadot/util';
import type { StoredWallet } from '@/src/types/wallet';

let mockStorage: Record<string, string> = {};
const mockDerivedKeys: Uint8Array[] = [];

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

// Every derived pair passes through here, so the test holds the very bytes the module keeps.
jest.mock('@polkadot/util-crypto', () => {
    const actual = jest.requireActual('@polkadot/util-crypto');
    return {
        ...actual,
        keyFromPath: (...args: Parameters<typeof actual.keyFromPath>) => {
            const pair = actual.keyFromPath(...args);
            mockDerivedKeys.push(pair.secretKey);
            return pair;
        },
    };
});

const {
    DEV_ACCOUNTS,
    DEV_MNEMONIC,
    accountAfterDevAccount,
    awaitDevAccountsVerdict,
    deriveDevKeypair,
    devAccountAddress,
    devAccountId,
    enabledDevAccountsStore,
    getHeldDevAccounts,
    getShownDevAccounts,
    showDevAccounts,
    shownDevAccountAddress,
    shownDevAccountKeypair,
    subscribeHeldDevAccounts,
    subscribeShownDevAccounts,
    withDevAccount,
    withShownDevAccounts,
} = require('@/src/lib/dev-accounts') as typeof import('@/src/lib/dev-accounts');

/** The browser extension's own list (`src/shared/constants.ts`): the oracle the derivation must meet. */
const EXTENSION_DEV_ACCOUNTS = [
    { name: 'alice', label: 'Alice', address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY' },
    { name: 'bob', label: 'Bob', address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty' },
    {
        name: 'charlie',
        label: 'Charlie',
        address: '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y',
    },
    { name: 'dave', label: 'Dave', address: '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy' },
    { name: 'eve', label: 'Eve', address: '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw' },
];

const stored = (id: string, address: string): StoredWallet => ({
    id,
    label: `Account ${id}`,
    source: 'created',
    address,
    createdAt: '2026-10-01T00:00:00.000Z',
    cryptoType: 'sr25519',
});

beforeAll(() => {
    // Addresses are worked out once and kept; done here, no case below sees their derivations.
    DEV_ACCOUNTS.forEach(account => devAccountAddress(account.name));
});

beforeEach(() => {
    showDevAccounts([]);
    mockDerivedKeys.length = 0;
    mockStorage = {};
});

afterEach(() => jest.restoreAllMocks());

describe('the dev accounts', () => {
    it('are the extension’s five, derived to the very addresses it lists', () => {
        expect(DEV_MNEMONIC).toBe(
            'bottom drive obey lake curtain smoke basket hold race lonely fit walk'
        );
        expect(
            DEV_ACCOUNTS.map(account => ({
                name: account.name,
                label: account.label,
                address: devAccountAddress(account.name),
            }))
        ).toEqual(EXTENSION_DEV_ACCOUNTS);
    });

    it('sign as the address they are shown under', () => {
        const message = stringToU8a('dev account');
        const pair = deriveDevKeypair('bob');
        try {
            const signature = sr25519Sign(message, pair);
            expect(signatureVerify(message, signature, devAccountAddress('bob')).isValid).toBe(
                true
            );
        } finally {
            pair.secretKey.fill(0);
        }
    });

    it('switch on and off one by one, in the definition’s order', () => {
        expect(withDevAccount([], 'eve', true)).toEqual(['eve']);
        expect(withDevAccount(['eve'], 'alice', true)).toEqual(['alice', 'eve']);
        expect(withDevAccount(['alice', 'eve'], 'alice', true)).toEqual(['alice', 'eve']);
        expect(withDevAccount(['alice', 'eve'], 'eve', false)).toEqual(['alice']);
    });
});

describe('what is stored', () => {
    it('is the names switched on, and nothing else', async () => {
        await enabledDevAccountsStore.set(['alice', 'charlie']);
        showDevAccounts(['alice', 'charlie']);
        const key = shownDevAccountKeypair(devAccountId('alice'))!;
        try {
            expect(mockStorage).toEqual({ dev_accounts_v1: JSON.stringify(['alice', 'charlie']) });
            const written = Object.values(mockStorage).join('');
            expect(written).not.toContain(u8aToHex(key.secretKey).slice(2));
            expect(written).not.toContain(DEV_MNEMONIC);
        } finally {
            key.secretKey.fill(0);
        }
    });

    it.each([
        ['known names only, in order', ['eve', 'mallory', 'alice', 7], ['alice', 'eve']],
        ['nothing from a value that is not a list', { alice: true }, []],
    ])('reads back %s', async (_case, value, expected) => {
        mockStorage = { dev_accounts_v1: JSON.stringify(value) };
        // A fresh module copy loads polkadot again, which warns of "multiple versions".
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        await jest.isolateModulesAsync(async () => {
            const { enabledDevAccountsStore: fresh } = require('@/src/lib/dev-accounts');
            await expect(fresh.load()).resolves.toEqual(expected);
        });
    });
});

describe('what keeps an address’s proxy records', () => {
    it('is a dev account switched on, and switches that did not read', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const AsyncStorage = require('@react-native-async-storage/async-storage').default;
        await jest.isolateModulesAsync(async () => {
            mockStorage = { dev_accounts_v1: JSON.stringify(['alice']) };
            const dev = require('@/src/lib/dev-accounts');
            await expect(dev.devAccountKeeps(dev.devAccountAddress('alice'))).resolves.toBe(true);
            await expect(dev.devAccountKeeps(dev.devAccountAddress('bob'))).resolves.toBe(false);
        });
        await jest.isolateModulesAsync(async () => {
            AsyncStorage.getItem.mockRejectedValueOnce(new Error('disk'));
            const dev = require('@/src/lib/dev-accounts');
            await expect(dev.devAccountKeeps(dev.devAccountAddress('bob'))).resolves.toBe(true);
        });
    });
});

describe('the dev accounts switched on', () => {
    it('are read from the switches, whatever is shown, and refuse when those do not read', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const AsyncStorage = require('@react-native-async-storage/async-storage').default;
        await jest.isolateModulesAsync(async () => {
            mockStorage = { dev_accounts_v1: JSON.stringify(['alice']) };
            const dev = require('@/src/lib/dev-accounts');
            expect(dev.getShownDevAccounts()).toEqual([]);
            await expect(dev.switchedOnDevAddresses()).resolves.toEqual([
                dev.devAccountAddress('alice'),
            ]);
        });
        await jest.isolateModulesAsync(async () => {
            AsyncStorage.getItem.mockRejectedValueOnce(new Error('disk'));
            const dev = require('@/src/lib/dev-accounts');
            await expect(dev.switchedOnDevAddresses()).rejects.toThrow('could not be read');
        });
    });
});

describe('the shown accounts', () => {
    it('are wallet entries of their own source, named by their definition', () => {
        showDevAccounts(['bob', 'alice']);
        expect(getShownDevAccounts()).toEqual([
            {
                id: 'dev-alice',
                label: 'Alice',
                source: 'dev',
                address: EXTENSION_DEV_ACCOUNTS[0].address,
                createdAt: expect.any(String),
                cryptoType: 'sr25519',
            },
            expect.objectContaining({ id: 'dev-bob', label: 'Bob', source: 'dev' }),
        ]);
        expect(shownDevAccountAddress('dev-bob')).toBe(EXTENSION_DEV_ACCOUNTS[1].address);
        expect(shownDevAccountAddress('dev-eve')).toBeNull();
        expect(shownDevAccountAddress('some-wallet')).toBeNull();
    });

    it('tell their listeners only when the list changes', () => {
        const listener = jest.fn();
        const unsubscribe = subscribeShownDevAccounts(listener);
        showDevAccounts(['alice']);
        showDevAccounts(['alice']);
        showDevAccounts([]);
        unsubscribe();
        showDevAccounts(['alice']);
        expect(listener).toHaveBeenCalledTimes(2);
    });

    it('hand out a key only while shown, derived once and lent as a copy', () => {
        expect(shownDevAccountKeypair('dev-alice')).toBeNull();
        showDevAccounts(['alice']);
        const first = shownDevAccountKeypair('dev-alice')!;
        first.secretKey.fill(0);
        const second = shownDevAccountKeypair('dev-alice')!;
        expect(mockDerivedKeys).toHaveLength(1);
        expect(second.secretKey.some(byte => byte !== 0)).toBe(true);
        expect(shownDevAccountKeypair('dev-bob')).toBeNull();
        expect(shownDevAccountKeypair('created-wallet')).toBeNull();
        second.secretKey.fill(0);
    });

    it('zero-fill the key of every account that stops being shown', () => {
        showDevAccounts(['alice', 'bob']);
        shownDevAccountKeypair('dev-alice')!.secretKey.fill(0);
        shownDevAccountKeypair('dev-bob')!.secretKey.fill(0);
        const [alice, bob] = mockDerivedKeys;

        showDevAccounts(['bob']);
        expect(alice.every(byte => byte === 0)).toBe(true);
        expect(bob.some(byte => byte !== 0)).toBe(true);
        expect(shownDevAccountKeypair('dev-alice')).toBeNull();

        showDevAccounts([]);
        expect(bob.every(byte => byte === 0)).toBe(true);
        expect(shownDevAccountKeypair('dev-bob')).toBeNull();
    });

    it('join the stored accounts after them, unless one is already there', () => {
        showDevAccounts(['alice', 'bob']);
        const main = stored('main', '5MainAddress');
        const watchedAlice = { ...stored('watched', EXTENSION_DEV_ACCOUNTS[0].address) };
        const list = [main, watchedAlice];
        expect(withShownDevAccounts(list, getShownDevAccounts()).map(w => w.id)).toEqual([
            'main',
            'watched',
            'dev-bob',
        ]);
        // Nothing to add: the same list, so nothing downstream sees a change.
        expect(withShownDevAccounts(list, [])).toBe(list);
    });
});

describe('the held accounts', () => {
    const ids = (list: readonly StoredWallet[] | null) => list?.map(wallet => wallet.id) ?? null;

    it('are the shown ones once there is a verdict', () => {
        showDevAccounts(['bob', 'alice']);
        expect(getHeldDevAccounts()).toBe(getShownDevAccounts());
        showDevAccounts([]);
        expect(getHeldDevAccounts()).toEqual([]);
    });

    it('are unknown until the switches have been read', () => {
        jest.isolateModules(() => {
            const fresh =
                require('@/src/lib/dev-accounts') as typeof import('@/src/lib/dev-accounts');
            expect(fresh.getHeldDevAccounts()).toBeNull();
        });
        showDevAccounts(['alice']);
        awaitDevAccountsVerdict(null);
        expect(getHeldDevAccounts()).toBeNull();
        expect(getShownDevAccounts()).toEqual([]);
    });

    it('are the ones switched on while the verdict is pending, out of the list', () => {
        showDevAccounts(['alice']);
        awaitDevAccountsVerdict(['alice', 'eve']);
        expect(getShownDevAccounts()).toEqual([]);
        expect(ids(getHeldDevAccounts())).toEqual(['dev-alice', 'dev-eve']);
        expect(shownDevAccountAddress('dev-alice')).toBeNull();
    });

    it('have no key while the verdict is pending: the key is zero-filled and none is lent', () => {
        showDevAccounts(['alice']);
        shownDevAccountKeypair('dev-alice')!.secretKey.fill(0);
        const [alice] = mockDerivedKeys;

        awaitDevAccountsVerdict(['alice']);
        expect(alice.every(byte => byte === 0)).toBe(true);
        expect(shownDevAccountKeypair('dev-alice')).toBeNull();
    });

    it('are what a verdict says: shown again, or let go', () => {
        awaitDevAccountsVerdict(['alice', 'eve']);
        showDevAccounts(['alice', 'eve']);
        expect(ids(getShownDevAccounts())).toEqual(['dev-alice', 'dev-eve']);
        expect(ids(getHeldDevAccounts())).toEqual(['dev-alice', 'dev-eve']);

        awaitDevAccountsVerdict(['alice', 'eve']);
        showDevAccounts([]);
        expect(getShownDevAccounts()).toEqual([]);
        expect(getHeldDevAccounts()).toEqual([]);
    });

    it('tell each list’s listeners once per change, and only of their own list', () => {
        const shownListener = jest.fn();
        const heldListener = jest.fn();
        const unsubscribeShown = subscribeShownDevAccounts(shownListener);
        const unsubscribeHeld = subscribeHeldDevAccounts(heldListener);

        showDevAccounts(['alice']);
        expect([shownListener.mock.calls.length, heldListener.mock.calls.length]).toEqual([1, 1]);
        awaitDevAccountsVerdict(['alice']);
        expect([shownListener.mock.calls.length, heldListener.mock.calls.length]).toEqual([2, 1]);
        awaitDevAccountsVerdict(['alice']);
        expect([shownListener.mock.calls.length, heldListener.mock.calls.length]).toEqual([2, 1]);
        showDevAccounts(['alice']);
        expect([shownListener.mock.calls.length, heldListener.mock.calls.length]).toEqual([3, 1]);
        showDevAccounts([]);
        expect([shownListener.mock.calls.length, heldListener.mock.calls.length]).toEqual([4, 2]);

        unsubscribeShown();
        unsubscribeHeld();
        showDevAccounts(['alice']);
        expect([shownListener.mock.calls.length, heldListener.mock.calls.length]).toEqual([4, 2]);
    });
});

describe('leaving a hidden dev account', () => {
    const first = stored('first', '5First');
    const previous = stored('previous', '5Previous');

    it('goes to a stored account at its address first: one restored in its place', () => {
        const restored = stored('restored', EXTENSION_DEV_ACCOUNTS[0].address);
        expect(
            accountAfterDevAccount(
                [first, previous, restored],
                EXTENSION_DEV_ACCOUNTS[0].address,
                'previous'
            )
        ).toBe(restored);
    });

    it('goes back to the account the app was on before', () => {
        expect(accountAfterDevAccount([first, previous], '5Elsewhere', 'previous')).toBe(previous);
    });

    it('goes to the first account when that one is gone, and to none without any', () => {
        expect(accountAfterDevAccount([first, previous], '5Elsewhere', 'removed')).toBe(first);
        expect(accountAfterDevAccount([first, previous], '5Elsewhere', null)).toBe(first);
        expect(accountAfterDevAccount([], '5Elsewhere', null)).toBeNull();
    });
});
