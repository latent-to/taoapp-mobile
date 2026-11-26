/**
 * The 30-second price poll keeps the V15 metadata it downloads, so later ticks read it from
 * memory instead of fetching ~0.5 MB again — unless the connection changed under the call.
 */
import { SubtensorWSClient } from '../subtensor-ws-client';
import { subtensorMetadataCache } from '../subtensor-metadata-cache';

jest.mock('../subnet-trade', () => ({
    ...jest.requireActual('../subnet-trade'),
    decodeSubnetAlphaPrices: jest.fn(() => ({ '1': 500_000_000n })),
}));
// The loader's shape check runs the real V15 registry preparation; this test feeds it a
// stand-in hex, so the check itself is covered in subtensor-ws-runtime-metadata.test.ts.
jest.mock('../runtime-api-v15', () => ({
    ...jest.requireActual('../runtime-api-v15'),
    prepareRegistry: jest.fn(),
}));

const FINNEY_GENESIS = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';

function instrument(onPricesCall?: (internal: any) => void) {
    const client = new SubtensorWSClient();
    const internal = client as any;
    internal.verifiedGenesisHash = FINNEY_GENESIS;
    internal.ensureConnected = jest.fn(async () => undefined);
    internal.getRuntimeVersion = jest.fn(async () => ({ specVersion: 470, transactionVersion: 1 }));
    internal.call = jest.fn(async (method: string, params: unknown[]) => {
        if (method === 'chain_getBlockHash') return `0x${'11'.repeat(32)}`;
        if (method === 'state_call' && params[0] === 'Metadata_metadata_at_version') {
            return '0x0f';
        }
        if (method === 'state_call') {
            onPricesCall?.(internal);
            return '0x01';
        }
        throw new Error(`unexpected ${method}`);
    });
    return { client, internal };
}

const metadataFetches = (internal: any) =>
    internal.call.mock.calls.filter(
        ([method, params]: [string, unknown[]]) =>
            method === 'state_call' && params[0] === 'Metadata_metadata_at_version'
    ).length;

describe('Subtensor price poll metadata', () => {
    afterEach(() => jest.restoreAllMocks());

    it('downloads V15 once; every later tick reads it from memory', async () => {
        const { client, internal } = instrument();
        let disk: string | null = null;
        const load = jest
            .spyOn(subtensorMetadataCache, 'load')
            .mockImplementation(async () => disk);
        const save = jest
            .spyOn(subtensorMetadataCache, 'save')
            .mockImplementation(async (_identity, hex) => {
                disk = hex;
            });

        await expect(client.getAlphaPrices()).resolves.toEqual({ '1': 500_000_000n });
        await client.getAlphaPrices();
        await client.getAlphaPrices();

        expect(save).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledWith(
            expect.objectContaining({ specVersion: 470, artifact: 'runtime-api-v15' }),
            '0x0f'
        );
        expect(metadataFetches(internal)).toBe(1);
        // The shared loader keeps what it downloaded: later ticks never go back to disk.
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('keeps the artifact even when the connection changed under the call', async () => {
        const { client, internal } = instrument(inner => {
            inner.connectionGeneration += 1;
        });
        jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        const save = jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue();

        await client.getAlphaPrices();

        // The artifact belongs to the runtime, not to the socket: one download, one save,
        // and the next tick reads it from memory whatever happened to the connection.
        expect(save).toHaveBeenCalledTimes(1);
        expect(metadataFetches(internal)).toBe(1);
    });
});
