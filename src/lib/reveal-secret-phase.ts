/**
 * Every legal state of the reveal screen, and every legal way to move between
 * them, in one pure function.
 *
 * The screen itself is async glue — it awaits the challenge and the storage
 * read, and forwards what happened as events. All the judgement lives here,
 * where a unit test can walk any sequence: an event that arrives in the wrong
 * phase changes nothing, and no sequence reaches `revealed` except through a
 * passed challenge followed by a read that landed with the app in front.
 *
 * `pending-reveal` holds a read that lands while the Face ID overlay is still
 * dismissing: `active` promotes it, `background` drops it — a pure, testable
 * sequence, so no suspended continuation pins the secret in a closure.
 * A real backgrounding drops an in-flight read the same way: whoever opens the
 * app later meets the gate, never a secret fetched under an hours-old grant.
 */
import type { AppLockAuthenticationError } from '@/src/lib/app-lock-authentication';

export type RevealPhase =
    | { kind: 'gate'; error: string | null }
    /** The device has no biometrics and no passcode — there is nobody to challenge. */
    | { kind: 'unprotected' }
    /** `read` names the grant this read runs under; only its own answer counts. */
    | { kind: 'reading'; read: number }
    /** Read finished while the app was not front; held unrendered until 'active'. */
    | { kind: 'pending-reveal'; secret: string; isPhrase: boolean }
    | { kind: 'revealed'; secret: string; isPhrase: boolean }
    /** Secure storage had nothing for this account — say so, never spin. */
    | { kind: 'missing' };

export type RevealAppState = 'active' | 'inactive' | 'background';

export type RevealEvent =
    | {
          type: 'capability-checked';
          available: boolean;
          reason?: 'not-configured' | 'unavailable';
      }
    /**
     * The system challenge passed — or the unprotected door's "Show anyway". `read` is a
     * fresh number per grant; the read started under it reports back with the same one.
     */
    | { type: 'access-granted'; read: number }
    | { type: 'challenge-failed'; reason: AppLockAuthenticationError }
    | {
          type: 'read-succeeded';
          read: number;
          secret: string;
          isPhrase: boolean;
          appActive: boolean;
      }
    | { type: 'read-missing'; read: number }
    /** Storage failed to answer: the secret may well be there, so offer another try. */
    | { type: 'read-failed'; read: number }
    | { type: 'app-state'; status: RevealAppState };

export const initialRevealPhase: RevealPhase = { kind: 'gate', error: null };

export function reduceRevealPhase(phase: RevealPhase, event: RevealEvent): RevealPhase {
    switch (event.type) {
        case 'capability-checked':
            // Only the definitive "nothing is enrolled" opens the unprotected door,
            // and only from the gate. 'unavailable' can be a one-off native failure
            // on a fully protected device — downgrading on it would turn a hiccup
            // into an unauthenticated reveal.
            return phase.kind === 'gate' && !event.available && event.reason === 'not-configured'
                ? { kind: 'unprotected' }
                : phase;

        case 'access-granted':
            return phase.kind === 'gate' || phase.kind === 'unprotected'
                ? { kind: 'reading', read: event.read }
                : phase;

        case 'challenge-failed': {
            if (phase.kind !== 'gate') return phase;
            if (event.reason === 'not-configured') return { kind: 'unprotected' };
            if (event.reason === 'cancelled') return { kind: 'gate', error: null };
            return { kind: 'gate', error: 'Could not confirm it is you. Try again.' };
        }

        case 'read-succeeded': {
            // A read from a retired grant — dropped by a backgrounding, then
            // overtaken by a fresh challenge — must not reveal under the new one.
            if (phase.kind !== 'reading' || phase.read !== event.read) return phase;
            const shown = { secret: event.secret, isPhrase: event.isPhrase };
            return event.appActive
                ? { kind: 'revealed', ...shown }
                : { kind: 'pending-reveal', ...shown };
        }

        case 'read-missing':
            return phase.kind === 'reading' && phase.read === event.read
                ? { kind: 'missing' }
                : phase;

        case 'read-failed':
            return phase.kind === 'reading' && phase.read === event.read
                ? { kind: 'gate', error: 'Could not read the secret. Try again.' }
                : phase;

        case 'app-state': {
            if (event.status === 'active') {
                return phase.kind === 'pending-reveal'
                    ? { kind: 'revealed', secret: phase.secret, isPhrase: phase.isPhrase }
                    : phase;
            }
            // The OS snapshots the screen the moment the app resigns: a shown
            // secret is gone before that, and coming back costs a fresh challenge.
            if (phase.kind === 'revealed') return { kind: 'gate', error: null };
            // A parked or in-flight read survives 'inactive' — that is the Face ID
            // overlay dismissing — but a real backgrounding drops both: the late
            // read-succeeded then no-ops (its guard requires 'reading'), so the
            // next foreground shows the gate, never an hours-old secret. Android's
            // credential activity (API < 30) backgrounds the app during the
            // challenge, but that happens in 'gate', before 'reading', so a
            // legitimate challenge is never cancelled by this rule.
            if (
                (phase.kind === 'pending-reveal' || phase.kind === 'reading') &&
                event.status === 'background'
            ) {
                return { kind: 'gate', error: null };
            }
            return phase;
        }
    }
}
