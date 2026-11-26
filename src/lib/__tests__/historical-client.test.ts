/**
 * The expired-shield settlement falls back to an archive node when the live node has
 * pruned the state its verdict needs — and only then. When it is asked is pinned in
 * pending-transactions-resume.test.ts ("an expired entry whose events this node pruned…"):
 * a pruned-state failure asks it, any other failure does not. Here, the client itself.
 */
import { getTaoNetworkEndpointUrls, TAO_NETWORK_PROFILES } from '@/src/config/tao-network';

/** Every client the owner builds, with what it was built with. */
const mockBuilt: { options: any; retire: jest.Mock }[] = [];
jest.mock('@/src/lib/subtensor-ws-client', () => ({
    SubtensorWSClient: jest.fn().mockImplementation((options: unknown) => {
        const client = {
            options,
            retire: jest.fn(),
            disconnect: jest.fn(),
            connect: jest.fn(async () => undefined),
            getVerifiedGenesisHash: () => (options as any).expectedGenesisHash,
        };
        mockBuilt.push(client);
        return client;
    }),
}));

const finney = TAO_NETWORK_PROFILES.finney;
const testnet = TAO_NETWORK_PROFILES.testnet;

/** A fresh owner module: its active and historical clients start unset. */
function owner() {
    let loaded!: typeof import('../subtensor-client-owner');
    jest.isolateModules(() => {
        loaded = require('../subtensor-client-owner');
    });
    return loaded;
}
const historicalBuilt = () =>
    mockBuilt.filter(client => client.options.metadataPersistence === 'memory-only');

beforeEach(() => {
    mockBuilt.length = 0;
});

describe('historical client', () => {
    it('exists, is lazy, and follows the active network', async () => {
        const {
            getHistoricalSubtensorClient,
            initializeActiveSubtensorClient,
            SubtensorClientCoordinator,
        } = owner();
        // No network yet: nothing to ask.
        expect(getHistoricalSubtensorClient()).toBeNull();
        initializeActiveSubtensorClient(finney);
        // The live client alone: the archive is built only when it is first asked for.
        expect(mockBuilt).toHaveLength(1);
        const archive = getHistoricalSubtensorClient();
        expect(mockBuilt).toHaveLength(2);
        expect(archive).toBe(mockBuilt[1]);
        expect(mockBuilt[1].options).toEqual({
            endpoints: getTaoNetworkEndpointUrls(finney, 'historical'),
            expectedGenesisHash: finney.expectedGenesisHash,
            // A recovery tool, not a session: nothing it caches is written to disk.
            metadataPersistence: 'memory-only',
            redactEndpointLogs: false,
        });
        // Asked again on the same network: the same client.
        expect(getHistoricalSubtensorClient()).toBe(archive);
        expect(mockBuilt).toHaveLength(2);

        // Another network in view: the old archive is retired, the new one is its own.
        await new SubtensorClientCoordinator(
            { isForeground: () => true, isUnlocked: () => true, isTransactionIdle: () => true },
            async () => undefined
        ).switchNetwork(testnet);
        expect(mockBuilt[1].retire).not.toHaveBeenCalled();
        const next = getHistoricalSubtensorClient() as unknown as (typeof mockBuilt)[number];
        expect(mockBuilt[1].retire).toHaveBeenCalledTimes(1);
        expect(next).not.toBe(archive);
        expect(next.options).toMatchObject({
            endpoints: getTaoNetworkEndpointUrls(testnet, 'historical'),
            expectedGenesisHash: testnet.expectedGenesisHash,
            metadataPersistence: 'memory-only',
        });
        expect(historicalBuilt()).toHaveLength(2);
    });

    it('is none where the network names no historical endpoint', () => {
        const { getHistoricalSubtensorClient, initializeActiveSubtensorClient } = owner();
        initializeActiveSubtensorClient({
            ...finney,
            rpcEndpoints: finney.rpcEndpoints.map(endpoint => ({ ...endpoint, roles: ['live'] })),
        });
        expect(getHistoricalSubtensorClient()).toBeNull();
        expect(historicalBuilt()).toHaveLength(0);
    });
});
