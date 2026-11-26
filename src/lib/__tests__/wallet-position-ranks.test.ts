import { everyPositionShows } from '@/src/lib/wallet/position-ranks';

describe('whether the wallet numbers its positions', () => {
    const measured = { rowStep: 61.5, room: 400 };

    it('needs no numbers for one position or none', () => {
        expect(everyPositionShows(0, { rowStep: null, room: null })).toBe(true);
        expect(everyPositionShows(1, { rowStep: null, room: null })).toBe(true);
    });

    it('keeps the numbers until the rows are measured', () => {
        expect(everyPositionShows(2, { rowStep: null, room: 400 })).toBe(false);
        expect(everyPositionShows(2, { rowStep: 61.5, room: null })).toBe(false);
    });

    it('drops them while the first position still shows at the end of the list', () => {
        // Seven positions: six steps (369) under 400 — the first still peeks out.
        expect(everyPositionShows(7, measured)).toBe(true);
    });

    it('numbers a list whose first position would be hidden whole', () => {
        // Eight positions: seven steps (430.5) — the first is gone under the tabs.
        expect(everyPositionShows(8, measured)).toBe(false);
        // Exactly at the edge, the first row is hidden whole.
        expect(everyPositionShows(2, { rowStep: 100, room: 100 })).toBe(false);
    });
});
