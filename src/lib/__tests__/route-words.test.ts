import { SIGN_WORDS, routeSlideWords } from '../route-words';
import type { StageKind } from '../route-calls';

const SEND = { slide: 'Slide to send', release: 'Release to send' };

describe('routeSlideWords', () => {
    it('names the first step of a route that waits, on every slider alike', () => {
        const approval = { slide: 'Slide to start approval', release: 'Release to start approval' };
        expect(routeSlideWords('open-multisig', SEND)).toEqual(approval);
        // The second operation a signatory multisig opens is an approval to start too.
        expect(routeSlideWords('open-step', SEND)).toEqual(approval);
        expect(routeSlideWords('announce', SEND)).toEqual({
            slide: 'Slide to announce',
            release: 'Release to announce',
        });
    });

    it('keeps the page’s own words for a route that signs the call itself, or no route', () => {
        const own: StageKind[] = ['submit', 'approve-multisig', 'execute-announced'];
        for (const stage of own) expect(routeSlideWords(stage, SEND)).toBe(SEND);
        expect(routeSlideWords(null, SEND)).toBe(SEND);
        expect(routeSlideWords(undefined, SEND)).toBe(SEND);
    });

    it('says signing where the page gives no words, and for a stage it does not know', () => {
        expect(routeSlideWords('submit')).toBe(SIGN_WORDS);
        expect(routeSlideWords('later-kind' as StageKind, SEND)).toBe(SEND);
        expect(SIGN_WORDS).toEqual({ slide: 'Slide to sign', release: 'Release to sign' });
    });
});
