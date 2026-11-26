import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import {
    buildTestnetRelay,
    isValidRelayUrl,
    parseStoredTestnetRelayUrl,
    withTestnetRelay,
} from '../testnet-relay';

const FINNEY_GENESIS = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
const FINNEY = {
    id: 'finney',
    expectedGenesisHash: FINNEY_GENESIS,
    relay: { url: 'https://tao.app/api/relay/submit', feeRao: 210_000n, feeAddress: '5CGF' },
};
const TESTNET = {
    id: 'testnet',
    expectedGenesisHash: TAO_NETWORK_PROFILES.testnet.expectedGenesisHash,
    relay: null,
};
const CUSTOM = { id: 'custom', expectedGenesisHash: `0x${'ab'.repeat(32)}`, relay: null };
const FINNEY_NODE = { id: 'custom', expectedGenesisHash: FINNEY_GENESIS, relay: null };
const PROVEN_FINNEY_NODE = { ...FINNEY_NODE, relay: FINNEY.relay };

describe('the testnet relay URL', () => {
    it('takes an http address and refuses anything else', () => {
        expect(isValidRelayUrl('http://localhost:8787/api/relay/submit')).toBe(true);
        expect(isValidRelayUrl('https://relay.example/api/relay/submit')).toBe(true);
        // A ws:// address here would be the chain endpoint pasted into the wrong field.
        expect(isValidRelayUrl('wss://test.finney.opentensor.ai:443')).toBe(false);
        expect(isValidRelayUrl('/api/relay/submit')).toBe(false);
        expect(isValidRelayUrl(' http://x/ ')).toBe(false);
        expect(isValidRelayUrl('')).toBe(false);
    });

    it('reads back only what it would have accepted', () => {
        expect(parseStoredTestnetRelayUrl('http://localhost:8787/x')).toBe(
            'http://localhost:8787/x'
        );
        expect(parseStoredTestnetRelayUrl('nonsense')).toBeNull();
        expect(parseStoredTestnetRelayUrl(undefined)).toBeNull();
    });

    it('charges nothing, because it is a relay you run for yourself', () => {
        // A transfer of zero would be a second call in the batch that costs a fee to move
        // nothing, so the absence of a fee address is what suppresses it.
        expect(buildTestnetRelay('http://localhost:8787/x')).toEqual({
            url: 'http://localhost:8787/x',
            feeRao: 0n,
            feeAddress: null,
        });
    });
});

describe('applying the override', () => {
    it('gives Testnet a relay only while a URL is set', () => {
        expect(withTestnetRelay(TESTNET, 'http://localhost:8787/x').relay).toMatchObject({
            url: 'http://localhost:8787/x',
        });
        expect(withTestnetRelay(TESTNET, null).relay).toBeNull();
        // Clearing it takes the external mode away again, rather than leaving a dead URL.
        expect(withTestnetRelay(TESTNET, 'not a url').relay).toBeNull();
    });

    it('applies to a custom RPC the same way it applies to Testnet', () => {
        expect(withTestnetRelay(CUSTOM, 'http://localhost:8787/x').relay).toMatchObject({
            url: 'http://localhost:8787/x',
        });
        expect(withTestnetRelay(CUSTOM, null)).toBe(CUSTOM);
    });

    it('never touches a node on Finney’s chain, proven or not', () => {
        // Proven, it keeps Finney's relay; unproven, it has none a typed address could set.
        expect(withTestnetRelay(FINNEY_NODE, 'http://localhost:8787/x')).toBe(FINNEY_NODE);
        expect(withTestnetRelay(PROVEN_FINNEY_NODE, 'http://localhost:8787/x')).toBe(
            PROVEN_FINNEY_NODE
        );
    });

    it('never touches Finney, whose relay is deployed', () => {
        // A typed address must not be able to redirect real trades.
        expect(withTestnetRelay(FINNEY, 'http://localhost:8787/x')).toBe(FINNEY);
        expect(withTestnetRelay(FINNEY, null)).toBe(FINNEY);
    });

    it('returns the same object when nothing changes, so nothing re-renders', () => {
        expect(withTestnetRelay(TESTNET, null)).toBe(TESTNET);
    });
});
