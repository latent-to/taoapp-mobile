import { ABOUT_LINKS, LEGAL_LINKS } from '@/src/lib/about-links';
import {
    fillCopy,
    splitCopy,
    visibleWelcomeSlides,
    WELCOME_LEGAL_COPY,
    WELCOME_SLIDES,
} from '../slides';

describe('the welcome slides', () => {
    it('shows every slide on a phone with a watch app, in the table’s order', () => {
        const slides = visibleWelcomeSlides({ hasWatchApp: true });
        expect(slides.map(slide => slide.id)).toEqual(WELCOME_SLIDES.map(slide => slide.id));
    });

    it('leaves only the watch out on a phone with no watch app to show', () => {
        const slides = visibleWelcomeSlides({ hasWatchApp: false }).map(slide => slide.id);
        expect(slides).toEqual(WELCOME_SLIDES.map(slide => slide.id).filter(id => id !== 'watch'));
    });

    it('says nothing about how many subnets there are', () => {
        for (const slide of WELCOME_SLIDES) {
            expect(`${slide.title} ${slide.body}`).not.toMatch(/\d+\s+subnets/i);
        }
    });

    it('fills placeholders and leaves unknown ones visible', () => {
        expect(fillCopy('+{amount} τ', { amount: '44.82' })).toBe('+44.82 τ');
        expect(fillCopy('{missing}', {})).toBe('{missing}');
    });
});

describe('the legal line under Welcome’s buttons', () => {
    it('links the documents About lists, from one place', () => {
        const aboutUrls = ABOUT_LINKS.map(link => link.url);
        expect(aboutUrls).toContain(LEGAL_LINKS.terms);
        expect(aboutUrls).toContain(LEGAL_LINKS.privacy);
        expect(LEGAL_LINKS.terms).toBe('https://wallet.tao.app/tos');
        expect(LEGAL_LINKS.privacy).toBe('https://wallet.tao.app/privacy');
    });

    it('places both links in its sentence, wherever a translation puts them', () => {
        const parts = splitCopy(WELCOME_LEGAL_COPY.sentence);
        const slots = parts
            .filter(part => 'slot' in part)
            .map(part => (part as { slot: string }).slot);
        expect(slots).toEqual(['terms', 'privacy']);
        expect(splitCopy('{privacy} first, then {terms}.')).toEqual([
            { slot: 'privacy' },
            { text: ' first, then ' },
            { slot: 'terms' },
            { text: '.' },
        ]);
    });
});
