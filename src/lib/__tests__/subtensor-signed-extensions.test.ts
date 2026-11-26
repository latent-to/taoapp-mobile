import { u8aToHex } from '@polkadot/util';
import type { TransactionPayload } from '@/src/types/wallet';
import {
    assertSubtensorSignedExtensionIdentifiers,
    buildSubtensorSigningData,
    SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS,
    SUBTENSOR_SIGNED_EXTENSIONS,
    type SignedExtensionMetadataShape,
    validateSubtensorSignedExtensionMetadata,
} from '../subtensor-signed-extensions';

const CURRENT_METADATA: SignedExtensionMetadataShape[] = [
    { identifier: 'CheckNonZeroSender', extraType: 'Null', additionalSignedType: 'Null' },
    { identifier: 'CheckSpecVersion', extraType: 'Null', additionalSignedType: 'u32' },
    { identifier: 'CheckTxVersion', extraType: 'Null', additionalSignedType: 'u32' },
    { identifier: 'CheckGenesis', extraType: 'Null', additionalSignedType: 'H256' },
    { identifier: 'CheckMortality', extraType: 'Era', additionalSignedType: 'H256' },
    { identifier: 'CheckNonce', extraType: 'Compact<u32>', additionalSignedType: 'Null' },
    { identifier: 'CheckWeight', extraType: 'Null', additionalSignedType: 'Null' },
    {
        identifier: 'ChargeTransactionPayment',
        extraType: 'Compact<u64>',
        additionalSignedType: 'Null',
    },
    {
        identifier: 'SudoTransactionExtension',
        extraType: 'Null',
        additionalSignedType: 'Null',
    },
    {
        identifier: 'CheckShieldedTxValidity',
        extraType: 'Null',
        additionalSignedType: 'Null',
    },
    {
        identifier: 'SubtensorTransactionExtension',
        extraType: 'Null',
        additionalSignedType: 'Null',
    },
    { identifier: 'DrandPriority', extraType: 'Null', additionalSignedType: 'Null' },
    {
        identifier: 'CheckMetadataHash',
        extraType: '{"mode":"FrameMetadataHashExtensionMode"}',
        additionalSignedType: 'Option<[u8;32]>',
    },
];

const CUSTOM_EXTENSIONS = [
    'SudoTransactionExtension',
    'CheckShieldedTxValidity',
    'SubtensorTransactionExtension',
    'DrandPriority',
] as const;

const metadataWith = (
    identifier: string,
    patch: Partial<SignedExtensionMetadataShape>
): SignedExtensionMetadataShape[] =>
    CURRENT_METADATA.map(extension =>
        extension.identifier === identifier ? { ...extension, ...patch } : { ...extension }
    );

describe('Subtensor signed-extension metadata validation', () => {
    it('accepts the exact current 13-extension order and shapes', () => {
        expect(validateSubtensorSignedExtensionMetadata(CURRENT_METADATA)).toEqual([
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
        ]);
    });

    it('rejects a missing extension', () => {
        const missing = CURRENT_METADATA.filter(
            extension => extension.identifier !== 'CheckShieldedTxValidity'
        );
        expect(() => validateSubtensorSignedExtensionMetadata(missing)).toThrow(
            'missing identifier "CheckShieldedTxValidity"'
        );
    });

    it('rejects reordered extensions', () => {
        const reordered = CURRENT_METADATA.map(extension => ({ ...extension }));
        [reordered[8], reordered[9]] = [reordered[9], reordered[8]];
        expect(() => validateSubtensorSignedExtensionMetadata(reordered)).toThrow(
            'expected "SudoTransactionExtension" at index 8'
        );
    });

    it('rejects an unknown extension', () => {
        const unknown = metadataWith('DrandPriority', { identifier: 'FuturePriorityExtension' });
        expect(() => validateSubtensorSignedExtensionMetadata(unknown)).toThrow(
            'unknown identifier "FuturePriorityExtension"'
        );
    });

    it.each(
        CUSTOM_EXTENSIONS.flatMap(identifier => [
            [identifier, 'extraType', 'u8'],
            [identifier, 'additionalSignedType', 'u32'],
        ]) as Array<
            [(typeof CUSTOM_EXTENSIONS)[number], 'extraType' | 'additionalSignedType', string]
        >
    )('rejects non-Null custom extension shape %s.%s', (identifier, field, value) => {
        expect(() =>
            validateSubtensorSignedExtensionMetadata(metadataWith(identifier, { [field]: value }))
        ).toThrow(`"${identifier}" expected Extra=Null and AdditionalSigned=Null`);
    });

    it('rejects drift in a standard extension shape', () => {
        expect(() =>
            validateSubtensorSignedExtensionMetadata(
                metadataWith('CheckNonce', { extraType: 'Compact<u64>' })
            )
        ).toThrow('"CheckNonce" expected Extra=Compact<u32>');
    });

    it('defines only the four validated custom extensions as empty no-ops', () => {
        expect(Object.keys(SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS)).toEqual(CUSTOM_EXTENSIONS);
        for (const definition of Object.values(SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS)) {
            expect(definition).toEqual({ extrinsic: {}, payload: {} });
        }
    });
});

describe('Subtensor signing payload ordering', () => {
    const payload: TransactionPayload = {
        address: 'signer',
        blockHash: `0x${'22'.repeat(32)}`,
        blockNumber: '0x01',
        era: '0x1122',
        genesisHash: `0x${'11'.repeat(32)}`,
        method: '0xaabb',
        nonce: '0x05',
        specVersion: '0x01020304',
        tip: '0x02',
        transactionVersion: '0x05060708',
        signedExtensions: [...SUBTENSOR_SIGNED_EXTENSIONS],
        version: 4,
        withSignedTransaction: true,
    };

    it('encodes Extra and AdditionalSigned fields in validated metadata order', () => {
        const data = buildSubtensorSigningData(payload);

        expect(u8aToHex(data.method)).toBe('0xaabb');
        expect(u8aToHex(data.extra)).toBe('0x1122140800');
        expect(u8aToHex(data.signingPayload)).toBe(
            `0xaabb11221408000403020108070605${'11'.repeat(32)}${'22'.repeat(32)}00`
        );
    });

    it('rejects a stale payload list before encoding signer bytes', () => {
        const stale = {
            ...payload,
            signedExtensions: payload.signedExtensions.filter(
                identifier => identifier !== 'CheckShieldedTxValidity'
            ),
        };
        expect(() => buildSubtensorSigningData(stale)).toThrow(
            'expected 13 identifiers, received 12'
        );
    });

    it('rejects a reordered WalletConnect-style payload list', () => {
        const reordered = [...payload.signedExtensions];
        [reordered[9], reordered[10]] = [reordered[10], reordered[9]];
        expect(() => assertSubtensorSignedExtensionIdentifiers(reordered)).toThrow(
            'expected "CheckShieldedTxValidity" at index 9'
        );
    });
});
