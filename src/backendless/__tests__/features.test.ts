import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { createCustomNetworkProfile } from '@/src/lib/custom-rpc';
import {
    NETWORK_FEATURES,
    endpointBlocksSend,
    hasTaoAppRelay,
    noAccessLabelOf,
    offers,
    sharesPortfolioWithWatch,
    unavailableOn,
    type NetworkFeature,
} from '@/src/backendless/features';
import {
    CUSTOM_NETWORK_SWITCH_NOTE,
    getNetworkSwitchUnavailableServices,
} from '@/src/backendless/network-switch';

const FEATURES = Object.keys(NETWORK_FEATURES) as NetworkFeature[];

const custom = (direct: {
    send: boolean;
    stake: boolean;
    trade: boolean;
    shield: boolean;
    proxyFilters?: boolean;
}) =>
    createCustomNetworkProfile({
        sessionId: 'copy',
        endpoint: 'wss://custom.example',
        verifiedGenesisHash: `0x${'23'.repeat(32)}`,
        generation: 2,
        direct: { account: true, receive: true, proxyFilters: true, ...direct },
    });

describe('signing through a proxy or multisig', () => {
    it('is offered on a custom node only when its runtime states its proxy filters', () => {
        const flags = { send: true, stake: true, trade: true, shield: true };
        expect(offers(custom({ ...flags, proxyFilters: true }).capabilities, 'routedSigning')).toBe(
            true
        );
        expect(
            offers(custom({ ...flags, proxyFilters: false }).capabilities, 'routedSigning')
        ).toBe(false);
    });
});

describe('what a network offers', () => {
    it('offers everything on Finney, with no label anywhere', () => {
        const { capabilities } = TAO_NETWORK_PROFILES.finney;
        for (const feature of FEATURES) {
            expect(offers(capabilities, feature)).toBe(true);
            expect(unavailableOn(capabilities, feature, 'finney')).toBeNull();
        }
    });

    it('keeps the chain and the TAO price on Testnet and labels every backend service', () => {
        const { capabilities } = TAO_NETWORK_PROFILES.testnet;
        const kept: NetworkFeature[] = [
            'usd',
            'send',
            'stake',
            'trade',
            'mevShield',
            'dappConnect',
            'routedSigning',
        ];
        for (const feature of FEATURES) {
            expect(offers(capabilities, feature)).toBe(kept.includes(feature));
            expect(unavailableOn(capabilities, feature, 'testnet')).toBe(
                kept.includes(feature) ? null : 'Unavailable on Testnet'
            );
        }
    });

    it('labels every backend service and the USD price on a custom node', () => {
        const profile = custom({ send: false, stake: false, trade: false, shield: true });
        for (const feature of [
            'subnetAnalytics',
            'walletHistory',
            'alerts',
            'savant',
            'usd',
            'push',
        ] as const) {
            expect(unavailableOn(profile.capabilities, feature, profile.id)).toBe(
                'Unavailable on Custom Network'
            );
        }
    });

    it('lets sites connect on a custom node: the chain they name is its verified genesis', () => {
        const profile = custom({ send: true, stake: true, trade: true, shield: true });
        expect(offers(profile.capabilities, 'dappConnect')).toBe(true);
        expect(unavailableOn(profile.capabilities, 'dappConnect', profile.id)).toBeNull();
    });

    it('lets only the endpoint stop Send, and only on a custom node', () => {
        expect(endpointBlocksSend(TAO_NETWORK_PROFILES.finney)).toBe(false);
        expect(endpointBlocksSend(TAO_NETWORK_PROFILES.testnet)).toBe(false);
        expect(
            endpointBlocksSend(custom({ send: false, stake: true, trade: true, shield: true }))
        ).toBe(true);
        expect(
            endpointBlocksSend(custom({ send: true, stake: true, trade: true, shield: true }))
        ).toBe(false);
    });

    it('finds a relay only where the profile names one, and the watch only on Finney', () => {
        expect(hasTaoAppRelay(TAO_NETWORK_PROFILES.finney)).toBe(true);
        expect(hasTaoAppRelay(TAO_NETWORK_PROFILES.testnet)).toBe(false);
        expect(sharesPortfolioWithWatch(TAO_NETWORK_PROFILES.finney)).toBe(true);
        expect(sharesPortfolioWithWatch(TAO_NETWORK_PROFILES.testnet)).toBe(false);
    });
});

describe('the developer switch sheet', () => {
    it('explains Testnet limitations before a developer switches networks', () => {
        expect(getNetworkSwitchUnavailableServices(TAO_NETWORK_PROFILES.finney)).toEqual([]);
        expect(getNetworkSwitchUnavailableServices(TAO_NETWORK_PROFILES.testnet)).toEqual([
            'TAOApp API, analytics and transaction history',
            'Savant and MCP',
            'Alerts and push notifications',
            // Named so nobody reads it as "no MEV protection here": the shield is a chain
            // feature and still works, it is our relay that is missing.
            'MEV Shield relay (encryption still works)',
        ]);
    });

    it('names what a custom node lacks, the shield pallet included when it is missing', () => {
        const node = custom({ send: true, stake: true, trade: true, shield: false });
        expect(getNetworkSwitchUnavailableServices(node)).toEqual([
            'TAOApp API, analytics and transaction history',
            'Savant and MCP',
            'Alerts and push notifications',
            'USD values',
            'MEV Shield (this runtime has no shield pallet)',
        ]);
        expect(CUSTOM_NETWORK_SWITCH_NOTE).toBe(
            'A node proven to be on Finney’s or Testnet’s chain works as that network; any other is kept on this phone until you leave.'
        );
    });
});

describe('an account that acts through others, where it cannot sign (§7.8)', () => {
    const testnet = TAO_NETWORK_PROFILES.testnet;
    const label = (over: Partial<Parameters<typeof noAccessLabelOf>[0]>) =>
        noAccessLabelOf({
            actsThroughOthers: true,
            reach: 'none',
            capabilities: testnet.capabilities,
            ...over,
        });

    it('says it has no access on the network in view once that network read no route', () => {
        expect(label({})).toBe('No access here');
    });

    it('says nothing of access while the route is read or could not be read', () => {
        for (const reach of ['unknown', 'unread', 'routes'] as const) {
            expect(label({ reach })).toBeNull();
        }
    });

    it('says access is not proven where the route search was cut short', () => {
        expect(label({ reach: 'unproven' })).toBe('Could not prove access');
    });

    it('says nothing of access where the network cannot prove a route at all', () => {
        const node = custom({
            send: true,
            stake: true,
            trade: true,
            shield: true,
            proxyFilters: false,
        });
        expect(label({ capabilities: node.capabilities })).toBeNull();
    });

    it('leaves a plain watched row its own words', () => {
        expect(label({ actsThroughOthers: false })).toBeNull();
    });
});
