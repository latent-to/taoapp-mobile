import { TypeRegistry } from '@polkadot/types';
import { decodeRuntimeApiResult } from '../runtime-api-v15';
import { decodeSubnetMetadataRuntimeResult } from '../subnet-metadata';
import {
    SUBNET_METADATA_V15_DRIFTED_OUTPUT_HEX,
    SUBNET_METADATA_V15_OPAQUE_HEX,
    SUBNET_METADATA_V15_RESULT_HEX,
} from './fixtures/subnet-metadata-v15';

const metadataDecodes = (spy: jest.SpyInstance) =>
    spy.mock.calls.filter(([type]) => type === 'Metadata').length;

describe('shared V15 runtime API registry', () => {
    afterEach(() => jest.restoreAllMocks());

    it('decodes one metadata blob once for every reader, and again only for another blob', () => {
        const createType = jest.spyOn(TypeRegistry.prototype, 'createType');

        decodeSubnetMetadataRuntimeResult(
            SUBNET_METADATA_V15_OPAQUE_HEX,
            SUBNET_METADATA_V15_RESULT_HEX
        );
        decodeRuntimeApiResult(
            SUBNET_METADATA_V15_OPAQUE_HEX,
            'SubnetInfoRuntimeApi',
            'get_all_dynamic_info',
            SUBNET_METADATA_V15_RESULT_HEX
        );
        expect(metadataDecodes(createType)).toBe(1);

        expect(() =>
            decodeSubnetMetadataRuntimeResult(
                SUBNET_METADATA_V15_DRIFTED_OUTPUT_HEX,
                SUBNET_METADATA_V15_RESULT_HEX
            )
        ).toThrow();
        expect(metadataDecodes(createType)).toBe(2);
    });

    it('refuses, when strict, an answer that is not exactly its own encoding', () => {
        const decode = (hex: string, strict: boolean) =>
            decodeRuntimeApiResult(
                SUBNET_METADATA_V15_OPAQUE_HEX,
                'SubnetInfoRuntimeApi',
                'get_all_dynamic_info',
                hex,
                0,
                strict
            );
        const trailing = `${SUBNET_METADATA_V15_RESULT_HEX}00`;
        expect(decode(SUBNET_METADATA_V15_RESULT_HEX, true)).toEqual(
            decode(SUBNET_METADATA_V15_RESULT_HEX, false)
        );
        // Lenient readers keep reading what they read before.
        expect(() => decode(trailing, false)).not.toThrow();
        expect(() => decode(trailing, true)).toThrow("Decoded input doesn't match input");
    });
});
