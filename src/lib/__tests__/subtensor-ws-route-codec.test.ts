/**
 * The route codec: built once per runtime's metadata — every Send and Swap plan asks for
 * it — built anew when the metadata changes, and refused while the chain is between runtimes.
 */
const mockEncoders = jest.fn();
const mockDecoders = jest.fn();
jest.mock('../subtensor-call-encoder', () => {
    const actual = jest.requireActual('../subtensor-call-encoder');
    return {
        ...actual,
        createSubtensorCallEncoder: (metadata: Uint8Array) => {
            mockEncoders(metadata);
            return actual.createSubtensorCallEncoder(metadata);
        },
    };
});
jest.mock('../subtensor-call-decoder', () => {
    const actual = jest.requireActual('../subtensor-call-decoder');
    return {
        ...actual,
        createSubtensorCallDecoder: (metadata: Uint8Array) => {
            mockDecoders(metadata);
            return actual.createSubtensorCallDecoder(metadata);
        },
    };
});

import { SubtensorWSClient } from '../subtensor-ws-client';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const remark = { moduleName: 'System', callName: 'remark', args: { remark: '0x6869' } };

function instrument(metadataBytes: () => Uint8Array, live = 479) {
    const client = new SubtensorWSClient();
    const internal = client as any;
    internal.verifiedGenesisHash = `0x${'2f'.repeat(32)}`;
    internal.getRuntimeVersion = jest.fn(async () => ({ specVersion: live }));
    internal.ensureMetadataLoaded = jest.fn(async () => ({ metadataBytes: metadataBytes() }));
    return client;
}

describe('the route codec', () => {
    beforeEach(() => jest.clearAllMocks());

    it('is built once for the same metadata, and its calls still read back', async () => {
        const bytes = subtensorMetadata479();
        const client = instrument(() => bytes);
        const first = await client.getRouteCodec(479);
        const second = await client.getRouteCodec(479);
        expect(mockEncoders).toHaveBeenCalledTimes(1);
        expect(mockDecoders).toHaveBeenCalledTimes(1);
        expect(second.encodeHex(remark)).toBe(first.encodeHex(remark));
        expect(second.read(remark)).toMatchObject({ pallet: 'System', call: 'remark' });
    });

    it('is built anew for another network or runtime, and a hit asks the node nothing', async () => {
        const client = instrument(() => subtensorMetadata479());
        const internal = client as any;
        await client.getRouteCodec(479);
        await client.getRouteCodec(479);
        // A hit: no metadata load, no codec built again.
        expect(internal.ensureMetadataLoaded).toHaveBeenCalledTimes(1);
        internal.verifiedGenesisHash = `0x${'9e'.repeat(32)}`;
        await client.getRouteCodec(479);
        expect(mockEncoders).toHaveBeenCalledTimes(2);
    });

    it('is refused while the chain runs another runtime', async () => {
        const client = instrument(() => subtensorMetadata479(), 480);
        await expect(client.getRouteCodec(479)).rejects.toThrow('between two runtimes');
        expect(mockEncoders).not.toHaveBeenCalled();
    });

    it('decodes by a spec just verified, else by the node’s own runtime — never a hint', async () => {
        const client = instrument(() => subtensorMetadata479());
        const internal = client as any;
        const hex = (await client.getRouteCodec(479)).encodeHex(remark);
        internal.getRuntimeVersion.mockClear();
        // A hint that says 479 stands in for nothing here.
        internal.runtimeHint = () => ({ specVersion: 479, transactionVersion: 1 });
        await expect(client.decodeCallHex(hex, 479)).resolves.toMatchObject({ status: 'decoded' });
        expect(internal.getRuntimeVersion).not.toHaveBeenCalled();
        await expect(client.decodeCallHex(hex)).resolves.toMatchObject({ status: 'decoded' });
        await expect(client.readCallHex(hex)).resolves.toMatchObject({ status: 'read' });
        expect(internal.getRuntimeVersion).toHaveBeenCalledTimes(2);
        // The route codec's decoder serves: no second one built from the same metadata.
        expect(mockDecoders).toHaveBeenCalledTimes(1);
    });
});
