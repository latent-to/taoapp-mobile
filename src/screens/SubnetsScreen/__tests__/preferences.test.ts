/**
 * The subnets table's own preferences: what counts as "nothing chosen yet" on disk,
 * and that a choice made while the read is still in flight survives it.
 */
import { DEFAULT_VISIBLE_COLUMNS } from '../columns';
import {
    DEFAULT_SIMPLE_COLUMN,
    simpleColumnStore,
    visibleColumnsStore,
    tableSwipeHintSeenStore,
} from '../preferences';
import { getData, storeData } from '@/src/lib/storage';

jest.mock('@/src/lib/storage', () => ({
    getData: jest.fn(),
    storeData: jest.fn(),
}));

const readMock = getData as jest.MockedFunction<typeof getData>;
const writeMock = storeData as jest.MockedFunction<typeof storeData>;

describe('subnets table preferences', () => {
    beforeEach(() => {
        readMock.mockReset();
        writeMock.mockReset();
        writeMock.mockResolvedValue(undefined);
    });

    it('shows the defaults before the disk answers', () => {
        expect(visibleColumnsStore.getCached()).toEqual([...DEFAULT_VISIBLE_COLUMNS]);
        expect(simpleColumnStore.getCached()).toBe(DEFAULT_SIMPLE_COLUMN);
    });

    it('treats an empty column list on disk as nothing chosen', async () => {
        readMock.mockResolvedValue([] as never);

        await expect(visibleColumnsStore.load()).resolves.toEqual([...DEFAULT_VISIBLE_COLUMNS]);
    });

    it('keeps a choice made while the read is still in flight', async () => {
        let answer: (value: unknown) => void = () => {};
        readMock.mockReturnValue(
            new Promise(resolve => {
                answer = resolve;
            }) as never
        );

        const loading = simpleColumnStore.load();
        await simpleColumnStore.set('market_cap_tao');
        answer('emission_pct');
        await loading;

        expect(simpleColumnStore.getCached()).toBe('market_cap_tao');
        expect(writeMock).toHaveBeenCalledWith('subnet_screener_simple_column', 'market_cap_tao');
    });
});

describe('subnet swipe hint preference', () => {
    it('waits for hydration and persists acknowledgement under its own device key', async () => {
        readMock.mockResolvedValue(true as never);
        writeMock.mockResolvedValue(undefined);
        expect(tableSwipeHintSeenStore.getCached()).toBe(false);
        expect(tableSwipeHintSeenStore.isLoaded()).toBe(false);
        await expect(tableSwipeHintSeenStore.load()).resolves.toBe(true);
        expect(readMock).toHaveBeenCalledWith('subnet_table_swipe_hint_dismissed_v1');
        expect(tableSwipeHintSeenStore.isLoaded()).toBe(true);
        await expect(tableSwipeHintSeenStore.set(true)).resolves.toBe(true);
        expect(writeMock).toHaveBeenCalledWith('subnet_table_swipe_hint_dismissed_v1', true);
    });
});
