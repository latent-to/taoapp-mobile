import {
    initialRevealPhase,
    reduceRevealPhase,
    type RevealEvent,
    type RevealPhase,
} from '@/src/lib/reveal-secret-phase';

function run(events: RevealEvent[], from: RevealPhase = initialRevealPhase): RevealPhase {
    return events.reduce(reduceRevealPhase, from);
}

const granted: RevealEvent = { type: 'access-granted', read: 1 };
const readOk = (appActive: boolean, read = 1): RevealEvent => ({
    type: 'read-succeeded',
    read,
    secret: 'pulp panda syrup',
    isPhrase: true,
    appActive,
});

describe('reveal phase transitions', () => {
    it('never opens the unprotected door on a transient native failure', () => {
        expect(
            run([{ type: 'capability-checked', available: false, reason: 'unavailable' }])
        ).toEqual(initialRevealPhase);
        expect(run([{ type: 'challenge-failed', reason: 'unavailable' }])).toEqual({
            kind: 'gate',
            error: 'Could not confirm it is you. Try again.',
        });
    });

    it('opens the unprotected door only on a definitive "nothing enrolled"', () => {
        expect(
            run([{ type: 'capability-checked', available: false, reason: 'not-configured' }])
        ).toEqual({ kind: 'unprotected' });
        expect(run([{ type: 'challenge-failed', reason: 'not-configured' }])).toEqual({
            kind: 'unprotected',
        });
    });

    it('lets a late capability answer change nothing once past the gate', () => {
        const past = run([granted]);
        expect(
            reduceRevealPhase(past, {
                type: 'capability-checked',
                available: false,
                reason: 'not-configured',
            })
        ).toEqual(past);
    });

    it('leaves no error behind a cancelled challenge', () => {
        expect(run([{ type: 'challenge-failed', reason: 'cancelled' }])).toEqual({
            kind: 'gate',
            error: null,
        });
    });

    it('reveals only through a granted read with the app in front', () => {
        expect(run([granted, readOk(true)]).kind).toBe('revealed');
        // A read result with no grant before it is noise, not a reveal.
        expect(run([readOk(true)])).toEqual(initialRevealPhase);
    });

    it('parks a read that lands behind the Face ID overlay, then promotes it', () => {
        const parked = run([granted, readOk(false)]);
        expect(parked.kind).toBe('pending-reveal');
        expect(reduceRevealPhase(parked, { type: 'app-state', status: 'active' }).kind).toBe(
            'revealed'
        );
    });

    it('survives the overlay flap but drops on a real backgrounding', () => {
        const parked = run([granted, readOk(false)]);
        expect(reduceRevealPhase(parked, { type: 'app-state', status: 'inactive' })).toEqual(
            parked
        );
        expect(reduceRevealPhase(parked, { type: 'app-state', status: 'background' })).toEqual({
            kind: 'gate',
            error: null,
        });
    });

    it('wipes a shown secret the moment the app resigns, either way', () => {
        const shown = run([granted, readOk(true)]);
        for (const status of ['inactive', 'background'] as const) {
            expect(reduceRevealPhase(shown, { type: 'app-state', status })).toEqual({
                kind: 'gate',
                error: null,
            });
        }
    });

    it('drops an in-flight read on backgrounding, so the late result cannot reveal', () => {
        const backgrounded = run([granted, { type: 'app-state', status: 'background' }]);
        expect(backgrounded).toEqual({ kind: 'gate', error: null });
        // The read issued under the dropped grant resolves later: noise, not a reveal.
        const late = reduceRevealPhase(backgrounded, readOk(true));
        expect(late).toEqual({ kind: 'gate', error: null });
        expect(reduceRevealPhase(late, { type: 'app-state', status: 'active' })).toEqual({
            kind: 'gate',
            error: null,
        });
    });

    it('never lets a read from a retired grant reveal under a newer challenge', () => {
        // Read 1 starts, the app backgrounds, the person returns and passes a new
        // challenge (read 2) — and only then does read 1 resolve.
        const secondGrant = run([
            granted,
            { type: 'app-state', status: 'background' },
            { type: 'app-state', status: 'active' },
            { type: 'access-granted', read: 2 },
        ]);
        expect(secondGrant).toEqual({ kind: 'reading', read: 2 });
        expect(reduceRevealPhase(secondGrant, readOk(true, 1))).toEqual(secondGrant);
        expect(reduceRevealPhase(secondGrant, { type: 'read-missing', read: 1 })).toEqual(
            secondGrant
        );
        expect(reduceRevealPhase(secondGrant, readOk(true, 2)).kind).toBe('revealed');
    });

    it('keeps an in-flight read through the overlay flap', () => {
        expect(run([granted, { type: 'app-state', status: 'inactive' }]).kind).toBe('reading');
    });

    it('offers another try when storage fails, never "missing"', () => {
        expect(run([granted, { type: 'read-failed', read: 1 }])).toEqual({
            kind: 'gate',
            error: 'Could not read the secret. Try again.',
        });
        // A failure from a retired grant does not touch the new one.
        const secondGrant = run([
            granted,
            { type: 'app-state', status: 'background' },
            { type: 'access-granted', read: 2 },
        ]);
        expect(reduceRevealPhase(secondGrant, { type: 'read-failed', read: 1 })).toEqual(
            secondGrant
        );
    });

    it('says missing only while a read was actually running', () => {
        expect(run([granted, { type: 'read-missing', read: 1 }]).kind).toBe('missing');
        expect(run([{ type: 'read-missing', read: 1 }])).toEqual(initialRevealPhase);
    });

    it('accepts "Show anyway" from the unprotected door', () => {
        const unprotected = run([
            { type: 'capability-checked', available: false, reason: 'not-configured' },
        ]);
        expect(reduceRevealPhase(unprotected, granted).kind).toBe('reading');
    });
});
