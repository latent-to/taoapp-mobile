jest.mock('@react-native-async-storage/async-storage', () => ({
    default: {
        getItem: jest.fn(),
        setItem: jest.fn(),
    },
    __esModule: true,
}));

// The loader's shape check runs the real V15 registry preparation; these tests feed it
// stand-in hexes, so the check itself is covered in subtensor-ws-runtime-metadata.test.ts.
jest.mock('../runtime-api-v15', () => ({
    ...jest.requireActual('../runtime-api-v15'),
    prepareRegistry: jest.fn(),
}));

jest.mock('../subnet-metadata', () => {
    const actual = jest.requireActual('../subnet-metadata');
    return {
        ...actual,
        decodeSubnetMetadataRuntimeResult: jest.fn(),
    };
});
jest.mock('../subnet-trade', () => ({
    decodeSubnetTradeRuntimeResults: jest.fn(() => [
        { netuid: 0, subnetName: 'Root', tokenSymbol: 'TAO', price: 1, alphaLiquidity: 0 },
    ]),
}));

import {
    decodeSubnetMetadataRuntimeResult,
    SubnetMetadataLaunchClient,
    type SubnetMetadataSnapshot,
} from '../subnet-metadata';
import { SubtensorWSClient } from '../subtensor-ws-client';
import { subtensorMetadataCache } from '../subtensor-metadata-cache';
import { decodeSubnetTradeRuntimeResults } from '../subnet-trade';

const decodeMock = decodeSubnetMetadataRuntimeResult as jest.MockedFunction<
    typeof decodeSubnetMetadataRuntimeResult
>;

const decodedSnapshot = (): SubnetMetadataSnapshot =>
    new Map([[1, { netuid: 1, logoUrl: 'https://example.com/one.png' }]]);

describe('Subtensor bulk subnet metadata runtime client', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        decodeMock.mockReturnValue(decodedSnapshot());
    });

    it('loads dynamic trade data and prices from the same explicit block', async () => {
        const client = new SubtensorWSClient();
        const internal = client as any;
        internal.ensureConnected = jest.fn(async () => undefined);
        internal.verifiedGenesisHash =
            '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
        internal.connectionGeneration = 1;
        internal.getRuntimeVersion = jest.fn(async () => ({
            specVersion: 447,
            transactionVersion: 1,
        }));
        internal.call = jest.fn(async (method: string, params: unknown[]) => {
            if (method === 'chain_getBlockHash') return '0xhead';
            if (params[0] === 'Metadata_metadata_at_version') return '0xmetadata';
            if (params[0] === 'SubnetInfoRuntimeApi_get_all_dynamic_info') return '0xdynamic';
            return '0xprices';
        });
        const load = jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        const save = jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue(undefined);
        try {
            await expect(client.getSubnetTradeItems()).resolves.toHaveLength(1);
            expect(internal.call).toHaveBeenCalledWith('state_call', [
                'SubnetInfoRuntimeApi_get_all_dynamic_info',
                '0x',
                '0xhead',
            ]);
            expect(internal.call).toHaveBeenCalledWith('state_call', [
                'SwapRuntimeApi_current_alpha_price_all',
                '0x',
                '0xhead',
            ]);
            expect(decodeSubnetTradeRuntimeResults).toHaveBeenCalledWith(
                '0xmetadata',
                '0xdynamic',
                '0xprices'
            );
        } finally {
            load.mockRestore();
            save.mockRestore();
        }
    });

    it('keeps custom V15 metadata in memory without persistent cache access', async () => {
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.ensureConnected = jest.fn(async () => undefined);
        internal.verifiedGenesisHash = `0x${'11'.repeat(32)}`;
        internal.connectionGeneration = 1;
        internal.getRuntimeVersion = jest.fn(async () => ({
            specVersion: 447,
            transactionVersion: 1,
        }));
        internal.call = jest.fn(async (method: string, params: unknown[]) => {
            if (method === 'chain_getBlockHash') return '0xhead';
            return params[0] === 'Metadata_metadata_at_version' ? '0xmetadata' : '0xresult';
        });
        const load = jest.spyOn(subtensorMetadataCache, 'load');
        const save = jest.spyOn(subtensorMetadataCache, 'save');

        try {
            await expect(client.getAllDynamicInfo()).resolves.toEqual(decodedSnapshot());
            expect(load).not.toHaveBeenCalled();
            expect(save).not.toHaveBeenCalled();
        } finally {
            load.mockRestore();
            save.mockRestore();
        }
    });

    it('issues exactly one bulk state_call for a launch and no per-subnet logo calls', async () => {
        const client = new SubtensorWSClient();
        const call = jest.fn(async (rpcMethod: string, params: unknown[]) => {
            if (rpcMethod === 'chain_getBlockHash') return '0xhead';
            expect(rpcMethod).toBe('state_call');
            return params[0] === 'Metadata_metadata_at_version' ? '0xmetadata' : '0xresult';
        });
        const internal = client as any;
        internal.call = call;
        internal.ensureConnected = jest.fn(async () => undefined);
        internal.verifiedGenesisHash =
            '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
        internal.connectionGeneration = 1;
        internal.getRuntimeVersion = jest.fn(async () => ({
            specVersion: 447,
            transactionVersion: 1,
        }));
        const save = jest.fn(async () => undefined);
        const launchClient = new SubnetMetadataLaunchClient(() => client.getAllDynamicInfo(), {
            load: jest.fn(async () => null),
            save,
        });
        const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);

        try {
            const [first, second] = await Promise.all([
                launchClient.refreshForLaunch(new Map()),
                launchClient.refreshForLaunch(new Map()),
            ]);
            const third = await launchClient.refreshForLaunch(new Map());

            expect(first.snapshot).toEqual(decodedSnapshot());
            expect(second.snapshot).toEqual(decodedSnapshot());
            expect(third.snapshot).toEqual(decodedSnapshot());

            const stateCallMethods = call.mock.calls
                .filter(([method]) => method === 'state_call')
                .map(([, params]) => params[0]);
            // The shared loader reads disk before fetching, so the bulk frame may go
            // out first; what matters is one frame of each kind, not their order.
            expect(stateCallMethods.slice().sort()).toEqual([
                'Metadata_metadata_at_version',
                'SubnetInfoRuntimeApi_get_all_dynamic_info',
            ]);
            expect(
                stateCallMethods.filter(
                    method => method === 'SubnetInfoRuntimeApi_get_all_dynamic_info'
                )
            ).toHaveLength(1);
            expect(stateCallMethods).not.toContain('SubnetInfoRuntimeApi_get_subnet_info_v2');
            expect(call).toHaveBeenCalledWith(
                'state_call',
                ['Metadata_metadata_at_version', '0x0f000000', '0xhead'],
                120_000
            );
            expect(call).toHaveBeenCalledWith('state_call', [
                'SubnetInfoRuntimeApi_get_all_dynamic_info',
                '0x',
                '0xhead',
            ]);
            expect(decodeMock).toHaveBeenCalledTimes(1);
            expect(decodeMock).toHaveBeenCalledWith('0xmetadata', '0xresult');
            expect(save).toHaveBeenCalledTimes(1);
            expect(log).toHaveBeenCalledTimes(1);
            expect(log).toHaveBeenCalledWith(
                '[SubtensorWS] state_call SubnetInfoRuntimeApi_get_all_dynamic_info'
            );
        } finally {
            log.mockRestore();
        }
    });

    it('rejects an empty bulk response before decoding it', async () => {
        const client = new SubtensorWSClient();
        const call = jest.fn(async (_rpcMethod: string, params: unknown[]) =>
            _rpcMethod === 'chain_getBlockHash'
                ? '0xhead'
                : params[0] === 'Metadata_metadata_at_version'
                  ? '0xmetadata'
                  : '0x'
        );
        const internal = client as any;
        internal.call = call;
        internal.ensureConnected = jest.fn(async () => undefined);
        internal.verifiedGenesisHash =
            '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
        internal.connectionGeneration = 1;
        internal.getRuntimeVersion = jest.fn(async () => ({
            specVersion: 447,
            transactionVersion: 1,
        }));
        const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);

        try {
            await expect(client.getAllDynamicInfo()).rejects.toThrow(
                'bulk subnet metadata runtime API returned no data'
            );
            expect(decodeMock).not.toHaveBeenCalled();
        } finally {
            log.mockRestore();
        }
    });

    it('retries one V15 runtime race and fails after a second race', async () => {
        const setup = (versions: number[]) => {
            const client = new SubtensorWSClient();
            const internal = client as any;
            internal.ensureConnected = jest.fn(async () => undefined);
            internal.verifiedGenesisHash =
                '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
            internal.connectionGeneration = 1;
            internal.getRuntimeVersion = jest.fn(async () => ({
                specVersion: versions.shift()!,
                transactionVersion: 1,
            }));
            internal.call = jest.fn(async (method: string, params: unknown[]) => {
                if (method === 'chain_getBlockHash') return '0xhead';
                return params[0] === 'Metadata_metadata_at_version' ? '0xmetadata' : '0xresult';
            });
            return { client, internal };
        };

        const retried = setup([447, 448, 447, 447, 447]);
        await expect(retried.client.getAllDynamicInfo()).resolves.toEqual(decodedSnapshot());
        // The artifact survived the race in the shared loader: the retry re-reads the
        // chain, not the 824 KB download.
        expect(
            retried.internal.call.mock.calls.filter(
                ([method, params]: [string, unknown[]]) =>
                    method === 'state_call' && params[0] === 'Metadata_metadata_at_version'
            )
        ).toHaveLength(1);

        const failed = setup([447, 448, 447, 448]);
        await expect(failed.client.getAllDynamicInfo()).rejects.toThrow(
            'runtime changed while loading V15 metadata'
        );
        expect(decodeMock).toHaveBeenCalledTimes(1);
    });

    it('keeps the saved artifact when the connection changes during the save', async () => {
        const client = new SubtensorWSClient();
        const internal = client as any;
        internal.ensureConnected = jest.fn(async () => undefined);
        internal.verifiedGenesisHash =
            '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
        internal.connectionGeneration = 1;
        internal.getRuntimeVersion = jest.fn(async () => ({
            specVersion: 447,
            transactionVersion: 1,
        }));
        internal.call = jest.fn(async (method: string, params: unknown[]) => {
            if (method === 'chain_getBlockHash') return '0xhead';
            return params[0] === 'Metadata_metadata_at_version' ? '0xmetadata' : '0xresult';
        });
        const load = jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        const save = jest.spyOn(subtensorMetadataCache, 'save').mockImplementation(async () => {
            await Promise.resolve();
            internal.connectionGeneration += 1;
        });

        try {
            // The artifact belongs to the runtime, not to the socket: the save stands,
            // and the retry reads the chain again without a second download.
            await expect(client.getAllDynamicInfo()).resolves.toEqual(decodedSnapshot());
            expect(save).toHaveBeenCalledTimes(1);
            expect(
                internal.call.mock.calls.filter(
                    ([method, params]: [string, unknown[]]) =>
                        method === 'state_call' && params[0] === 'Metadata_metadata_at_version'
                )
            ).toHaveLength(1);
        } finally {
            load.mockRestore();
            save.mockRestore();
        }
    });
});
