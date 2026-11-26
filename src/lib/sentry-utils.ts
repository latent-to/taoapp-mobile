/** Typed Sentry helpers: errors, warnings, wallet categories; tags + fingerprints for grouping. */

import * as Sentry from '@sentry/react-native';

type SentryArea = 'transaction' | 'subtensor' | 'auth' | 'wallet' | 'mcp';

export function captureError(
    error: unknown,
    area: SentryArea,
    context: string,
    extra?: Record<string, unknown>
) {
    const err = error instanceof Error ? error : new Error(String(error));
    Sentry.captureException(err, {
        tags: { area, context },
        fingerprint: [area, context, err.message],
        extra,
    });
}

export function captureWarning(message: string, area: SentryArea, extra?: Record<string, unknown>) {
    Sentry.captureMessage(message, {
        level: 'warning',
        tags: { area },
        fingerprint: [area, message],
        extra: extra && Object.keys(extra).length > 0 ? extra : undefined,
    });
}

/**
 * A warning line in Sentry Logs, not an event: for failures that must stay quiet on
 * screen (console.log never reaches Sentry — its console integration ships only warn
 * and error) yet still leave a remote trace.
 */
export function logWarning(message: string) {
    try {
        Sentry.logger.warn(message);
    } catch {
        // Sentry logger might not be initialized yet.
    }
}

export function syncWalletContext(sources: readonly string[]) {
    // Replace the old context rather than retaining any address-bearing fields.
    Sentry.setContext('wallets', { count: sources.length, sources: [...sources] });
}
