import {
    getNetworkBadgeLabel,
    getNetworkDisplayName,
    getNetworkIdentityLabel,
    getNetworkSessionKey,
    getNetworkSwitchReadiness,
} from '@/src/lib/network-ux';
import { createCustomNetworkProfile } from '@/src/lib/custom-rpc';

describe('network UX selectors', () => {
    it('badges every network but Finney', () => {
        expect(getNetworkBadgeLabel('finney')).toBeNull();
        expect(getNetworkBadgeLabel('testnet')).toBe('Testnet');
    });

    it.each([
        ['finney', 'Finney'],
        ['testnet', 'Testnet'],
        ['custom', 'Custom Network'],
    ] as const)('provides the exhaustive %s overlay display name', (networkId, label) => {
        expect(getNetworkDisplayName(networkId)).toBe(label);
    });

    it('bounds Custom badge identity without exposing query data', () => {
        const endpoint = `wss://custom.example:443/${'long-path/'.repeat(20)}?token=do-not-render`;
        const profile = createCustomNetworkProfile({
            sessionId: 'long-label',
            endpoint,
            verifiedGenesisHash: `0x${'12'.repeat(32)}`,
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

        const label = getNetworkIdentityLabel(profile)!;

        expect(label).toContain('Custom Network · custom.example');
        expect(label).toContain('…');
        expect(label).toContain('0x12121212…12121212');
        expect(label).not.toContain('token=do-not-render');
        expect(label).not.toContain(endpoint);
        expect(label.length).toBeLessThanOrEqual(80);
    });

    it('keys navigation sessions only by network generation', () => {
        expect(getNetworkSessionKey(3)).toBe('3');
        expect(getNetworkSessionKey(4)).toBe('4');
    });

    it('keeps the switch overlay until new-generation chain and portfolio data are ready', () => {
        const base = {
            target: 'testnet' as const,
            activeNetwork: 'testnet' as const,
            startGeneration: 2,
            activeGeneration: 3,
            subtensorReadyGeneration: 3,
            subnetMetadataStatus: 'live' as const,
            subnetMetadataError: null,
            subnetMetadataErrorGeneration: null,
            subnetTradeError: null,
            subnetTradeErrorGeneration: null,
            portfolioReadyGeneration: 3,
            portfolioChainError: null,
            portfolioChainErrorGeneration: null,
            taoUsdReadyGeneration: 3,
            taoUsdErrorGeneration: null,
        };
        expect(getNetworkSwitchReadiness(base)).toEqual({ status: 'ready' });
        expect(getNetworkSwitchReadiness({ ...base, subtensorReadyGeneration: 2 })).toEqual({
            status: 'waiting',
        });
        expect(getNetworkSwitchReadiness({ ...base, portfolioReadyGeneration: 2 })).toEqual({
            status: 'waiting',
        });
        expect(getNetworkSwitchReadiness({ ...base, activeGeneration: 2 })).toEqual({
            status: 'waiting',
        });
    });

    it('finishes the switch when only the backend price failed and the chain session is live', () => {
        const priceFailed = {
            target: 'testnet' as const,
            activeNetwork: 'testnet' as const,
            startGeneration: 2,
            activeGeneration: 3,
            subtensorReadyGeneration: 3,
            subnetMetadataStatus: 'live' as const,
            subnetMetadataError: null,
            subnetMetadataErrorGeneration: null,
            subnetTradeError: null,
            subnetTradeErrorGeneration: null,
            portfolioReadyGeneration: 3,
            portfolioChainError: null,
            portfolioChainErrorGeneration: null,
            // The price read was refused (429): settled, but never read.
            taoUsdReadyGeneration: null,
            taoUsdErrorGeneration: 3,
        };
        expect(getNetworkSwitchReadiness(priceFailed)).toEqual({ status: 'ready' });
        // It still waits for the chain and the portfolio, as with a price read.
        expect(getNetworkSwitchReadiness({ ...priceFailed, portfolioReadyGeneration: 2 })).toEqual({
            status: 'waiting',
        });
        // And for the price to settle at all: one still on its way is waited for.
        expect(getNetworkSwitchReadiness({ ...priceFailed, taoUsdErrorGeneration: null })).toEqual({
            status: 'waiting',
        });
        // A failure of an older network does not count as settled for this one.
        expect(getNetworkSwitchReadiness({ ...priceFailed, taoUsdErrorGeneration: 2 })).toEqual({
            status: 'waiting',
        });
    });

    it('ends the blocking phase with an explicit error when new network data cannot load', () => {
        expect(
            getNetworkSwitchReadiness({
                target: 'testnet',
                activeNetwork: 'testnet',
                startGeneration: 2,
                activeGeneration: 3,
                subtensorReadyGeneration: null,
                subnetMetadataStatus: 'unavailable',
                subnetMetadataError: 'Runtime metadata failed',
                subnetMetadataErrorGeneration: 3,
                subnetTradeError: null,
                subnetTradeErrorGeneration: null,
                portfolioReadyGeneration: null,
                portfolioChainError: null,
                portfolioChainErrorGeneration: null,
                taoUsdReadyGeneration: 3,
                taoUsdErrorGeneration: null,
            })
        ).toEqual({ status: 'failed', message: 'Runtime metadata failed' });
    });

    it('fails an offline-cache launch when the current-generation live refresh terminates', () => {
        expect(
            getNetworkSwitchReadiness({
                target: 'testnet',
                activeNetwork: 'testnet',
                startGeneration: 2,
                activeGeneration: 3,
                subtensorReadyGeneration: null,
                subnetMetadataStatus: 'offline-cache',
                subnetMetadataError: 'Live refresh failed',
                subnetMetadataErrorGeneration: 3,
                subnetTradeError: null,
                subnetTradeErrorGeneration: null,
                portfolioReadyGeneration: 3,
                portfolioChainError: null,
                portfolioChainErrorGeneration: null,
                taoUsdReadyGeneration: 3,
                taoUsdErrorGeneration: null,
            })
        ).toEqual({ status: 'failed', message: 'Live refresh failed' });
    });

    it('waits through stale provider errors and fails only current-generation errors', () => {
        const staleErrors = {
            target: 'testnet' as const,
            activeNetwork: 'testnet' as const,
            startGeneration: 2,
            activeGeneration: 3,
            subtensorReadyGeneration: null,
            subnetMetadataStatus: 'unavailable' as const,
            subnetMetadataError: 'Old metadata error',
            subnetMetadataErrorGeneration: 2,
            subnetTradeError: 'Old trade error',
            subnetTradeErrorGeneration: 2,
            portfolioReadyGeneration: null,
            portfolioChainError: 'Old portfolio error',
            portfolioChainErrorGeneration: 2,
            taoUsdReadyGeneration: null,
            taoUsdErrorGeneration: 2,
        };

        expect(getNetworkSwitchReadiness(staleErrors)).toEqual({ status: 'waiting' });
        expect(
            getNetworkSwitchReadiness({ ...staleErrors, portfolioChainErrorGeneration: 3 })
        ).toEqual({ status: 'failed', message: 'Old portfolio error' });
        // A price error never fails the switch: it only settles the price.
        expect(getNetworkSwitchReadiness({ ...staleErrors, taoUsdErrorGeneration: 3 })).toEqual({
            status: 'waiting',
        });
        expect(
            getNetworkSwitchReadiness({ ...staleErrors, subnetTradeErrorGeneration: 3 })
        ).toEqual({ status: 'failed', message: 'Old trade error' });
    });
});
