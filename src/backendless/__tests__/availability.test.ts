let mockProfile: { capabilities: { backendAnalytics: boolean } } | undefined;
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClientBoundaryState: () => ({ profile: mockProfile }),
}));

const {
    activeNetworkDataSource,
    devAccountsShown,
    devAccountsVerdict,
    recommendedValidatorFor,
    servesBackend,
} = require('@/src/backendless/availability');
const { TAO_APP_VALIDATOR } = require('@/src/lib/swap/validators');
const { TAO_NETWORK_PROFILES } = require('@/src/config/tao-network');
const { createCustomNetworkProfile } = require('@/src/lib/custom-rpc');

describe('where data comes from and whom swaps recommend — decided in one place', () => {
    it('serves the backend only where the network has it', () => {
        expect(servesBackend({ backendAnalytics: true })).toBe(true);
        expect(servesBackend({ backendAnalytics: false })).toBe(false);
    });

    it('recommends TAO.app wherever the chain is Finney’s, and nothing on another chain', () => {
        const node = (genesis: string) =>
            createCustomNetworkProfile({
                sessionId: 'own-node',
                endpoint: 'wss://own-node.example',
                verifiedGenesisHash: genesis,
                generation: 2,
                direct: {
                    account: true,
                    receive: true,
                    send: true,
                    stake: true,
                    trade: true,
                    shield: true,
                },
            });
        const finneyGenesis = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
        const finneyNode = node(finneyGenesis);

        expect(recommendedValidatorFor(TAO_NETWORK_PROFILES.finney)).toBe(TAO_APP_VALIDATOR);
        // A node of one's own on Finney's chain: no backend, the same recommendation.
        expect(servesBackend(finneyNode.capabilities)).toBe(false);
        expect(recommendedValidatorFor(finneyNode)).toBe(TAO_APP_VALIDATOR);
        // A genesis given in capitals is still Finney's.
        expect(recommendedValidatorFor({ expectedGenesisHash: finneyGenesis.toUpperCase() })).toBe(
            TAO_APP_VALIDATOR
        );
        expect(recommendedValidatorFor(TAO_NETWORK_PROFILES.testnet)).toBeNull();
        expect(recommendedValidatorFor(node(`0x${'23'.repeat(32)}`))).toBeNull();
    });

    it('names the active source — and none before the network is known', () => {
        mockProfile = undefined;
        expect(activeNetworkDataSource()).toBeNull();
        mockProfile = { capabilities: { backendAnalytics: true } };
        expect(activeNetworkDataSource()).toBe('backend');
        mockProfile = { capabilities: { backendAnalytics: false } };
        expect(activeNetworkDataSource()).toBe('chain');
    });
});

describe('whether the dev accounts are shown — decided in one place', () => {
    const finneyGenesis = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
    const testnetGenesis = TAO_NETWORK_PROFILES.testnet.expectedGenesisHash;
    const localGenesis = `0x${'23'.repeat(32)}`;

    it('shows them in Developer mode on a chain verified not to be Finney’s', () => {
        expect(devAccountsShown({ developerMode: true, verifiedGenesisHash: testnetGenesis })).toBe(
            true
        );
        expect(devAccountsShown({ developerMode: true, verifiedGenesisHash: localGenesis })).toBe(
            true
        );
    });

    it('hides them outside Developer mode, on any chain', () => {
        for (const verifiedGenesisHash of [testnetGenesis, localGenesis, finneyGenesis, null]) {
            expect(devAccountsShown({ developerMode: false, verifiedGenesisHash })).toBe(false);
        }
    });

    it('hides them on Finney’s chain — a node of one’s own copying it included', () => {
        // The decision reads the chain's genesis, not the profile: a custom node is the same.
        expect(devAccountsShown({ developerMode: true, verifiedGenesisHash: finneyGenesis })).toBe(
            false
        );
        expect(
            devAccountsShown({
                developerMode: true,
                verifiedGenesisHash: finneyGenesis.toUpperCase(),
            })
        ).toBe(false);
    });

    it('hides them while the chain is not verified', () => {
        expect(devAccountsShown({ developerMode: true, verifiedGenesisHash: null })).toBe(false);
    });
});

describe('the verdict on the dev accounts — decided in one place', () => {
    const finneyGenesis = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
    const testnetGenesis = TAO_NETWORK_PROFILES.testnet.expectedGenesisHash;
    const localGenesis = `0x${'23'.repeat(32)}`;

    it('is hidden outside Developer mode, verified chain or not', () => {
        for (const verifiedGenesisHash of [testnetGenesis, localGenesis, finneyGenesis, null]) {
            expect(devAccountsVerdict({ developerMode: false, verifiedGenesisHash })).toBe(
                'hidden'
            );
        }
    });

    it('is pending in Developer mode while the chain is not verified', () => {
        expect(devAccountsVerdict({ developerMode: true, verifiedGenesisHash: null })).toBe(
            'pending'
        );
    });

    it('is hidden on Finney’s chain, however its genesis is written', () => {
        expect(
            devAccountsVerdict({ developerMode: true, verifiedGenesisHash: finneyGenesis })
        ).toBe('hidden');
        expect(
            devAccountsVerdict({
                developerMode: true,
                verifiedGenesisHash: finneyGenesis.toUpperCase(),
            })
        ).toBe('hidden');
    });

    it('is shown on any other verified chain', () => {
        for (const verifiedGenesisHash of [testnetGenesis, localGenesis]) {
            expect(devAccountsVerdict({ developerMode: true, verifiedGenesisHash })).toBe('shown');
        }
    });

    it('shows them exactly when it says shown', () => {
        for (const developerMode of [true, false]) {
            for (const verifiedGenesisHash of [testnetGenesis, localGenesis, finneyGenesis, null]) {
                const input = { developerMode, verifiedGenesisHash };
                expect(devAccountsShown(input)).toBe(devAccountsVerdict(input) === 'shown');
            }
        }
    });
});
