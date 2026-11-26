/**
 * Unit tests for In-App Wallet Service (multi-wallet)
 *
 * Tests key generation, import, storage, validation, and signing.
 * All functions take a walletId parameter for keyed storage.
 */

import {
    blake2AsU8a,
    cryptoWaitReady,
    decodeAddress,
    ed25519Verify,
    sr25519Verify,
    signatureVerify,
} from '@polkadot/util-crypto';
import {
    stringToU8a,
    hexToU8a,
    u8aConcat,
    compactToU8a,
    hexToBn,
    bnToU8a,
    u8aWrapBytes,
} from '@polkadot/util';
import type { TransactionPayload } from '@/src/types/wallet';

// ─── Mocks ───────────────────────────────────────────────────

let mockSecureStoreData: Record<string, string> = {};
let mockAsyncStorageData: Record<string, string> = {};
let mockDerivedSecretKey: Uint8Array | null = null;
let mockEncodeAddressError: Error | null = null;
let mockAsyncStorageSetFailureKey: string | null = null;
let mockAsyncStorageRemoveFailureKey: string | null = null;

jest.mock('expo-device', () => ({
    isDevice: false,
}));

jest.mock('@polkadot/util-crypto', () => {
    const actual = jest.requireActual('@polkadot/util-crypto');
    return {
        ...actual,
        sr25519PairFromSeed: (seed: Uint8Array) => {
            if (mockDerivedSecretKey) {
                return {
                    publicKey: new Uint8Array(32).fill(1),
                    secretKey: mockDerivedSecretKey,
                };
            }
            return actual.sr25519PairFromSeed(seed);
        },
        encodeAddress: (...args: Parameters<typeof actual.encodeAddress>) => {
            if (mockEncodeAddressError) throw mockEncodeAddressError;
            return actual.encodeAddress(...args);
        },
    };
});

jest.mock('expo-secure-store', () => ({
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    setItemAsync: jest.fn(async (key: string, value: string) => {
        mockSecureStoreData[key] = value;
    }),
    getItemAsync: jest.fn(async (key: string) => {
        return mockSecureStoreData[key] ?? null;
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
        delete mockSecureStoreData[key];
    }),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            if (key === mockAsyncStorageSetFailureKey) {
                throw new Error(`AsyncStorage set failed for ${key}`);
            }
            mockAsyncStorageData[key] = value;
        }),
        getItem: jest.fn(async (key: string) => {
            return mockAsyncStorageData[key] ?? null;
        }),
        getAllKeys: jest.fn(async () => Object.keys(mockAsyncStorageData)),
        removeItem: jest.fn(async (key: string) => {
            if (key === mockAsyncStorageRemoveFailureKey) {
                throw new Error(`AsyncStorage remove failed for ${key}`);
            }
            delete mockAsyncStorageData[key];
        }),
        multiSet: jest.fn(async (pairs: [string, string][]) => {
            for (const [key, value] of pairs) {
                mockAsyncStorageData[key] = value;
            }
        }),
        multiRemove: jest.fn(async (keys: string[]) => {
            for (const key of keys) {
                delete mockAsyncStorageData[key];
            }
        }),
    },
    __esModule: true,
}));

// ─── Import module under test (after mocks are set up) ───────

import {
    generateMnemonicPreview,
    importWallet,
    hasWallet,
    getAddress,
    deleteWallet,
    deriveAddressFromSecret,
    getMnemonicWordCount,
    isWalletAddressPreviewCurrent,
    validateMnemonic,
    signMessage,
    signTransaction,
    signPayload,
    signWrappedBytes,
    getPublicKey,
    deleteTrackedWalletSecretsForReset,
} from '../in-app-wallet';

// ─── Test Setup ──────────────────────────────────────────────

/** Persists a new random wallet — same two-step pattern as production onboarding. */
async function persistRandomWallet(walletId: string) {
    const { mnemonic, address } = await generateMnemonicPreview();
    const { address: stored } = await importWallet(walletId, mnemonic);
    expect(stored).toBe(address);
    return { mnemonic, address };
}

const TEST_MNEMONIC =
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

const W1 = 'test-wallet-1';
const W2 = 'test-wallet-2';

beforeAll(async () => {
    await cryptoWaitReady();
}, 30000);

beforeEach(() => {
    mockSecureStoreData = {};
    mockAsyncStorageData = {};
    mockDerivedSecretKey = null;
    mockEncodeAddressError = null;
    mockAsyncStorageSetFailureKey = null;
    mockAsyncStorageRemoveFailureKey = null;
});

// ─── Mnemonic preview + persist (create flow) ──────────────

describe('generateMnemonicPreview', () => {
    it('returns a 12-word mnemonic', async () => {
        const { mnemonic } = await generateMnemonicPreview();
        const words = mnemonic.trim().split(/\s+/);
        expect(words).toHaveLength(12);
    });

    it('generates the selected 24-word mnemonic length', async () => {
        const { mnemonic, address } = await generateMnemonicPreview('ed25519', 24);
        expect(mnemonic.trim().split(/\s+/)).toHaveLength(24);
        expect(address).toMatch(/^5/);
    });

    it('returns a valid SS58 address starting with 5', async () => {
        const { address } = await generateMnemonicPreview();
        expect(address).toMatch(/^5[A-Za-z0-9]{47}$/);
    });

    it('does not write to storage', async () => {
        await generateMnemonicPreview();
        expect(mockAsyncStorageData).toEqual({});
        expect(mockSecureStoreData).toEqual({});
    });

    it('generates different mnemonics on each call', async () => {
        const result1 = await generateMnemonicPreview();
        const result2 = await generateMnemonicPreview();
        expect(result1.mnemonic).not.toBe(result2.mnemonic);
    });

    it('derives the selected ed25519 address without persisting the preview', async () => {
        const preview = await generateMnemonicPreview('ed25519');
        const derived = await deriveAddressFromSecret(preview.mnemonic, 'ed25519');

        expect(derived.address).toBe(preview.address);
        expect(mockAsyncStorageData).toEqual({});
        expect(mockSecureStoreData).toEqual({});
    });

    it('re-derives a selected scheme from the same pending mnemonic', async () => {
        const sr25519 = await generateMnemonicPreview('sr25519', 12);
        const ed25519 = await generateMnemonicPreview('ed25519', 12, sr25519.mnemonic);

        expect(ed25519.mnemonic).toBe(sr25519.mnemonic);
        expect(ed25519.address).not.toBe(sr25519.address);
    });

    it('reports the actual mnemonic word count for seed display instructions', async () => {
        const twelve = await generateMnemonicPreview('sr25519', 12);
        const twentyFour = await generateMnemonicPreview('sr25519', 24);

        expect(getMnemonicWordCount(twelve.mnemonic)).toBe(12);
        expect(getMnemonicWordCount(twentyFour.mnemonic)).toBe(24);
    });

    it('accepts an import preview only for the current mnemonic and selected scheme', () => {
        const preview = {
            address: '5Current',
            mnemonic: TEST_MNEMONIC,
            cryptoType: 'sr25519' as const,
        };

        expect(isWalletAddressPreviewCurrent(preview, TEST_MNEMONIC, 'sr25519')).toBe(true);
        expect(
            isWalletAddressPreviewCurrent(
                { ...preview, mnemonic: `  ${TEST_MNEMONIC.replace(/ /g, '   ')}  ` },
                `\n${TEST_MNEMONIC}\t`,
                'sr25519'
            )
        ).toBe(true);
        expect(isWalletAddressPreviewCurrent(preview, TEST_MNEMONIC, 'ed25519')).toBe(false);
        expect(
            isWalletAddressPreviewCurrent(
                preview,
                TEST_MNEMONIC.replace(/about$/, 'abandon'),
                'sr25519'
            )
        ).toBe(false);
        expect(isWalletAddressPreviewCurrent(null, TEST_MNEMONIC, 'sr25519')).toBe(false);
    });

    it('zeroes a derived secret key when address encoding fails', async () => {
        const secretKey = new Uint8Array(64).fill(7);
        mockDerivedSecretKey = secretKey;
        mockEncodeAddressError = new Error('address encoding failed');

        await expect(deriveAddressFromSecret(TEST_MNEMONIC)).rejects.toThrow(
            'address encoding failed'
        );

        expect(secretKey).toEqual(new Uint8Array(64));
    });
});

describe('persistRandomWallet (preview + import)', () => {
    it('stores address in AsyncStorage with keyed key', async () => {
        const { address } = await persistRandomWallet(W1);
        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_address`]).toBe(address);
    });

    it('stores mnemonic in storage (AsyncStorage fallback on simulator)', async () => {
        await persistRandomWallet(W1);
        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_seed`]).toBeDefined();
        const words = mockAsyncStorageData[`@taoapp:wallet_${W1}_seed`].split(/\s+/);
        expect(words).toHaveLength(12);
    });

    it('isolates wallets by ID', async () => {
        const { address: addr1 } = await persistRandomWallet(W1);
        const { address: addr2 } = await persistRandomWallet(W2);
        expect(addr1).not.toBe(addr2);
        expect(await getAddress(W1)).toBe(addr1);
        expect(await getAddress(W2)).toBe(addr2);
    });
});

// ─── Wallet Import ───────────────────────────────────────────

describe('importWallet', () => {
    it('imports a known mnemonic and returns deterministic address', async () => {
        const { address } = await importWallet(W1, TEST_MNEMONIC);
        expect(address).toMatch(/^5/);

        const { address: address2 } = await importWallet(W2, TEST_MNEMONIC);
        expect(address2).toBe(address);
    });

    it('normalizes whitespace in mnemonic', async () => {
        const messyMnemonic = `  abandon   abandon   abandon  abandon abandon abandon abandon abandon abandon abandon abandon   about  `;
        const { address: messyAddress } = await importWallet(W1, messyMnemonic);
        const { address: cleanAddress } = await importWallet(W2, TEST_MNEMONIC);
        expect(messyAddress).toBe(cleanAddress);
    });

    it('throws on invalid mnemonic', async () => {
        await expect(importWallet(W1, 'not a valid mnemonic phrase at all')).rejects.toThrow(
            'Invalid account secret'
        );
    });

    it('throws on empty string', async () => {
        await expect(importWallet(W1, '')).rejects.toThrow('Invalid account secret');
    });

    it('throws on whitespace-only input', async () => {
        await expect(importWallet(W1, '   ')).rejects.toThrow('Invalid account secret');
    });

    it('stores imported wallet in keyed storage', async () => {
        const { address } = await importWallet(W1, TEST_MNEMONIC);
        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_address`]).toBe(address);
        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_seed`]).toBeDefined();
    });

    it('derives the ed25519 address selected for import', async () => {
        const { address } = await importWallet(W1, TEST_MNEMONIC, 'ed25519');
        const sr25519Address = (await deriveAddressFromSecret(TEST_MNEMONIC)).address;

        expect(address).not.toBe(sr25519Address);
        expect(address).toBe((await deriveAddressFromSecret(TEST_MNEMONIC, 'ed25519')).address);
    });

    it('zeroes the derived secret before waiting for mnemonic storage', async () => {
        const secretKey = new Uint8Array(64).fill(7);
        const asyncStorage = jest.requireMock('@react-native-async-storage/async-storage').default;
        let releaseStorage: (() => void) | undefined;
        mockDerivedSecretKey = secretKey;
        asyncStorage.setItem.mockImplementationOnce(
            () =>
                new Promise<void>(resolve => {
                    releaseStorage = resolve;
                })
        );

        const imported = importWallet(W1, TEST_MNEMONIC);
        // Drain microtasks: the index read now precedes the first storage write,
        // so reaching the intercepted (still pending) write takes several ticks.
        await new Promise(resolve => setImmediate(resolve));

        expect(secretKey).toEqual(new Uint8Array(64));
        expect(releaseStorage).toBeDefined();
        releaseStorage!();
        await expect(imported).resolves.toMatchObject({ address: expect.any(String) });
    });
});

// ─── Wallet State Queries ────────────────────────────────────

describe('hasWallet', () => {
    it('returns false when no wallet exists', async () => {
        expect(await hasWallet(W1)).toBe(false);
    });

    it('returns true after persisting a new wallet', async () => {
        await persistRandomWallet(W1);
        expect(await hasWallet(W1)).toBe(true);
    });

    it('returns true after importing a wallet', async () => {
        await importWallet(W1, TEST_MNEMONIC);
        expect(await hasWallet(W1)).toBe(true);
    });

    it('returns false after deleting a wallet', async () => {
        await persistRandomWallet(W1);
        expect(await hasWallet(W1)).toBe(true);
        await deleteWallet(W1);
        expect(await hasWallet(W1)).toBe(false);
    });

    it('other wallet IDs are unaffected by deletion', async () => {
        await persistRandomWallet(W1);
        await persistRandomWallet(W2);
        await deleteWallet(W1);
        expect(await hasWallet(W1)).toBe(false);
        expect(await hasWallet(W2)).toBe(true);
    });
});

describe('getAddress', () => {
    it('returns null when no wallet exists', async () => {
        expect(await getAddress(W1)).toBeNull();
    });

    it('returns the correct address after persisting a new wallet', async () => {
        const { address } = await persistRandomWallet(W1);
        expect(await getAddress(W1)).toBe(address);
    });

    it('returns the correct address after importing', async () => {
        const { address } = await importWallet(W1, TEST_MNEMONIC);
        expect(await getAddress(W1)).toBe(address);
    });

    it('returns null after deleting wallet', async () => {
        await persistRandomWallet(W1);
        await deleteWallet(W1);
        expect(await getAddress(W1)).toBeNull();
    });
});

// ─── Wallet Deletion ─────────────────────────────────────────

describe('deleteWallet', () => {
    it('removes seed from storage', async () => {
        await persistRandomWallet(W1);
        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_seed`]).toBeDefined();

        await deleteWallet(W1);
        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_seed`]).toBeUndefined();
    });

    it('removes address from AsyncStorage', async () => {
        await persistRandomWallet(W1);
        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_address`]).toBeDefined();

        await deleteWallet(W1);
        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_address`]).toBeUndefined();
    });

    it('is safe to call when no wallet exists', async () => {
        await expect(deleteWallet(W1)).resolves.toBeUndefined();
    });
});

describe('tracked secret reset', () => {
    const seedIndexKey = '@taoapp:wallet_seed_index_v1';

    it('registers a wallet ID in the index before storing its seed', async () => {
        const AsyncStorage = jest.requireMock<
            typeof import('@react-native-async-storage/async-storage')
        >('@react-native-async-storage/async-storage').default;

        await importWallet(W1, TEST_MNEMONIC);

        expect(JSON.parse(mockAsyncStorageData[seedIndexKey])).toEqual([W1]);
        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_seed`]).toBeDefined();

        const setItem = AsyncStorage.setItem as jest.Mock;
        const indexWriteAt = setItem.mock.calls.findIndex(([key]) => key === seedIndexKey);
        const seedWriteAt = setItem.mock.calls.findIndex(
            ([key]) => key === `@taoapp:wallet_${W1}_seed`
        );
        expect(indexWriteAt).toBeGreaterThanOrEqual(0);
        expect(seedWriteAt).toBeGreaterThanOrEqual(0);
        expect(indexWriteAt).toBeLessThan(seedWriteAt);
    });

    it('never stores a seed when the durable index cannot be written', async () => {
        mockAsyncStorageSetFailureKey = seedIndexKey;

        await expect(importWallet(W1, TEST_MNEMONIC)).rejects.toThrow(
            'Failed to store wallet securely. Please try again.'
        );

        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_seed`]).toBeUndefined();
    });

    it('removes the indexed ID again when the seed write itself fails', async () => {
        mockAsyncStorageSetFailureKey = `@taoapp:wallet_${W1}_seed`;

        await expect(importWallet(W1, TEST_MNEMONIC)).rejects.toThrow(
            'Failed to store wallet securely. Please try again.'
        );

        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_seed`]).toBeUndefined();
        expect(JSON.parse(mockAsyncStorageData[seedIndexKey])).toEqual([]);
    });

    it('deletes both indexed orphan secrets and legacy registry secrets', async () => {
        mockAsyncStorageData[seedIndexKey] = JSON.stringify(['orphan']);
        mockAsyncStorageData['@taoapp:wallet_orphan_seed'] = TEST_MNEMONIC;
        mockAsyncStorageData[`@taoapp:wallet_${W1}_seed`] = TEST_MNEMONIC;
        mockAsyncStorageData['@taoapp:wallet_legacy-orphan_address'] = '5Legacy';
        mockAsyncStorageData['@taoapp:wallet_legacy-orphan_seed'] = TEST_MNEMONIC;

        await deleteTrackedWalletSecretsForReset([W1]);

        expect(mockAsyncStorageData['@taoapp:wallet_orphan_seed']).toBeUndefined();
        expect(mockAsyncStorageData[`@taoapp:wallet_${W1}_seed`]).toBeUndefined();
        expect(mockAsyncStorageData['@taoapp:wallet_legacy-orphan_seed']).toBeUndefined();
        expect(mockAsyncStorageData[seedIndexKey]).toBeUndefined();
    });

    it('retains the index when any tracked secure deletion fails', async () => {
        const orphanSeedKey = '@taoapp:wallet_orphan_seed';
        mockAsyncStorageData[seedIndexKey] = JSON.stringify(['orphan']);
        mockAsyncStorageRemoveFailureKey = orphanSeedKey;

        await expect(deleteTrackedWalletSecretsForReset([])).rejects.toThrow(
            'Could not delete every tracked wallet secret'
        );

        expect(mockAsyncStorageData[seedIndexKey]).toBe(JSON.stringify(['orphan']));
    });
});

// ─── Mnemonic Validation ─────────────────────────────────────

describe('validateMnemonic', () => {
    it('accepts a valid 12-word mnemonic', () => {
        expect(validateMnemonic(TEST_MNEMONIC)).toBe(true);
    });

    it('accepts a valid 24-word mnemonic', () => {
        const mnemonic24 =
            'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art';
        expect(validateMnemonic(mnemonic24)).toBe(true);
    });

    it('rejects garbage input', () => {
        expect(validateMnemonic('hello world foo bar')).toBe(false);
    });

    it('rejects empty string', () => {
        expect(validateMnemonic('')).toBe(false);
    });

    it('rejects whitespace-only string', () => {
        expect(validateMnemonic('   ')).toBe(false);
    });

    it('handles mnemonic with extra whitespace', () => {
        const messyMnemonic = `  abandon   abandon   abandon  abandon abandon abandon abandon abandon abandon abandon abandon   about  `;
        expect(validateMnemonic(messyMnemonic)).toBe(true);
    });
});

// ─── Message Signing ─────────────────────────────────────────

describe('signMessage', () => {
    it('returns a 0x-prefixed hex signature', async () => {
        await importWallet(W1, TEST_MNEMONIC);
        const signature = await signMessage(W1, 'hello world');
        expect(signature).toMatch(/^0x[0-9a-f]{128}$/);
    });

    it('signs the message inside the <Bytes> wrap, never the bare bytes', async () => {
        await importWallet(W1, TEST_MNEMONIC);

        const message = 'test message for verification';
        const signature = await signMessage(W1, message);
        const publicKeyHex = await getPublicKey(W1);

        const signatureBytes = hexToU8a(signature);
        const publicKeyBytes = hexToU8a(publicKeyHex);

        expect(
            sr25519Verify(u8aWrapBytes(stringToU8a(message)), signatureBytes, publicKeyBytes)
        ).toBe(true);
        // A message signature can never pass for a signature over the raw bytes.
        expect(sr25519Verify(stringToU8a(message), signatureBytes, publicKeyBytes)).toBe(false);
    });

    it('throws when no wallet exists', async () => {
        await expect(signMessage(W1, 'hello')).rejects.toThrow('No wallet found');
    });

    it('produces different signatures for different messages', async () => {
        await importWallet(W1, TEST_MNEMONIC);
        const sig1 = await signMessage(W1, 'message one');
        const sig2 = await signMessage(W1, 'message two');
        expect(sig1).not.toBe(sig2);
    });

    it('returns an unprefixed ed25519 signature that verifies against the wallet key', async () => {
        await importWallet(W1, TEST_MNEMONIC, 'ed25519');

        const message = 'ed25519 message';
        const signature = await signMessage(W1, message, 'ed25519');
        const publicKey = hexToU8a(await getPublicKey(W1));

        expect(signature).toMatch(/^0x[0-9a-f]{128}$/);
        expect(
            ed25519Verify(u8aWrapBytes(stringToU8a(message)), hexToU8a(signature), publicKey)
        ).toBe(true);
    });
});

// ─── Public Key ──────────────────────────────────────────────

describe('getPublicKey', () => {
    it('returns a 0x-prefixed hex public key', async () => {
        await importWallet(W1, TEST_MNEMONIC);
        const publicKey = await getPublicKey(W1);
        expect(publicKey).toMatch(/^0x[0-9a-f]{64}$/);
    });

    it('returns a consistent public key for the same mnemonic', async () => {
        await importWallet(W1, TEST_MNEMONIC);
        const pk1 = await getPublicKey(W1);
        const pk2 = await getPublicKey(W1);
        expect(pk1).toBe(pk2);
    });

    it('public key corresponds to the wallet address', async () => {
        const { address } = await importWallet(W1, TEST_MNEMONIC);
        const publicKeyHex = await getPublicKey(W1);

        const addressPublicKey = decodeAddress(address);
        const derivedPublicKey = hexToU8a(publicKeyHex);

        expect(Buffer.from(derivedPublicKey)).toEqual(Buffer.from(addressPublicKey));
    });

    it('throws when no wallet exists', async () => {
        await expect(getPublicKey(W1)).rejects.toThrow('No wallet found');
    });
});

// ─── Transaction Signing ─────────────────────────────────────

describe('signTransaction', () => {
    function compactPrefixLength(bytes: Uint8Array): number {
        const mode = bytes[0] & 0b11;
        if (mode === 0b00) return 1;
        if (mode === 0b01) return 2;
        if (mode === 0b10) return 4;
        return (bytes[0] >> 2) + 5;
    }

    const TEST_PAYLOAD: TransactionPayload = {
        address: '',
        blockHash: '0x91b171bb158e2d3848fa23a9f1c25182fb8e20313b2c1eb49219da7a70ce90c3',
        blockNumber: '0x00',
        era: '0x4502',
        genesisHash: '0x91b171bb158e2d3848fa23a9f1c25182fb8e20313b2c1eb49219da7a70ce90c3',
        method: '0x0741016642d9ccd8346c403aa4c3fa9823b3b4a86e11ebc38e3a36bfaee1efee7509030c',
        nonce: '0x04',
        specVersion: '0xbc',
        tip: '0x00',
        transactionVersion: '0x04',
        signedExtensions: [
            'CheckNonZeroSender',
            'CheckSpecVersion',
            'CheckTxVersion',
            'CheckGenesis',
            'CheckMortality',
            'CheckNonce',
            'CheckWeight',
            'ChargeTransactionPayment',
            'SudoTransactionExtension',
            'CheckShieldedTxValidity',
            'SubtensorTransactionExtension',
            'DrandPriority',
            'CheckMetadataHash',
        ],
        version: 4,
        withSignedTransaction: true,
    };

    let walletAddress: string;

    beforeEach(async () => {
        const { address } = await importWallet(W1, TEST_MNEMONIC);
        walletAddress = address;
        TEST_PAYLOAD.address = address;
    });

    it('signs nothing for a payload built for another account', async () => {
        // The account switched while a flow read the chain: the payload still names the
        // old signer, the active key is this one.
        const other = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
        await expect(signTransaction(W1, { ...TEST_PAYLOAD, address: other })).rejects.toThrow(
            'The account changed before signing'
        );
    });

    it('returns a 0x-prefixed hex string', async () => {
        const result = await signTransaction(W1, TEST_PAYLOAD);
        expect(result).toMatch(/^0x[0-9a-f]+$/);
    });

    it('throws when no wallet exists', async () => {
        await deleteWallet(W1);
        await expect(signTransaction(W1, TEST_PAYLOAD)).rejects.toThrow('No wallet found');
    });

    it('rejects signed-extension drift before reading wallet key material', async () => {
        await deleteWallet(W1);
        const stalePayload = {
            ...TEST_PAYLOAD,
            signedExtensions: TEST_PAYLOAD.signedExtensions.filter(
                identifier => identifier !== 'CheckShieldedTxValidity'
            ),
        };
        await expect(signTransaction(W1, stalePayload)).rejects.toThrow(
            'expected 13 identifiers, received 12'
        );
    });

    it('extrinsic body starts with 0x84 (signed v4)', async () => {
        const result = await signTransaction(W1, TEST_PAYLOAD);
        const bytes = hexToU8a(result);
        const bodyStart = compactPrefixLength(bytes);
        expect(bytes[bodyStart]).toBe(0x84);
    });

    it('encodes MultiAddress::Id (0x00) followed by 32-byte public key', async () => {
        const result = await signTransaction(W1, TEST_PAYLOAD);
        const bytes = hexToU8a(result);
        const bodyStart = compactPrefixLength(bytes);

        expect(bytes[bodyStart + 1]).toBe(0x00);

        const embeddedPubkey = bytes.slice(bodyStart + 2, bodyStart + 2 + 32);
        const expectedPubkey = decodeAddress(walletAddress);
        expect(Buffer.from(embeddedPubkey)).toEqual(Buffer.from(expectedPubkey));
    });

    it('encodes MultiSignature::Sr25519 (0x01) followed by 64-byte signature', async () => {
        const result = await signTransaction(W1, TEST_PAYLOAD);
        const bytes = hexToU8a(result);
        const bodyStart = compactPrefixLength(bytes);

        const sigVariantOffset = bodyStart + 1 + 1 + 32;
        expect(bytes[sigVariantOffset]).toBe(0x01);

        const signature = bytes.slice(sigVariantOffset + 1, sigVariantOffset + 1 + 64);
        expect(signature).toHaveLength(64);
    });

    it('signature verifies against the reconstructed signing payload', async () => {
        const result = await signTransaction(W1, TEST_PAYLOAD);
        const bytes = hexToU8a(result);
        const bodyStart = compactPrefixLength(bytes);

        const pubkey = bytes.slice(bodyStart + 2, bodyStart + 2 + 32);
        const signature = bytes.slice(bodyStart + 2 + 32 + 1, bodyStart + 2 + 32 + 1 + 64);

        const methodBytes = hexToU8a(TEST_PAYLOAD.method);
        const eraBytes = hexToU8a(TEST_PAYLOAD.era);
        const nonceCompact = compactToU8a(hexToBn(TEST_PAYLOAD.nonce));
        const tipCompact = compactToU8a(hexToBn(TEST_PAYLOAD.tip));
        const specVersionLE = bnToU8a(hexToBn(TEST_PAYLOAD.specVersion), {
            bitLength: 32,
            isLe: true,
        });
        const txVersionLE = bnToU8a(hexToBn(TEST_PAYLOAD.transactionVersion), {
            bitLength: 32,
            isLe: true,
        });
        const genesisHashBytes = hexToU8a(TEST_PAYLOAD.genesisHash);
        const blockHashBytes = hexToU8a(TEST_PAYLOAD.blockHash);

        const metadataMode = new Uint8Array([0x00]);
        const metadataHash = new Uint8Array([0x00]);

        const signingPayload = u8aConcat(
            methodBytes,
            eraBytes,
            nonceCompact,
            tipCompact,
            metadataMode,
            specVersionLE,
            txVersionLE,
            genesisHashBytes,
            blockHashBytes,
            metadataHash
        );

        const toSign = signingPayload.length > 256 ? blake2AsU8a(signingPayload) : signingPayload;
        const isValid = sr25519Verify(toSign, signature, pubkey);
        expect(isValid).toBe(true);
    });

    it('hashes payload with blake2 when method data exceeds 256 bytes total', async () => {
        const largeMethod = '0x' + 'ab'.repeat(250);
        const largePayload = { ...TEST_PAYLOAD, method: largeMethod };

        const result = await signTransaction(W1, largePayload);
        const bytes = hexToU8a(result);
        const bodyStart = compactPrefixLength(bytes);
        const pubkey = bytes.slice(bodyStart + 2, bodyStart + 2 + 32);
        const signature = bytes.slice(bodyStart + 2 + 32 + 1, bodyStart + 2 + 32 + 1 + 64);

        const methodBytes = hexToU8a(largeMethod);
        const eraBytes = hexToU8a(largePayload.era);
        const nonceCompact = compactToU8a(hexToBn(largePayload.nonce));
        const tipCompact = compactToU8a(hexToBn(largePayload.tip));
        const specVersionLE = bnToU8a(hexToBn(largePayload.specVersion), {
            bitLength: 32,
            isLe: true,
        });
        const txVersionLE = bnToU8a(hexToBn(largePayload.transactionVersion), {
            bitLength: 32,
            isLe: true,
        });
        const genesisHashBytes = hexToU8a(largePayload.genesisHash);
        const blockHashBytes = hexToU8a(largePayload.blockHash);

        const metadataMode = new Uint8Array([0x00]);
        const metadataHash = new Uint8Array([0x00]);

        const signingPayload = u8aConcat(
            methodBytes,
            eraBytes,
            nonceCompact,
            tipCompact,
            metadataMode,
            specVersionLE,
            txVersionLE,
            genesisHashBytes,
            blockHashBytes,
            metadataHash
        );

        expect(signingPayload.length).toBeGreaterThan(256);
        const hashed = blake2AsU8a(signingPayload);
        const isValid = sr25519Verify(hashed, signature, pubkey);
        expect(isValid).toBe(true);
    });

    it('includes CheckMetadataHash Mode::Disabled byte (0x00) before method in extrinsic body', async () => {
        const result = await signTransaction(W1, TEST_PAYLOAD);
        const bytes = hexToU8a(result);
        const bodyStart = compactPrefixLength(bytes);

        const extraStart = bodyStart + 99;
        const eraBytes = hexToU8a(TEST_PAYLOAD.era);
        const nonceCompact = compactToU8a(hexToBn(TEST_PAYLOAD.nonce));
        const tipCompact = compactToU8a(hexToBn(TEST_PAYLOAD.tip));
        const metadataModeOffset =
            extraStart + eraBytes.length + nonceCompact.length + tipCompact.length;

        expect(bytes[metadataModeOffset]).toBe(0x00);

        const methodBytes = hexToU8a(TEST_PAYLOAD.method);
        const embeddedMethod = bytes.slice(
            metadataModeOffset + 1,
            metadataModeOffset + 1 + methodBytes.length
        );
        expect(Buffer.from(embeddedMethod)).toEqual(Buffer.from(methodBytes));
    });

    it('extrinsic ends with the call data (method)', async () => {
        const result = await signTransaction(W1, TEST_PAYLOAD);
        const methodHex = TEST_PAYLOAD.method.slice(2);
        expect(result.endsWith(methodHex)).toBe(true);
    });

    it('produces different signatures for different nonces', async () => {
        const result1 = await signTransaction(W1, TEST_PAYLOAD);
        const result2 = await signTransaction(W1, { ...TEST_PAYLOAD, nonce: '0x05' });
        expect(result1).not.toBe(result2);
    });

    it('encodes and verifies an ed25519 MultiSignature', async () => {
        const { address } = await importWallet(W2, TEST_MNEMONIC, 'ed25519');
        const payload = { ...TEST_PAYLOAD, address };
        const result = await signTransaction(W2, payload, 'ed25519');
        const bytes = hexToU8a(result);
        const bodyStart = compactPrefixLength(bytes);
        const signatureOffset = bodyStart + 1 + 1 + 32;
        const publicKey = bytes.slice(bodyStart + 2, bodyStart + 34);
        const signature = bytes.slice(signatureOffset + 1, signatureOffset + 65);

        const methodBytes = hexToU8a(payload.method);
        const eraBytes = hexToU8a(payload.era);
        const nonceCompact = compactToU8a(hexToBn(payload.nonce));
        const tipCompact = compactToU8a(hexToBn(payload.tip));
        const specVersionLE = bnToU8a(hexToBn(payload.specVersion), { bitLength: 32, isLe: true });
        const transactionVersionLE = bnToU8a(hexToBn(payload.transactionVersion), {
            bitLength: 32,
            isLe: true,
        });
        const signingPayload = u8aConcat(
            methodBytes,
            eraBytes,
            nonceCompact,
            tipCompact,
            new Uint8Array([0x00]),
            specVersionLE,
            transactionVersionLE,
            hexToU8a(payload.genesisHash),
            hexToU8a(payload.blockHash),
            new Uint8Array([0x00])
        );
        const toSign = signingPayload.length > 256 ? blake2AsU8a(signingPayload) : signingPayload;

        expect(bytes[signatureOffset]).toBe(0x00);
        expect(ed25519Verify(toSign, signature, publicKey)).toBe(true);
    });
});

// ─── Signing for a site ──────────────────────────────────────

describe('signPayload', () => {
    const SITE_PAYLOAD: TransactionPayload = {
        address: '',
        blockHash: '0x91b171bb158e2d3848fa23a9f1c25182fb8e20313b2c1eb49219da7a70ce90c3',
        blockNumber: '0x00',
        era: '0x4502',
        genesisHash: '0x91b171bb158e2d3848fa23a9f1c25182fb8e20313b2c1eb49219da7a70ce90c3',
        method: '0x0741016642d9ccd8346c403aa4c3fa9823b3b4a86e11ebc38e3a36bfaee1efee7509030c',
        nonce: '0x04',
        specVersion: '0xbc',
        tip: '0x00',
        transactionVersion: '0x04',
        signedExtensions: [
            'CheckNonZeroSender',
            'CheckSpecVersion',
            'CheckTxVersion',
            'CheckGenesis',
            'CheckMortality',
            'CheckNonce',
            'CheckWeight',
            'ChargeTransactionPayment',
            'SudoTransactionExtension',
            'CheckShieldedTxValidity',
            'SubtensorTransactionExtension',
            'DrandPriority',
            'CheckMetadataHash',
        ],
        version: 4,
        withSignedTransaction: true,
    };

    beforeEach(async () => {
        await cryptoWaitReady();
        const { address } = await importWallet(W1, TEST_MNEMONIC);
        SITE_PAYLOAD.address = address;
    });

    it('answers a MultiSignature a site completes the extrinsic with', async () => {
        const { signature } = await signPayload(W1, SITE_PAYLOAD);
        const bytes = hexToU8a(signature);
        expect(bytes).toHaveLength(65);
        expect(bytes[0]).toBe(0x01);
        // The site's own check: polkadot.js reads the type byte and verifies the rest.
        const signingPayload = u8aConcat(
            hexToU8a(SITE_PAYLOAD.method),
            hexToU8a(SITE_PAYLOAD.era),
            compactToU8a(hexToBn(SITE_PAYLOAD.nonce)),
            compactToU8a(hexToBn(SITE_PAYLOAD.tip)),
            new Uint8Array([0x00]),
            bnToU8a(hexToBn(SITE_PAYLOAD.specVersion), { bitLength: 32, isLe: true }),
            bnToU8a(hexToBn(SITE_PAYLOAD.transactionVersion), { bitLength: 32, isLe: true }),
            hexToU8a(SITE_PAYLOAD.genesisHash),
            hexToU8a(SITE_PAYLOAD.blockHash),
            new Uint8Array([0x00])
        );
        expect(signatureVerify(signingPayload, signature, SITE_PAYLOAD.address).isValid).toBe(true);
    });

    it('returns the extrinsic carrying that same signature', async () => {
        const { signature, signedExtrinsic } = await signPayload(W1, SITE_PAYLOAD);
        expect(signedExtrinsic).toContain(signature.slice(2));
    });

    it('signs nothing for a payload naming another account', async () => {
        const other = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
        await expect(signPayload(W1, { ...SITE_PAYLOAD, address: other })).rejects.toThrow(
            'The account changed before signing'
        );
    });
});

describe('signWrappedBytes', () => {
    let address: string;

    beforeEach(async () => {
        await cryptoWaitReady();
        ({ address } = await importWallet(W1, TEST_MNEMONIC));
    });

    it('signs inside the <Bytes> wrap, as sites and SIWS verify', async () => {
        const message = stringToU8a('tao.app wants you to sign in');
        const signature = await signWrappedBytes(W1, address, message);
        expect(hexToU8a(signature)).toHaveLength(64);
        expect(sr25519Verify(u8aWrapBytes(message), signature, decodeAddress(address))).toBe(true);
        expect(sr25519Verify(message, signature, decodeAddress(address))).toBe(false);
        expect(signatureVerify(message, signature, address).isValid).toBe(true);
    });

    it('does not wrap bytes a site already wrapped', async () => {
        const wrapped = u8aWrapBytes(stringToU8a('hello'));
        const signature = await signWrappedBytes(W1, address, wrapped);
        expect(sr25519Verify(wrapped, signature, decodeAddress(address))).toBe(true);
    });

    it('signs nothing for another account', async () => {
        await expect(
            signWrappedBytes(
                W1,
                '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
                new Uint8Array([1])
            )
        ).rejects.toThrow('The account changed before signing');
    });
});
