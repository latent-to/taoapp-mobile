import { rangeHold, type RangeHeld } from '../market/range-hold';

const NET = 'finney';
const read = (data: number[], range: string, identity = NET) =>
    rangeHold<number, string>(null, { data, status: 'ready', identity, range });

describe('a range held while the next one loads', () => {
    const shown = read([1, 2], '2W').next as RangeHeld<number, string>;

    it('keeps the last range shown in place while the next one loads', () => {
        const view = rangeHold(shown, { data: [], status: 'loading', identity: NET, range: '3M' });
        expect(view).toMatchObject({ holding: true, failedOver: false, data: [1, 2], range: '2W' });
    });

    it('lets the next range take its place once it lands', () => {
        const view = rangeHold(shown, { data: [5], status: 'ready', identity: NET, range: '3M' });
        expect(view).toMatchObject({ holding: false, data: [5], range: '3M' });
        expect(view.next).toEqual({ identity: NET, data: [5], range: '3M' });
    });

    it('keeps its layout when the next range fails, for the failure to be said over it', () => {
        const view = rangeHold(shown, { data: [], status: 'failed', identity: NET, range: '3M' });
        expect(view).toMatchObject({ holding: false, failedOver: true, data: [1, 2], range: '2W' });
    });

    it('holds nothing on another network: it loads from nothing', () => {
        const view = rangeHold(shown, {
            data: [],
            status: 'loading',
            identity: 'testnet',
            range: '2W',
        });
        expect(view).toMatchObject({ holding: false, failedOver: false, data: [], range: '2W' });
    });

    it('holds nothing before anything was shown', () => {
        expect(
            rangeHold<number, string>(null, {
                data: [],
                status: 'loading',
                identity: NET,
                range: '2W',
            }).holding
        ).toBe(false);
    });
});
