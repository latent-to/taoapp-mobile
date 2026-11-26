/**
 * Unit tests for sentry-utils (captureError, captureWarning, syncWalletContext).
 * @sentry/react-native is mapped to a manual mock in jest.config.js.
 */

import * as Sentry from '@sentry/react-native';
import { captureError, captureWarning, syncWalletContext } from '../sentry-utils';

beforeEach(() => {
    jest.clearAllMocks();
});

describe('captureError', () => {
    it('passes Error through to captureException with tags and fingerprint', () => {
        const err = new Error('boom');
        captureError(err, 'transaction', 'transfer', { wallet_type: 'in_app' });

        expect(Sentry.captureException).toHaveBeenCalledTimes(1);
        expect(Sentry.captureException).toHaveBeenCalledWith(err, {
            tags: { area: 'transaction', context: 'transfer' },
            fingerprint: ['transaction', 'transfer', 'boom'],
            extra: { wallet_type: 'in_app' },
        });
    });

    it('wraps non-Error values in Error and uses string in fingerprint', () => {
        captureError('string fail', 'auth', 'authenticate_failed');

        expect(Sentry.captureException).toHaveBeenCalledTimes(1);
        const [passedErr, opts] = (Sentry.captureException as jest.Mock).mock.calls[0];
        expect(passedErr).toBeInstanceOf(Error);
        expect((passedErr as Error).message).toBe('string fail');
        expect(opts).toMatchObject({
            tags: { area: 'auth', context: 'authenticate_failed' },
            fingerprint: ['auth', 'authenticate_failed', 'string fail'],
        });
    });
});

describe('captureWarning', () => {
    it('calls captureMessage with warning level, tags, and fingerprint', () => {
        captureWarning('RPC timeout: chain_getBlock', 'subtensor', {
            method: 'chain_getBlock',
            timeout_ms: 30000,
        });

        expect(Sentry.captureMessage).toHaveBeenCalledWith('RPC timeout: chain_getBlock', {
            level: 'warning',
            tags: { area: 'subtensor' },
            fingerprint: ['subtensor', 'RPC timeout: chain_getBlock'],
            extra: { method: 'chain_getBlock', timeout_ms: 30000 },
        });
    });

    it('omits extra when empty object', () => {
        captureWarning('x', 'subtensor', {});

        expect(Sentry.captureMessage).toHaveBeenCalledWith('x', {
            level: 'warning',
            tags: { area: 'subtensor' },
            fingerprint: ['subtensor', 'x'],
            extra: undefined,
        });
    });

    it('omits extra when not provided', () => {
        captureWarning('x', 'wallet');

        expect(Sentry.captureMessage).toHaveBeenCalledWith('x', {
            level: 'warning',
            tags: { area: 'wallet' },
            fingerprint: ['wallet', 'x'],
            extra: undefined,
        });
    });
});

describe('diagnostic identity', () => {
    it('replaces address-bearing context with categories without changing Support ID', () => {
        syncWalletContext(['in_app', 'ledger', 'watch_only']);
        expect(Sentry.setContext).toHaveBeenCalledWith('wallets', {
            count: 3,
            sources: ['in_app', 'ledger', 'watch_only'],
        });
        syncWalletContext([]);
        expect(Sentry.setContext).toHaveBeenLastCalledWith('wallets', { count: 0, sources: [] });
        expect(Sentry.setUser).not.toHaveBeenCalled();
    });
});
