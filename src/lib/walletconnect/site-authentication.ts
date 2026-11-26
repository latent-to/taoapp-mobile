/**
 * The fresh check before signing for a site, under the same rule as the app's own signatures
 * (2026-10-23): a key on this phone asks for biometrics or the PIN only when App Lock's
 * "Confirm transactions" is on — a site's transaction and a site's sign-in alike; a Ledger
 * never asks, its own screen is the confirmation. A phone with no screen lock has nothing to
 * ask, so the swipe alone signs there. Any other refusal says why, unless the person
 * cancelled it themselves.
 *
 * It runs inside the signing chokepoint (`signPayloadForSite`, `signBytesForSite`,
 * `signSitePayloadOnLedger`), not in the sheets, so no path signs for a site around it.
 */
import type {
    AppLockAuthenticationError,
    AppLockAuthenticationResult,
} from '@/src/lib/app-lock-authentication';

const REFUSALS: Partial<Record<AppLockAuthenticationError, string>> = {
    failed: 'Not recognised. Try again.',
    lockout: 'Too many attempts. Unlock your phone, then try again.',
    unavailable: 'Could not confirm it is you right now. Try again.',
};

export type SiteAuthentication = { ok: true } | { ok: false; message: string | null };

export async function authenticateForSite(
    requireFreshAuthentication: (prompt: string) => Promise<AppLockAuthenticationResult>,
    prompt: string
): Promise<SiteAuthentication> {
    const auth = await requireFreshAuthentication(prompt);
    if (auth.ok || auth.reason === 'not-configured') return { ok: true };
    return { ok: false, message: REFUSALS[auth.reason] ?? null };
}

/** The fresh check refused; `silent` when the person cancelled it themselves. */
export class SiteAuthenticationError extends Error {
    readonly silent: boolean;

    constructor(message: string | null) {
        super(message ?? 'Cancelled');
        this.name = 'SiteAuthenticationError';
        this.silent = message === null;
    }
}

/**
 * The fresh check when `confirm` asks for it, then the signing lease — taken the moment the
 * check answers, with no await between them, as `confirmTransactionIfRequired` does: a session
 * that locked under the prompt refuses the lease rather than signing on a stale one. Without
 * `confirm` the lease is taken at once, and a locked session refuses it just the same.
 */
export async function freshSiteLease<Lease>(
    requireFreshAuthentication: (prompt: string) => Promise<AppLockAuthenticationResult>,
    acquireLease: () => Lease,
    prompt: string,
    confirm = true
): Promise<Lease> {
    if (!confirm) return acquireLease();
    const auth = await authenticateForSite(requireFreshAuthentication, prompt);
    if (!auth.ok) throw new SiteAuthenticationError(auth.message);
    return acquireLease();
}

/** What a sheet says when signing for a site failed; null when the person cancelled. */
export function signingFailureText(error: unknown): string | null {
    if (error instanceof SiteAuthenticationError) return error.silent ? null : error.message;
    return error instanceof Error ? error.message : 'Could not sign';
}
