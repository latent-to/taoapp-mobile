import {
    DEFAULT_CUSTOM_RPC_ENDPOINT,
    createCustomNetworkProfile,
    deriveCustomDirectCapabilities,
    isKnownFinneyCustomNetwork,
    validateCustomRpcEndpoint,
} from '../custom-rpc';
import { getCustomDirectOperationUnavailableMessage } from '@/src/backendless/wording';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { SubtensorWSClient } from '../subtensor-ws-client';
import { blake2AsU8a, xxhashAsU8a } from '@polkadot/util-crypto';
import { u8aConcat, u8aToHex } from '@polkadot/util';

const DIFFERENT_GENESIS = `0x${'11'.repeat(32)}`;
const EMPTY_ACCOUNT_ID = new Uint8Array(32);
const ACCOUNT_STORAGE_KEY = u8aToHex(
    u8aConcat(
        xxhashAsU8a('System', 128),
        xxhashAsU8a('Account', 128),
        blake2AsU8a(EMPTY_ACCOUNT_ID, 128),
        EMPTY_ACCOUNT_ID
    )
);

describe('ephemeral Custom RPC', () => {
    it('uses the localhost field default and validates canonical ws/wss endpoints', () => {
        expect(DEFAULT_CUSTOM_RPC_ENDPOINT).toBe('ws://127.0.0.1:9944');
        for (const endpoint of [
            DEFAULT_CUSTOM_RPC_ENDPOINT,
            'ws://localhost',
            'wss://node.example.com:443',
            'wss://[::1]:9944/ws',
        ]) {
            expect(validateCustomRpcEndpoint(endpoint)).toEqual({ ok: true, endpoint });
        }
    });

    it.each([
        '',
        ' ws://127.0.0.1:9944',
        'http://127.0.0.1:9944',
        'ws://',
        'ws://user:password@localhost:9944',
        'ws://localhost:70000',
        'ws://localhost:9944/#fragment',
        `ws://example.com/${'a'.repeat(2048)}`,
    ])('rejects malformed, unsafe or oversized endpoint %p', endpoint => {
        expect(validateCustomRpcEndpoint(endpoint)).toMatchObject({ ok: false });
    });

    it('derives direct-operation capabilities only from successful Bittensor probes', () => {
        expect(
            deriveCustomDirectCapabilities({
                signingMetadata: true,
                subtensorPallet: true,
                subnetInfoRuntimeApi: true,
                discoverRuntimeApis: true,
                walletReadApis: true,
                transferCall: true,
                stakeCalls: true,
                tradeRuntimeApis: false,
                proxyFilterRuntimeApi: true,
            })
        ).toEqual({
            account: true,
            receive: true,
            send: true,
            stake: true,
            trade: false,
            shield: true,
            proxyFilters: true,
        });
        expect(() =>
            deriveCustomDirectCapabilities({
                signingMetadata: true,
                subtensorPallet: false,
                subnetInfoRuntimeApi: true,
                discoverRuntimeApis: true,
                walletReadApis: true,
                transferCall: true,
                stakeCalls: false,
                tradeRuntimeApis: false,
                proxyFilterRuntimeApi: true,
            })
        ).toThrow('not a compatible Bittensor/Subtensor runtime');
    });

    it('keeps a node without proxy filters usable, with only signing through proxies off', () => {
        expect(
            deriveCustomDirectCapabilities({
                signingMetadata: true,
                subtensorPallet: true,
                subnetInfoRuntimeApi: true,
                discoverRuntimeApis: true,
                walletReadApis: true,
                transferCall: true,
                stakeCalls: true,
                tradeRuntimeApis: true,
                proxyFilterRuntimeApi: false,
            })
        ).toEqual({
            account: true,
            receive: true,
            send: true,
            stake: true,
            trade: true,
            shield: true,
            proxyFilters: false,
        });
    });

    it('offers current Subtensor Shield without looking it up in the filtered call index', async () => {
        const client = new SubtensorWSClient({
            endpoints: [DEFAULT_CUSTOM_RPC_ENDPOINT],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.ensureConnected = jest.fn(async () => undefined);
        internal.getCallIndices = jest.fn(
            async () =>
                new Map(
                    [
                        'Balances.transfer_keep_alive',
                        'SubtensorModule.add_stake',
                        'SubtensorModule.remove_stake',
                        'SubtensorModule.add_stake_limit',
                        'SubtensorModule.remove_stake_limit',
                        'Utility.batch',
                    ].map(name => [name, { palletIndex: 1, callIndex: 1 }])
                )
        );
        internal.getAllDynamicInfo = jest.fn(async () => new Map([[0, { netuid: 0 }]]));
        internal.getSubnetTradeItems = jest.fn(async () => [{ netuid: 0 }]);
        internal.probeCustomWalletReadsStrict = jest.fn(async () => undefined);
        internal.call = jest.fn(async (method: string) =>
            method === 'state_getRuntimeVersion'
                ? { apis: [['0xc0de4984d112f3b4', 1]] }
                : '0x0100000000000000'
        );

        await expect(client.probeCustomRuntimeCapabilities()).resolves.toEqual({
            account: true,
            receive: true,
            send: true,
            stake: true,
            trade: true,
            shield: true,
            proxyFilters: true,
        });
        expect(
            internal.call.mock.calls
                .filter(([method]: [string]) => method === 'state_call')
                .map(([, params]: [string, string[]]) => params[0])
        ).toEqual([
            'SwapRuntimeApi_sim_swap_alpha_for_tao',
            'SwapRuntimeApi_sim_swap_tao_for_alpha',
        ]);
        expect(internal.getSubnetTradeItems).toHaveBeenCalledTimes(1);
        expect(internal.probeCustomWalletReadsStrict).toHaveBeenCalledTimes(1);
    });

    it('proves Discover reads independently of stake call support', async () => {
        const client = new SubtensorWSClient({
            endpoints: [DEFAULT_CUSTOM_RPC_ENDPOINT],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.ensureConnected = jest.fn(async () => undefined);
        internal.getCallIndices = jest.fn(
            async () =>
                new Map([
                    ['SubtensorModule.some_read_only_marker', { palletIndex: 1, callIndex: 1 }],
                ])
        );
        internal.getAllDynamicInfo = jest.fn(async () => new Map([[1, { netuid: 1 }]]));
        internal.getSubnetTradeItems = jest.fn(async () => [{ netuid: 1, price: 1 }]);
        internal.probeCustomWalletReadsStrict = jest.fn(async () => undefined);
        internal.call = jest.fn();

        await expect(client.probeCustomRuntimeCapabilities()).resolves.toEqual({
            account: true,
            receive: true,
            send: false,
            stake: false,
            trade: false,
            // Shield is part of the supported runtime, independent of the filtered call map.
            shield: true,
            // The runtime version read gave no API list: proven absent, the node still usable.
            proxyFilters: false,
        });
        expect(internal.getSubnetTradeItems).toHaveBeenCalledTimes(1);
        // No swap simulation without the stake calls; only the runtime's API list was read.
        expect(internal.call.mock.calls.map(([method]: [string]) => method)).toEqual([
            'state_getRuntimeVersion',
        ]);
    });

    it('rejects a candidate when the current-price Discover read fails', async () => {
        const client = new SubtensorWSClient({
            endpoints: [DEFAULT_CUSTOM_RPC_ENDPOINT],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.ensureConnected = jest.fn(async () => undefined);
        internal.getCallIndices = jest.fn(
            async () =>
                new Map([
                    ['SubtensorModule.some_read_only_marker', { palletIndex: 1, callIndex: 1 }],
                ])
        );
        internal.getAllDynamicInfo = jest.fn(async () => new Map([[1, { netuid: 1 }]]));
        internal.getSubnetTradeItems = jest.fn(async () => {
            throw new Error('SwapRuntimeApi_current_alpha_price_all unavailable');
        });
        internal.probeCustomWalletReadsStrict = jest.fn(async () => undefined);

        await expect(client.probeCustomRuntimeCapabilities()).rejects.toThrow(
            'not a compatible Bittensor/Subtensor runtime'
        );
        expect(internal.getSubnetTradeItems).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['missing StakeInfo runtime data', '0x', `0x${'00'.repeat(56)}`],
        ['malformed System.Account storage', '0x00', '0x00'],
        ['missing System.Account storage', '0x00', null],
    ])(
        'rejects a candidate with %s instead of accepting false wallet data',
        async (_name, stakeResult, accountStorage) => {
            const client = new SubtensorWSClient({
                endpoints: [DEFAULT_CUSTOM_RPC_ENDPOINT],
                expectedGenesisHash: null,
                metadataPersistence: 'memory-only',
                redactEndpointLogs: true,
            });
            const internal = client as any;
            internal.ensureConnected = jest.fn(async () => undefined);
            internal.getCallIndices = jest.fn(
                async () =>
                    new Map([
                        ['SubtensorModule.some_read_only_marker', { palletIndex: 1, callIndex: 1 }],
                    ])
            );
            internal.getAllDynamicInfo = jest.fn(async () => new Map([[1, { netuid: 1 }]]));
            internal.getSubnetTradeItems = jest.fn(async () => [{ netuid: 1, price: 1 }]);
            internal.call = jest.fn(async (method: string, params: unknown[]) => {
                if (method === 'state_getKeysPaged') return [ACCOUNT_STORAGE_KEY];
                if (method === 'state_getStorage') return accountStorage;
                if (params[0] === 'StakeInfoRuntimeApi_get_stake_info_for_coldkey') {
                    return stakeResult;
                }
                throw new Error(`Unexpected RPC ${method}`);
            });

            await expect(client.probeCustomRuntimeCapabilities()).rejects.toThrow(
                'not a compatible Bittensor/Subtensor runtime'
            );
        }
    );

    it('strictly proves the exact StakeInfo and System.Account wallet read path', async () => {
        const client = new SubtensorWSClient({
            endpoints: [DEFAULT_CUSTOM_RPC_ENDPOINT],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.call = jest.fn(async (method: string, params: unknown[]) => {
            if (method === 'state_getKeysPaged') return [ACCOUNT_STORAGE_KEY];
            if (method === 'state_getStorage') return `0x${'00'.repeat(56)}`;
            if (params[0] === 'StakeInfoRuntimeApi_get_stake_info_for_coldkey') return '0x00';
            throw new Error(`Unexpected RPC ${method}`);
        });

        await expect(internal.probeCustomWalletReadsStrict()).resolves.toBeUndefined();
        expect(internal.call.mock.calls).toEqual([
            ['state_getKeysPaged', [expect.any(String), 1]],
            ['state_getStorage', [ACCOUNT_STORAGE_KEY]],
            [
                'state_call',
                ['StakeInfoRuntimeApi_get_stake_info_for_coldkey', `0x${'00'.repeat(32)}`],
            ],
            // The stake read prewarms InitialMinStake for the display dust rule; the mock
            // rejects the runtime-version read, so the constant simply stays unknown.
            ['state_getRuntimeVersion', []],
        ]);
    });

    it('builds an isolated memory-only profile with all service capabilities disabled', () => {
        const profile = createCustomNetworkProfile({
            sessionId: 'session-a',
            endpoint: DEFAULT_CUSTOM_RPC_ENDPOINT,
            verifiedGenesisHash: DIFFERENT_GENESIS,
            generation: 4,
            direct: {
                account: true,
                receive: true,
                send: true,
                stake: false,
                trade: false,
                shield: true,
                proxyFilters: true,
            },
        });

        expect(profile).toMatchObject({
            id: 'custom',
            kind: 'custom',
            expectedGenesisHash: DIFFERENT_GENESIS,
            rpcEndpoints: [{ url: DEFAULT_CUSTOM_RPC_ENDPOINT }],
            customSession: {
                sessionId: 'session-a',
                endpoint: DEFAULT_CUSTOM_RPC_ENDPOINT,
                verifiedGenesisHash: DIFFERENT_GENESIS,
                generation: 4,
            },
            capabilities: {
                api: false,
                mcp: false,
                push: false,
                taoUsd: false,
                backendAnalytics: false,
                backendTransactions: false,
                directChainTransactions: true,
                directSend: true,
                directStake: false,
                directTrade: false,
                directShield: true,
            },
        });
        expect(profile.persistence).toBe('memory-only');
    });

    describe('a node proven to be a known network', () => {
        const direct = {
            account: true,
            receive: true,
            send: true,
            stake: false,
            trade: false,
            shield: true,
            proxyFilters: true,
        };
        const nodeOn = (network: 'finney' | 'testnet', proven: boolean) =>
            createCustomNetworkProfile({
                sessionId: `session-${network}`,
                endpoint: DEFAULT_CUSTOM_RPC_ENDPOINT,
                verifiedGenesisHash: TAO_NETWORK_PROFILES[network].expectedGenesisHash,
                generation: 5,
                direct,
                provenAs: proven ? network : null,
            });

        it('takes that network’s services and relay, with the node’s own direct calls', () => {
            const node = nodeOn('finney', true);
            const finney = TAO_NETWORK_PROFILES.finney;
            expect(node.customSession?.provenAs).toBe('finney');
            expect(node.apiBaseUrl).toBe(finney.apiBaseUrl);
            expect(node.mcpServerUrl).toBe(finney.mcpServerUrl);
            expect(node.relay).toEqual(finney.relay);
            expect(node.capabilities).toMatchObject({
                api: true,
                mcp: true,
                dappConnect: true,
                push: true,
                taoUsd: true,
                backendAnalytics: true,
                backendTransactions: true,
                directSend: true,
                directStake: false,
                directTrade: false,
            });
            expect(nodeOn('testnet', true).capabilities).toMatchObject(
                Object.fromEntries(
                    (['api', 'mcp', 'push', 'taoUsd', 'dappConnect'] as const).map(flag => [
                        flag,
                        TAO_NETWORK_PROFILES.testnet.capabilities[flag],
                    ])
                )
            );
        });

        it('reads live from the node and history from the network’s archives, then the node', () => {
            const finney = TAO_NETWORK_PROFILES.finney;
            const endpoints = nodeOn('finney', true).rpcEndpoints;
            expect(endpoints[0]).toEqual({
                id: 'custom-session',
                url: DEFAULT_CUSTOM_RPC_ENDPOINT,
                roles: ['live'],
            });
            expect(endpoints.slice(1, -1).map(endpoint => endpoint.url)).toEqual(
                finney.rpcEndpoints
                    .filter(endpoint => endpoint.roles.includes('historical'))
                    .map(endpoint => endpoint.url)
            );
            expect(endpoints.at(-1)).toEqual({
                id: 'custom-session-history',
                url: DEFAULT_CUSTOM_RPC_ENDPOINT,
                roles: ['historical'],
            });
        });

        it('leaves an unproven node on Finney’s chain no site, service or relay', () => {
            const node = nodeOn('finney', false);
            expect(node.customSession?.provenAs).toBeNull();
            expect(node.capabilities.dappConnect).toBe(false);
            expect(node.capabilities.api).toBe(false);
            expect(node.relay).toBeNull();
            // Testnet's genesis too: a node is a network's to sign for only once proven
            // (2026-10-30, replacing 2026-10-21); a chain of its own keeps its sites.
            expect(nodeOn('testnet', false).capabilities.dappConnect).toBe(false);
            const ownChain = createCustomNetworkProfile({
                sessionId: 'session-own',
                endpoint: DEFAULT_CUSTOM_RPC_ENDPOINT,
                verifiedGenesisHash: `0x${'ab'.repeat(32)}`,
                generation: 5,
                direct,
                provenAs: null,
            });
            expect(ownChain.capabilities.dappConnect).toBe(true);
        });
    });

    it('warns only when the discovered custom genesis is the known Finney genesis', () => {
        const customFinney = createCustomNetworkProfile({
            sessionId: 'session-finney',
            endpoint: DEFAULT_CUSTOM_RPC_ENDPOINT,
            verifiedGenesisHash: TAO_NETWORK_PROFILES.finney.expectedGenesisHash.toUpperCase(),
            generation: 2,
            direct: {
                account: true,
                receive: true,
                send: true,
                stake: true,
                trade: true,
                shield: true,
                proxyFilters: true,
            },
        });
        const local = createCustomNetworkProfile({
            sessionId: 'session-local',
            endpoint: DEFAULT_CUSTOM_RPC_ENDPOINT,
            verifiedGenesisHash: DIFFERENT_GENESIS,
            generation: 3,
            direct: {
                account: true,
                receive: true,
                send: true,
                stake: true,
                trade: true,
                shield: true,
                proxyFilters: true,
            },
        });
        expect(isKnownFinneyCustomNetwork(customFinney)).toBe(true);
        expect(isKnownFinneyCustomNetwork(local)).toBe(false);
    });

    it('returns precise Custom Network messages for unavailable direct operations', () => {
        expect(getCustomDirectOperationUnavailableMessage('send')).toBe(
            'Send is unavailable: this Custom Network runtime does not expose a supported Balances transfer call.'
        );
        expect(getCustomDirectOperationUnavailableMessage('trade')).toContain(
            'Buy and Sell are unavailable'
        );
    });
});
