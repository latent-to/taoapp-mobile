import {
    getTaoNetworkProfile,
    isCarriedGenesis,
    isFinneyGenesis,
    knownNetworkOfGenesis,
    TAO_NETWORK_PROFILES,
} from '@/src/config/tao-network';
import {
    createNetworkSelectionEnvelope,
    hydrateNetworkSelection,
    persistNetworkSelection,
    resolveNetworkSelection,
} from '../network-selection';
import { createCustomNetworkProfile } from '../custom-rpc';
import {
    getActiveSubtensorClient,
    getActiveSubtensorClientState,
    initializeActiveSubtensorClient,
} from '../subtensor-client-owner';
import { prefetchSubtensorErrors } from '../subtensor-dispatch-errors';
import { shouldStartNetworkBootstrap } from '../network-boundaries';
import { offers } from '@/src/backendless/features';
import { ENV } from '@/src/config/env';
import { SubtensorWSClient } from '../subtensor-ws-client';

jest.mock('../tao-api-service', () => ({
    fetchSubtensorErrors: jest.fn(),
}));

const { fetchSubtensorErrors } = jest.requireMock('../tao-api-service') as {
    fetchSubtensorErrors: jest.Mock;
};

describe('TAO network profiles', () => {
    it('uses the authoritative Finney and Testnet identities', () => {
        expect(TAO_NETWORK_PROFILES.finney).toMatchObject({
            expectedGenesisHash:
                '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03',
            caip2: 'polkadot:2f0555cc76fc2840a25a6ea3b9637146',
            ss58Prefix: 42,
        });
        expect(TAO_NETWORK_PROFILES.testnet).toMatchObject({
            expectedGenesisHash:
                '0x8f9cf856bf558a14440e75569c9e58594757048d7b3a84b5d25f6bd978263105',
            caip2: 'polkadot:8f9cf856bf558a14440e75569c9e5859',
            ss58Prefix: 42,
            rpcEndpoints: [expect.objectContaining({ url: 'wss://test.finney.opentensor.ai:443' })],
        });
    });

    it('tells Finney’s chain by its genesis, in either case, and nothing else', () => {
        const finney = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
        expect(isFinneyGenesis(finney)).toBe(true);
        expect(isFinneyGenesis(finney.toUpperCase().replace('0X', '0x'))).toBe(true);
        expect(isFinneyGenesis(TAO_NETWORK_PROFILES.testnet.expectedGenesisHash)).toBe(false);
        expect(isFinneyGenesis(`0x${'23'.repeat(32)}`)).toBe(false);
    });

    it('names the known network of a genesis, in either case, and none for another chain', () => {
        const finney = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
        expect(knownNetworkOfGenesis(finney.toUpperCase().replace('0X', '0x'))).toBe('finney');
        expect(knownNetworkOfGenesis(TAO_NETWORK_PROFILES.testnet.expectedGenesisHash)).toBe(
            'testnet'
        );
        expect(knownNetworkOfGenesis(`0x${'23'.repeat(32)}`)).toBeNull();
    });

    it('makes Testnet backend-only capabilities and URLs unavailable', () => {
        const testnet = TAO_NETWORK_PROFILES.testnet;
        expect(testnet.apiBaseUrl).toBeNull();
        expect(testnet.mcpServerUrl).toBeNull();
        expect(testnet.capabilities).toMatchObject({
            api: false,
            mcp: false,
            push: false,
            // The USD price feed is chain-independent; Testnet keeps it on.
            taoUsd: true,
            backendAnalytics: false,
            backendTransactions: false,
            directChainTransactions: true,
        });
    });

    it('uses the current build environment URLs only for Finney services', () => {
        expect(TAO_NETWORK_PROFILES.finney.apiBaseUrl).toBe(ENV.API_BASE_URL);
        expect(TAO_NETWORK_PROFILES.finney.mcpServerUrl).toBe(ENV.MCP_SERVER_URL);
        expect(TAO_NETWORK_PROFILES.testnet.apiBaseUrl).toBeNull();
        expect(TAO_NETWORK_PROFILES.testnet.mcpServerUrl).toBeNull();
    });
});

describe('network selection hydration', () => {
    const finney = getTaoNetworkProfile('finney');
    const testnet = getTaoNetworkProfile('testnet');

    it('accepts a saved selection only when its current identity contract matches', () => {
        expect(
            resolveNetworkSelection(JSON.stringify(createNetworkSelectionEnvelope(testnet)), finney)
        ).toBe(testnet);
    });

    it.each([
        '{',
        JSON.stringify({ ...createNetworkSelectionEnvelope(testnet), networkId: 'unknown' }),
        JSON.stringify({ ...createNetworkSelectionEnvelope(testnet), profileRevision: 2 }),
        JSON.stringify({
            ...createNetworkSelectionEnvelope(testnet),
            expectedGenesisHash: finney.expectedGenesisHash,
        }),
    ])('falls back to the build default for invalid or stale record %p', raw => {
        expect(resolveNetworkSelection(raw, finney)).toBe(finney);
    });

    it('falls back to the build default when storage is unavailable', async () => {
        await expect(
            hydrateNetworkSelection(finney, {
                getItem: async () => {
                    throw new Error('offline storage');
                },
                setItem: async () => undefined,
            })
        ).resolves.toBe(finney);
    });

    it('uses the build default when no runtime selection is saved', () => {
        expect(resolveNetworkSelection(null, finney)).toBe(finney);
    });

    it('rejects a custom selection before any persistence call', async () => {
        const setItem = jest.fn(async () => undefined);
        const custom = createCustomNetworkProfile({
            sessionId: 'session-memory',
            endpoint: 'ws://127.0.0.1:9944',
            verifiedGenesisHash: `0x${'11'.repeat(32)}`,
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
        await expect(
            persistNetworkSelection(custom, { getItem: async () => null, setItem })
        ).rejects.toThrow('memory-only');
        expect(setItem).not.toHaveBeenCalled();
        expect(() => createNetworkSelectionEnvelope(custom)).toThrow('memory-only');
    });
});

describe('selected Subtensor client bootstrap', () => {
    it('constructs the Testnet client only after selection and never points it at Finney', () => {
        expect(() => getActiveSubtensorClient()).toThrow('before network hydration');

        const testnet = getTaoNetworkProfile('testnet');
        const client = initializeActiveSubtensorClient(testnet);
        expect(getActiveSubtensorClient()).toBe(client);
        expect(getActiveSubtensorClientState()).toEqual({ networkId: 'testnet', generation: 1 });
        expect((client as unknown as { endpoints: readonly string[] }).endpoints).toEqual([
            'wss://test.finney.opentensor.ai:443',
        ]);
    });

    it('keeps the existing Finney endpoint baseline in the default client constructor', () => {
        const client = new SubtensorWSClient();
        expect((client as unknown as { endpoints: readonly string[] }).endpoints).toEqual([
            'wss://lite.sub.latent.to:443',
            'wss://entrypoint-finney.opentensor.ai:443',
            'wss://archive-paritydb.sub.latent.to',
            'wss://archive.sub.latent.to:443',
            'wss://archive.chain.opentensor.ai:443',
        ]);
    });

    it('does not start the backend error prefetch for an unsupported Testnet profile', async () => {
        await prefetchSubtensorErrors(TAO_NETWORK_PROFILES.testnet.capabilities);
        expect(fetchSubtensorErrors).not.toHaveBeenCalled();
    });
});

describe('network bootstrap and mount-time capability boundaries', () => {
    it('waits for App Lock hydration but does not wait for unlock or connectivity', () => {
        expect(shouldStartNetworkBootstrap({ status: 'hydrating' })).toBe(false);
        expect(shouldStartNetworkBootstrap({ status: 'disabled' })).toBe(true);
        expect(
            shouldStartNetworkBootstrap({
                status: 'enabled',
                session: 'locked',
                privacyCovered: true,
                generation: 1,
                biometricUnlock: 'off',
                pinLength: 6,
            })
        ).toBe(true);
    });

    it('blocks Testnet mount-time backend and push effects while retaining Finney baseline', () => {
        for (const feature of ['push', 'subnetAnalytics', 'walletHistory'] as const) {
            expect(offers(TAO_NETWORK_PROFILES.testnet.capabilities, feature)).toBe(false);
            expect(offers(TAO_NETWORK_PROFILES.finney.capabilities, feature)).toBe(true);
        }
        // The USD price is a market fact, not a chain service: on for both.
        expect(offers(TAO_NETWORK_PROFILES.testnet.capabilities, 'usd')).toBe(true);
    });
});

describe('the networks whose data a backup carries', () => {
    it('carries Finney’s and Testnet’s, in either case, and no other chain’s', () => {
        const finney = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
        const testnet = TAO_NETWORK_PROFILES.testnet.expectedGenesisHash;
        expect(isCarriedGenesis(finney)).toBe(true);
        expect(isCarriedGenesis(testnet.toUpperCase())).toBe(true);
        expect(isCarriedGenesis(`0x${'ab'.repeat(32)}`)).toBe(false);
        expect(knownNetworkOfGenesis(finney.toUpperCase())).toBe('finney');
        expect(knownNetworkOfGenesis(testnet)).toBe('testnet');
    });
});
