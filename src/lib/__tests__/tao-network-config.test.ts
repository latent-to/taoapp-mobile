const originalEnvironment = { ...process.env };

function loadConfig(taoNetwork?: string) {
    jest.resetModules();
    delete process.env.TAO_NETWORK;
    delete process.env.APP_ENV;
    if (taoNetwork !== undefined) process.env.TAO_NETWORK = taoNetwork;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const configFactory = require('../../../app.config.js');
    return configFactory({ config: {} });
}

afterEach(() => {
    process.env = { ...originalEnvironment };
});

describe('TAO_NETWORK Expo config', () => {
    it.each([
        [undefined, 'finney'],
        ['finney', 'finney'],
        ['testnet', 'testnet'],
    ])('resolves %p to %s', (value, expected) => {
        expect(loadConfig(value).extra.taoNetwork).toBe(expected);
    });

    it('fails config generation for an invalid selector', () => {
        expect(() => loadConfig('invalid')).toThrow('TAO_NETWORK must be one of');
    });

    it('does not expose SUBTENSOR_RPC as an independent Expo selector', () => {
        process.env.SUBTENSOR_RPC = 'wss://unexpected.example';
        expect(loadConfig('finney').extra).not.toHaveProperty('subtensorRpc');
    });

    it('allows explicitly approved custom ws:// transports on iOS and Android', () => {
        const config = loadConfig('finney');

        expect(config.ios.infoPlist.NSAppTransportSecurity).toEqual({
            NSAllowsArbitraryLoads: true,
        });
        expect(config.ios.infoPlist.NSLocalNetworkUsageDescription).toBe(
            'Allow TAOApp to connect to a custom Subtensor RPC on your local network.'
        );
        expect(config.android.usesCleartextTraffic).toBe(true);
    });

    it('pins every EAS build profile to the Finney default', () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const eas = require('../../../eas.json');
        for (const profile of Object.values(eas.build) as Array<{ env?: Record<string, string> }>) {
            expect(profile.env?.TAO_NETWORK).toBe('finney');
        }
    });
});
