import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import {
    knownGenesisOfCaip2,
    sessionsEndedByCustomGenesis,
    siteRelationsToken,
} from '@/src/backendless/site-sessions';

describe('the known network a site’s chain names', () => {
    it('is Finney’s or Testnet’s genesis, and nothing for any other chain', () => {
        for (const known of Object.values(TAO_NETWORK_PROFILES)) {
            expect(knownGenesisOfCaip2(known.caip2)).toBe(known.expectedGenesisHash);
        }
        expect(knownGenesisOfCaip2('polkadot:1111111111111111111111111111111a')).toBeNull();
    });
});

describe('sites on a custom node, by genesis', () => {
    const finney = TAO_NETWORK_PROFILES.finney.caip2;
    const testnet = TAO_NETWORK_PROFILES.testnet.caip2;
    const before = 'polkadot:1111111111111111111111111111111a';
    const after = 'polkadot:2222222222222222222222222222222b';
    const sessions = [
        { topic: 'finney-site', chains: [finney] },
        { topic: 'testnet-site', chains: [testnet] },
        { topic: 'old-node-site', chains: [before] },
        { topic: 'new-node-site', chains: [after] },
    ];

    it('ends the sessions of the genesis a restarted node had, never moving them', () => {
        expect(sessionsEndedByCustomGenesis({ kind: 'custom', caip2: after }, sessions)).toEqual([
            'old-node-site',
        ]);
    });

    it('keeps every session on a node carrying Finney’s genesis: it is Finney’s chain', () => {
        expect(
            sessionsEndedByCustomGenesis({ kind: 'custom', caip2: finney }, sessions.slice(0, 3))
        ).toEqual(['old-node-site']);
        expect(
            sessionsEndedByCustomGenesis({ kind: 'custom', caip2: finney }, sessions.slice(0, 2))
        ).toEqual([]);
    });

    it('ends nothing on Finney or Testnet', () => {
        for (const profile of Object.values(TAO_NETWORK_PROFILES)) {
            expect(sessionsEndedByCustomGenesis(profile, sessions)).toEqual([]);
        }
    });
});

describe('whose relations a site’s sheet marks its accounts from', () => {
    const { finney, testnet } = TAO_NETWORK_PROFILES;
    const other = 'polkadot:1111111111111111111111111111111a';

    it('is the network in view for its own chain, and for a proposal of none yet', () => {
        expect(siteRelationsToken([finney.caip2], finney.caip2)).toBeUndefined();
        expect(siteRelationsToken([], testnet.caip2)).toBeUndefined();
    });

    it('is the durable network of Finney’s or Testnet’s chain out of view', () => {
        expect(siteRelationsToken([finney.caip2], testnet.caip2)).toEqual({
            durable: true,
            genesisHash: finney.expectedGenesisHash.toLowerCase(),
        });
    });

    it('is none for any other chain out of view', () => {
        expect(siteRelationsToken([other], finney.caip2)).toBeNull();
    });
});
