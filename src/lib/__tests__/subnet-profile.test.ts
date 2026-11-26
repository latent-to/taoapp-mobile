import { domainOf, initialsOf, splitRoadmapItem } from '@/src/lib/subnet-profile';

describe('splitRoadmapItem', () => {
    it('reads "Title: detail" as a titled row', () => {
        expect(splitRoadmapItem('Long Jobs: Extended operations and model training')).toEqual({
            title: 'Long Jobs',
            detail: 'Extended operations and model training',
        });
    });

    it('keeps an item whole when its colon sits deep in the sentence', () => {
        const item =
            'Expanding the platform to many more regions and providers worldwide: phase two';
        expect(splitRoadmapItem(item)).toEqual({ title: item, detail: null });
    });

    it('keeps an item without a colon whole', () => {
        expect(splitRoadmapItem('  Mainnet launch  ')).toEqual({
            title: 'Mainnet launch',
            detail: null,
        });
    });
});

describe('initialsOf', () => {
    it('takes the first letters of the first two words', () => {
        expect(initialsOf('Jon Durbin')).toBe('JD');
        expect(initialsOf('ada lovelace byron')).toBe('AL');
        expect(initialsOf('Cher')).toBe('C');
    });
});

describe('domainOf', () => {
    it('shows the host a link leads to', () => {
        expect(domainOf('https://www.chutes.ai/research?x=1')).toBe('chutes.ai');
        expect(domainOf('docs.chutes.ai/guide')).toBe('docs.chutes.ai');
    });
});
