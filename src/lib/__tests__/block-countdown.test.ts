import {
    announcementMaturity,
    blocksLeft,
    blocksToWait,
    countdownLine,
    countdownWords,
    estimatedBlock,
} from '../block-countdown';

describe('a wait in blocks, in words', () => {
    it('is rounded up to the minute, never said shorter than it is', () => {
        expect(countdownWords(0)).toBe('now');
        expect(countdownWords(-3)).toBe('now');
        // One block is 12 s: still a minute to wait.
        expect(countdownWords(1)).toBe('1 min');
        expect(countdownWords(5)).toBe('1 min');
        expect(countdownWords(6)).toBe('2 min');
        expect(countdownWords(295)).toBe('59 min');
        expect(countdownWords(300)).toBe('1 h');
        expect(countdownWords(301)).toBe('1 h 1 min');
        // 23 h 59.8 min rounds up to a whole day.
        expect(countdownWords(7_199)).toBe('1 d');
    });

    it('past a day, in days and hours, the hours rounded up', () => {
        expect(countdownWords(7_200)).toBe('1 d');
        expect(countdownWords(7_201)).toBe('1 d 1 h');
        expect(countdownWords(50_400)).toBe('7 d');
    });

    it('counts from the last block read, and matures by the smallest delay', () => {
        expect(blocksLeft(110, 100)).toBe(10);
        expect(blocksLeft(100, 110)).toBe(0);
        expect(announcementMaturity(1_000, [7_200, 300])).toBe(1_300);
        expect(() => announcementMaturity(1_000, [])).toThrow();
    });
});

describe('a countdown that ticks', () => {
    it('estimates one block per block time since the read, never back', () => {
        expect(estimatedBlock(100, 1_000, 1_000)).toBe(100);
        expect(estimatedBlock(100, 1_000, 1_000 + 12_000 * 3 + 5)).toBe(103);
        expect(estimatedBlock(100, 5_000, 1_000)).toBe(100);
    });

    it('waits at least a block until a read says it can run; never for what cannot', () => {
        expect(blocksToWait(110, 100, 100)).toBe(10);
        expect(blocksToWait(110, 100, 130)).toBe(1);
        expect(blocksToWait(110, 110, 110)).toBe(0);
        expect(blocksToWait(Infinity, 100, 100)).toBe(Infinity);
    });

    it('says blocks and their time as the extension does', () => {
        expect(countdownLine(12)).toBe('~12 blocks (~2 min 24 s)');
        expect(countdownLine(1)).toBe('~1 block (~12 s)');
        expect(countdownLine(5)).toBe('~5 blocks (~1 min)');
        expect(countdownLine(7_200)).toBe('~7,200 blocks (~1 d)');
    });
});
