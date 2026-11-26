/**
 * One face for every signing slider: the precedence, the red ink only for what blocks or
 * failed, the shut slider, the cure on a tap, the fault strip for a cure elsewhere, the one
 * sentence and what is said aloud.
 */
import { signingSlider, type SigningSliderInput } from '../signing-slider';
import { CHECKING_ON_CHAIN } from '../pending-transactions';

const ready = { slide: 'Slide to swap', release: 'Release to swap' };
const base: SigningSliderInput = {
    flight: null,
    chainWait: null,
    gate: false,
    issue: null,
    attempt: null,
    ready,
    strip: true,
};
const face = (over: Partial<SigningSliderInput>) => signingSlider({ ...base, ...over });

const blocker = { word: 'Quote unavailable', cause: 'blocker' as const };
const route = {
    word: 'Not enough TAO on Testnet',
    cause: 'blocker' as const,
    route: true as const,
};
const todo = { word: 'Enter an amount', cause: 'todo' as const };
const wait = { word: 'Updating…', cause: 'wait' as const };
const failed = { word: 'Swap failed', cause: 'failed' as const, sentence: 'It failed.' };
const unconfirmed = {
    word: 'Not confirmed yet',
    cause: 'unconfirmed' as const,
    sentence: 'It may still land — check your history before trying again.',
};

describe('signingSlider', () => {
    it('is the ready words on a live slider when nothing stands', () => {
        expect(face({})).toMatchObject({
            slideLabel: 'Slide to swap',
            releaseLabel: 'Release to swap',
            labelTone: undefined,
            disabled: false,
            held: false,
            stripLine: null,
            sentence: null,
            announcement: null,
        });
    });

    it('ranks a flight, the chain, an open outcome, a blocker, a failure, then a wait', () => {
        const all = {
            flight: { word: 'Swap in progress' },
            chainWait: { sentence: 'Held.' },
            attempt: unconfirmed,
            issue: blocker,
        };
        expect(face(all).slideLabel).toBe('Swap in progress');
        expect(face({ ...all, flight: null }).slideLabel).toBe(CHECKING_ON_CHAIN);
        expect(face({ ...all, flight: null, chainWait: null }).slideLabel).toBe(
            'Not confirmed yet'
        );
        expect(face({ issue: blocker, attempt: failed }).slideLabel).toBe('Quote unavailable');
        expect(face({ issue: todo, attempt: failed }).slideLabel).toBe('Enter an amount');
        // A failure stays over a recompute that runs by itself.
        expect(face({ issue: wait, attempt: failed }).slideLabel).toBe('Swap failed');
        expect(face({ issue: wait }).slideLabel).toBe('Updating…');
    });

    it('is red only for what blocks or failed', () => {
        expect(face({ issue: blocker }).labelTone).toBe('error');
        expect(face({ issue: route }).labelTone).toBe('error');
        expect(face({ attempt: failed }).labelTone).toBe('error');
        expect(face({ issue: todo }).labelTone).toBeUndefined();
        expect(face({ issue: wait }).labelTone).toBeUndefined();
        expect(face({ attempt: unconfirmed }).labelTone).toBeUndefined();
        expect(face({ chainWait: { sentence: 'Held.' } }).labelTone).toBeUndefined();
    });

    it('shuts for what stands in the way, never for a failure over a ready form', () => {
        expect(face({ attempt: failed }).disabled).toBe(false);
        expect(face({ attempt: failed, issue: wait }).disabled).toBe(true);
        expect(face({ attempt: unconfirmed }).disabled).toBe(true);
        expect(face({ issue: todo }).disabled).toBe(true);
        expect(face({ gate: true })).toMatchObject({ disabled: true, slideLabel: 'Slide to swap' });
        expect(face({ chainWait: { sentence: 'Held.' } }).disabled).toBe(true);
    });

    it('holds the ready words through a quiet recompute, never over a blocker', () => {
        expect(face({ issue: wait, quietHold: true })).toMatchObject({
            slideLabel: 'Slide to swap',
            disabled: false,
            held: true,
        });
        expect(face({ quietHold: true })).toMatchObject({ disabled: false, held: true });
        expect(face({ issue: blocker, quietHold: true })).toMatchObject({
            slideLabel: 'Quote unavailable',
            disabled: true,
            held: false,
        });
    });

    it('puts a blocker cured elsewhere on the strip, and a route’s on the slider', () => {
        const press = jest.fn();
        const cured = { ...blocker, remedy: { press, hint: 'Asks again' } };
        expect(face({ issue: cured })).toMatchObject({
            stripLine: cured,
            onBlockedPress: press,
            accessibilityHint: 'Asks again',
        });
        expect(face({ issue: route }).stripLine).toBeNull();
        expect(face({ issue: blocker, strip: false }).stripLine).toBeNull();
        expect(face({ issue: todo }).stripLine).toBeNull();
        // A failure is cured by sliding again: it stays on the slider.
        expect(face({ attempt: failed }).stripLine).toBeNull();
    });

    it('carries a cure only for the issue it shows', () => {
        const press = jest.fn();
        expect(
            face({
                chainWait: { sentence: 'Held.' },
                issue: { ...blocker, remedy: { press, hint: 'h' } },
            }).onBlockedPress
        ).toBeUndefined();
    });

    it('keeps one sentence with its tone, an outcome not known yet over all', () => {
        expect(face({ attempt: unconfirmed, chainWait: { sentence: 'Held.' } }).sentence).toEqual({
            text: unconfirmed.sentence,
            tone: 'warning',
        });
        expect(face({ chainWait: { sentence: 'Held.' } }).sentence).toEqual({
            text: 'Held.',
            tone: 'info',
        });
        expect(face({ attempt: { ...failed, helpTopic: 'swap-fee-payer' } }).sentence).toEqual({
            text: 'It failed.',
            helpTopic: 'swap-fee-payer',
            tone: 'error',
        });
        expect(face({ issue: wait }).sentence).toBeNull();
    });

    it('puts above the slider, where there is no sheet, only what informs: an error is its word', () => {
        expect(face({ attempt: unconfirmed }).note?.tone).toBe('warning');
        expect(face({ chainWait: { sentence: 'Held.' } }).note).toEqual({
            text: 'Held.',
            tone: 'info',
        });
        expect(face({ attempt: failed }).note).toBeNull();
        expect(face({}).note).toBeNull();
    });

    it('speaks what matters, never a wait or a to-do', () => {
        expect(face({ issue: wait }).announcement).toBeNull();
        expect(face({ issue: todo }).announcement).toBeNull();
        expect(face({}).announcement).toBeNull();
        expect(face({ issue: blocker }).announcement).toBe('Quote unavailable');
        expect(face({ attempt: failed }).announcement).toBe('It failed.');
        expect(face({ chainWait: { sentence: 'Held.' } }).announcement).toBe('Held.');
        expect(face({ flight: { word: 'Swap in progress' } }).announcement).toBe(
            'Swap in progress'
        );
        expect(face({ attempt: unconfirmed, chainWait: { sentence: 'Held.' } }).announcement).toBe(
            unconfirmed.sentence
        );
    });
});
