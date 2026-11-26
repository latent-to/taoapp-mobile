import { TAO_NETWORK_PROFILES, type TaoNetworkProfile } from '@/src/config/tao-network';
import { createCustomNetworkProfile } from '@/src/lib/custom-rpc';
import {
    allowsLegacyFinneyMetadata,
    OWN_NODE_MAX_LAG,
    ownNodeStatusOf,
    proveOwnNode,
    sameChainVerdict,
    showsCustomRelaySection,
    takesTypedRelay,
    type ChainReads,
} from '@/src/backendless/own-node';

const FINNEY_GENESIS = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
const OTHER_GENESIS = `0x${'ab'.repeat(32)}`;

const DIRECT = {
    account: true,
    receive: true,
    send: true,
    stake: true,
    trade: true,
    shield: true,
    proxyFilters: true,
};

const node = (genesis: string, provenAs: 'finney' | 'testnet' | null = null): TaoNetworkProfile =>
    createCustomNetworkProfile({
        sessionId: 'custom-1',
        endpoint: 'ws://127.0.0.1:9944',
        verifiedGenesisHash: genesis,
        generation: 2,
        direct: DIRECT,
        provenAs,
    });

/** A chain whose block at height n hashes to `${prefix}:${n}`, finalized at `head`. */
const chain = (prefix: string, head: number): ChainReads => ({
    finalizedHash: async () => `${prefix}:${head}`,
    numberOf: async hash => (hash === `${prefix}:${head}` ? head : null),
    hashAt: async height => (height <= head ? `${prefix}:${height}` : null),
});

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);
const hanging: ChainReads = {
    finalizedHash: never,
    numberOf: never,
    hashAt: never,
};
const failing: ChainReads = {
    finalizedHash: async () => {
        throw new Error('down');
    },
    numberOf: async () => null,
    hashAt: async () => null,
};

describe('whether your node is on the chain it says', () => {
    it('is proven on the same block hash within the lag bound', () => {
        expect(
            sameChainVerdict({
                nodeFinalized: 1_000,
                officialFinalized: 1_000 + OWN_NODE_MAX_LAG,
                nodeHash: '0xa',
                officialHash: '0xa',
            })
        ).toBe('proven');
    });

    it('lags one block past the bound', () => {
        expect(
            sameChainVerdict({
                nodeFinalized: 1_000,
                officialFinalized: 1_000 + OWN_NODE_MAX_LAG + 1,
                nodeHash: '0xa',
                officialHash: '0xa',
            })
        ).toBe('lagging');
    });

    it('does not lag when the official chain is the one behind', () => {
        expect(
            sameChainVerdict({
                nodeFinalized: 2_000,
                officialFinalized: 1_000,
                nodeHash: '0xa',
                officialHash: '0xa',
            })
        ).toBe('proven');
    });

    it('is another chain when the hashes differ or one is missing', () => {
        const base = { nodeFinalized: 10, officialFinalized: 10 };
        expect(sameChainVerdict({ ...base, nodeHash: '0xa', officialHash: '0xb' })).toBe(
            'other-chain'
        );
        expect(sameChainVerdict({ ...base, nodeHash: null, officialHash: '0xa' })).toBe(
            'other-chain'
        );
        expect(sameChainVerdict({ ...base, nodeHash: '0xa', officialHash: null })).toBe(
            'other-chain'
        );
    });
});

describe('proving your node against the official endpoints', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('compares the two chains at the lower finalized height', async () => {
        await expect(
            proveOwnNode({ node: chain('f', 950), official: [chain('f', 1_000)] }, 12_000)
        ).resolves.toBe('proven');
        await expect(
            proveOwnNode({ node: chain('x', 950), official: [chain('f', 1_000)] }, 12_000)
        ).resolves.toBe('other-chain');
        await expect(
            proveOwnNode({ node: chain('f', 800), official: [chain('f', 1_000)] }, 12_000)
        ).resolves.toBe('lagging');
    });

    it('is unreachable when every official endpoint hangs past the deadline', async () => {
        const verdict = proveOwnNode({ node: chain('f', 10), official: [hanging, hanging] }, 50);
        jest.advanceTimersByTime(50);
        await expect(verdict).resolves.toBe('unreachable');
    });

    it('takes the second official endpoint when the first fails', async () => {
        await expect(
            proveOwnNode({ node: chain('f', 10), official: [failing, chain('f', 10)] }, 12_000)
        ).resolves.toBe('proven');
    });

    it('takes the endpoint that answers while another hangs', async () => {
        await expect(
            proveOwnNode({ node: chain('f', 10), official: [hanging, chain('f', 10)] }, 12_000)
        ).resolves.toBe('proven');
    });

    it('is another chain when the node fails its own read', async () => {
        await expect(
            proveOwnNode({ node: failing, official: [chain('f', 10)] }, 12_000)
        ).resolves.toBe('other-chain');
    });

    it('compares at the official height when your node is ahead', async () => {
        await expect(
            proveOwnNode({ node: chain('f', 1_200), official: [chain('f', 1_000)] }, 12_000)
        ).resolves.toBe('proven');
        await expect(
            proveOwnNode({ node: chain('x', 1_200), official: [chain('f', 1_000)] }, 12_000)
        ).resolves.toBe('other-chain');
    });

    it('is another chain when your node hangs while the network answered', async () => {
        const verdict = proveOwnNode({ node: hanging, official: [chain('f', 10)] }, 50);
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
        jest.advanceTimersByTime(50);
        await expect(verdict).resolves.toBe('other-chain');
    });

    it('is unreachable when the network answers its head but not the block compared', async () => {
        const official: ChainReads = {
            ...chain('f', 1_000),
            hashAt: async () => {
                throw new Error('down');
            },
        };
        await expect(
            proveOwnNode({ node: chain('f', 900), official: [official] }, 12_000)
        ).resolves.toBe('unreachable');
        const stalled = proveOwnNode(
            { node: chain('f', 900), official: [{ ...chain('f', 1_000), hashAt: never }] },
            50
        );
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
        jest.advanceTimersByTime(50);
        await expect(stalled).resolves.toBe('unreachable');
    });

    it('is unreachable with no official endpoint to ask', async () => {
        await expect(proveOwnNode({ node: chain('f', 10), official: [] }, 12_000)).resolves.toBe(
            'unreachable'
        );
    });
});

describe('the dev relay section', () => {
    const finney = TAO_NETWORK_PROFILES.finney;
    const testnet = TAO_NETWORK_PROFILES.testnet;
    const finneyNode = node(FINNEY_GENESIS);
    const provenNode = node(FINNEY_GENESIS, 'finney');
    const otherNode = node(OTHER_GENESIS);

    it('shows while a dev network is chosen or still in use', () => {
        expect(showsCustomRelaySection('finney', finney)).toBe(false);
        expect(showsCustomRelaySection('testnet', finney)).toBe(true);
        expect(showsCustomRelaySection('custom', finney)).toBe(true);
        expect(showsCustomRelaySection('finney', testnet)).toBe(true);
        expect(showsCustomRelaySection('testnet', testnet)).toBe(true);
        expect(showsCustomRelaySection('custom', testnet)).toBe(true);
        expect(showsCustomRelaySection('finney', otherNode)).toBe(true);
        expect(showsCustomRelaySection('testnet', otherNode)).toBe(true);
        expect(showsCustomRelaySection('custom', otherNode)).toBe(true);
    });

    it('counts a node on Testnet’s chain as a dev network, proven or not', () => {
        const testnetGenesis = TAO_NETWORK_PROFILES.testnet.expectedGenesisHash;
        for (const active of [node(testnetGenesis), node(testnetGenesis, 'testnet')]) {
            expect(showsCustomRelaySection('finney', active)).toBe(true);
            expect(showsCustomRelaySection('testnet', active)).toBe(true);
            expect(showsCustomRelaySection('custom', active)).toBe(true);
        }
    });

    it('counts a node on Finney’s chain as Finney, proven or not', () => {
        for (const active of [finneyNode, provenNode]) {
            expect(showsCustomRelaySection('finney', active)).toBe(false);
            expect(showsCustomRelaySection('custom', active)).toBe(false);
            expect(showsCustomRelaySection('testnet', active)).toBe(true);
        }
    });
});

describe('what your node is, said on the Developers screen', () => {
    it('names the network a proven node matches', () => {
        expect(ownNodeStatusOf(node(FINNEY_GENESIS, 'finney'))).toBe('Matches Finney');
        expect(
            ownNodeStatusOf(node(TAO_NETWORK_PROFILES.testnet.expectedGenesisHash, 'testnet'))
        ).toBe('Matches Testnet');
    });

    it('says any other node is kept on this phone until you leave', () => {
        expect(ownNodeStatusOf(node(FINNEY_GENESIS))).toBe('Kept on this phone until you leave');
        expect(ownNodeStatusOf(node(OTHER_GENESIS))).toBe('Kept on this phone until you leave');
    });

    it('says nothing on Finney or Testnet', () => {
        expect(ownNodeStatusOf(TAO_NETWORK_PROFILES.finney)).toBeNull();
        expect(ownNodeStatusOf(TAO_NETWORK_PROFILES.testnet)).toBeNull();
    });
});

describe('Finney’s legacy metadata', () => {
    it('is read on Finney and on a node proven Finney only', () => {
        expect(allowsLegacyFinneyMetadata(TAO_NETWORK_PROFILES.finney)).toBe(true);
        expect(allowsLegacyFinneyMetadata(node(FINNEY_GENESIS, 'finney'))).toBe(true);
        expect(allowsLegacyFinneyMetadata(node(FINNEY_GENESIS))).toBe(false);
        expect(allowsLegacyFinneyMetadata(TAO_NETWORK_PROFILES.testnet)).toBe(false);
    });
});

describe('which networks take the relay typed in Settings', () => {
    const FINNEY = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
    const TESTNET = TAO_NETWORK_PROFILES.testnet.expectedGenesisHash;
    it('takes it on Testnet and on a node off Finney’s chain, never on Finney’s genesis', () => {
        expect(takesTypedRelay(TAO_NETWORK_PROFILES.testnet)).toBe(true);
        expect(takesTypedRelay(TAO_NETWORK_PROFILES.finney)).toBe(false);
        expect(takesTypedRelay({ id: 'custom', expectedGenesisHash: TESTNET })).toBe(true);
        expect(takesTypedRelay({ id: 'custom', expectedGenesisHash: `0x${'ab'.repeat(32)}` })).toBe(
            true
        );
        // A node on Finney's chain is Finney's, proven or not: no typed address reaches it.
        expect(takesTypedRelay({ id: 'custom', expectedGenesisHash: FINNEY })).toBe(false);
        expect(takesTypedRelay({ id: 'custom', expectedGenesisHash: FINNEY.toUpperCase() })).toBe(
            false
        );
    });
});
