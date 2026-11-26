let mockStorage: Record<string, string> = {};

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

import { u8aToHex } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import { isValidSignerDescriptor, ownKeyRefusal, signerDescriptorOf } from '../signer-descriptor';
import { deriveMultisigAddress } from '../wallet-recovery';
import {
    addWallet,
    attachSignerToWatched,
    getWallets,
    renameWallet,
    setHiddenFromPortfolio,
    updateWallet,
    upgradeWatchedToLedger,
} from '../wallet-store';
import { WALLET_SOURCES, type StoredWallet } from '@/src/types/wallet';

const key = (byte: number) => new Uint8Array(32).fill(byte);
const ALICE = encodeAddress(key(1), 42);
const BOB = encodeAddress(key(2), 42);
const CAROL = encodeAddress(key(3), 42);
const MULTISIG = deriveMultisigAddress([ALICE, BOB, CAROL], 2);

const multisigRow = (overrides: Partial<StoredWallet> = {}): StoredWallet => ({
    id: 'ms',
    label: 'Treasury',
    source: 'viewonly',
    address: MULTISIG,
    createdAt: '2026-10-15T00:00:00.000Z',
    signer: { v: 1, kind: 'multisig', signatories: [ALICE, BOB, CAROL], threshold: 2 },
    ...overrides,
});

const stored = () => JSON.parse(mockStorage['@taoapp:wallets']) as StoredWallet[];

beforeEach(() => {
    mockStorage = {};
});

describe('a signer descriptor on a watched row', () => {
    it('keeps a multisig whose signatories derive its address', async () => {
        await addWallet(multisigRow());
        const [row] = await getWallets();
        expect(signerDescriptorOf(row)).toEqual(multisigRow().signer);
    });

    it.each([
        ['on a row with a key', multisigRow({ source: 'imported' })],
        ['whose signatories derive another address', multisigRow({ address: ALICE })],
        [
            'with a threshold above its signatories',
            multisigRow({
                signer: { v: 1, kind: 'multisig', signatories: [ALICE, BOB, CAROL], threshold: 4 },
            }),
        ],
        [
            'with a signatory twice',
            multisigRow({
                signer: { v: 1, kind: 'multisig', signatories: [ALICE, ALICE], threshold: 2 },
            }),
        ],
        [
            'of a kind this build does not know',
            multisigRow({ signer: { v: 1, kind: 'oracle' } as never }),
        ],
    ])('refuses one %s', async (_name, row) => {
        await expect(addWallet(row)).rejects.toThrow();
        expect(mockStorage['@taoapp:wallets']).toBeUndefined();
    });

    it('refuses the same account under another ss58 spelling', async () => {
        await addWallet(multisigRow());
        await expect(
            addWallet(
                multisigRow({ id: 'again', address: encodeAddress(MULTISIG, 0), signer: undefined })
            )
        ).rejects.toThrow('already exists');
    });

    it('reads a plain watched row, or a row from another source, as no descriptor', () => {
        expect(signerDescriptorOf({ source: 'viewonly', address: ALICE })).toBeNull();
        expect(
            signerDescriptorOf({
                source: 'imported',
                address: ALICE,
                signer: { v: 1, kind: 'delegated' },
            })
        ).toBeNull();
        expect(isValidSignerDescriptor({ v: 1, kind: 'delegated' }, ALICE)).toBe(true);
        expect(isValidSignerDescriptor({ v: 1, kind: 'delegated', extra: 1 } as never, ALICE)).toBe(
            false
        );
    });
});

describe("a later build's descriptor, and an older build reading ours", () => {
    const later = {
        v: 2,
        kind: 'multisig',
        signatories: [ALICE, BOB],
        threshold: 2,
        weights: [1, 2],
    };

    it('keeps a descriptor of an unknown version as it was, and reads the row as watched', async () => {
        mockStorage['@taoapp:wallets'] = JSON.stringify([multisigRow({ signer: later as never })]);
        const [row] = await getWallets();
        expect(row.signer).toEqual(later);
        expect(signerDescriptorOf(row)).toBeNull();
        await renameWallet('ms', 'Renamed');
        expect(stored()[0].signer).toEqual(later);
    });

    it('keeps the descriptor through every edit that leaves the row watched', async () => {
        const raw = multisigRow();
        mockStorage['@taoapp:wallets'] = JSON.stringify([raw]);
        await renameWallet('ms', 'Vault');
        await setHiddenFromPortfolio('ms', true);
        await setHiddenFromPortfolio('ms', false);
        await updateWallet('ms', { label: 'Treasury' });
        expect(stored()).toEqual([raw]);
        // The list keeps its shape: an array an older build can still read.
        expect(Array.isArray(JSON.parse(mockStorage['@taoapp:wallets']))).toBe(true);
        expect(WALLET_SOURCES).toEqual(['created', 'imported', 'viewonly', 'ledger']);
    });
});

describe('a watched row gaining a key', () => {
    it('stops being delegated when its key is imported', async () => {
        await addWallet({
            id: 'd',
            label: 'Cold',
            source: 'viewonly',
            address: ALICE,
            createdAt: '2026-10-15T00:00:00.000Z',
            signer: { v: 1, kind: 'delegated' },
        });
        await updateWallet('d', { source: 'imported', cryptoType: 'sr25519' });
        expect(stored()[0]).not.toHaveProperty('signer');
        expect(stored()[0].source).toBe('imported');
    });

    it('is refused for a multisig, whose address no key can hold', async () => {
        await addWallet(multisigRow());
        await expect(updateWallet('ms', { source: 'imported' })).rejects.toThrow(
            'cannot gain a key'
        );
        expect(stored()[0]).toEqual(multisigRow());
    });

    it('is refused for a pure proxy turned into a Ledger account', async () => {
        await addWallet({
            id: 'p',
            label: 'Pure',
            source: 'viewonly',
            address: ALICE,
            createdAt: '2026-10-15T00:00:00.000Z',
            signer: { v: 1, kind: 'pure_proxy' },
        });
        await expect(
            upgradeWatchedToLedger(
                'p',
                ALICE,
                {
                    version: 1,
                    protocol: 'generic',
                    app: 'Polkadot',
                    cryptoType: 'ed25519',
                    ss58Prefix: 42,
                    publicKey: u8aToHex(key(1)),
                    derivationPath: "m/44'/354'/0'/0'/0'",
                    accountIndex: 0,
                    addressOffset: 0,
                },
                'Ledger 0'
            )
        ).rejects.toThrow('cannot gain a key');
        expect(stored()[0].source).toBe('viewonly');
        expect(stored()[0].signer).toEqual({ v: 1, kind: 'pure_proxy' });
    });
});

describe('an own-key flow, for an account it cannot sign for', () => {
    const signatories = [
        '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    ];
    const address = deriveMultisigAddress(signatories, 2);

    it('says one that acts through others needs its own key', () => {
        const multisig = {
            source: 'viewonly' as const,
            address,
            signer: { v: 1, kind: 'multisig', signatories, threshold: 2 } as const,
        };
        expect(ownKeyRefusal(multisig, 'Watch-only')).toBe('Needs its own key');
    });

    it('keeps its own watch-only words for a plain watched address, or none', () => {
        expect(ownKeyRefusal({ source: 'viewonly', address }, 'Watch-only')).toBe('Watch-only');
        expect(ownKeyRefusal(null, 'Watch-only account')).toBe('Watch-only account');
    });
});

describe('a descriptor an earlier, unversioned build wrote', () => {
    const v1 = { v: 1, kind: 'multisig', signatories: [ALICE, BOB, CAROL], threshold: 2 } as const;

    it('reads as a plain watched row, and gives way to the definition its address proves', async () => {
        // As the phone holds them from before the descriptor had a version.
        mockStorage['@taoapp:wallets'] = JSON.stringify([
            multisigRow({
                signer: {
                    kind: 'multisig',
                    signatories: [ALICE, BOB, CAROL],
                    threshold: 2,
                } as never,
            }),
        ]);
        expect(signerDescriptorOf((await getWallets())[0])).toBeNull();
        expect(await attachSignerToWatched(MULTISIG, v1)).toMatchObject({ signer: v1 });
        expect(signerDescriptorOf(stored()[0])).toEqual(v1);
    });

    it('still never writes over a later build’s descriptor', async () => {
        mockStorage['@taoapp:wallets'] = JSON.stringify([
            multisigRow({ signer: { v: 2, kind: 'multisig-next' } as never }),
        ]);
        expect(await attachSignerToWatched(MULTISIG, v1)).toBeNull();
        expect(stored()[0].signer).toEqual({ v: 2, kind: 'multisig-next' });
    });
});
