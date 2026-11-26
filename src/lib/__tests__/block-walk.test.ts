/**
 * The one block walk: reads run ahead of the visit, the visit is in height order, a
 * stop ends it, a failure fails at its own height.
 */
import { walkHeights } from '../block-walk';

const later = <T>(value: T, ms: number) =>
    new Promise<T>(resolve => setTimeout(resolve, ms, value));

describe('the block walk', () => {
    it('visits every height in order, though later reads answer first', async () => {
        const seen: number[] = [];
        const stopped = await walkHeights(
            10,
            15,
            height => later(height * 2, (16 - height) * 3),
            (height, value) => {
                expect(value).toBe(height * 2);
                seen.push(height);
                return 'go';
            }
        );
        expect(stopped).toBeNull();
        expect(seen).toEqual([10, 11, 12, 13, 14, 15]);
    });

    it('never reads more than its window ahead', async () => {
        let running = 0;
        let most = 0;
        await walkHeights(
            1,
            40,
            async height => {
                running += 1;
                most = Math.max(most, running);
                await later(null, 1);
                running -= 1;
                return height;
            },
            () => 'go',
            8
        );
        expect(most).toBe(8);
    });

    it('stops where the visit says, and finds the first in height order', async () => {
        const seen: number[] = [];
        const stopped = await walkHeights(
            1,
            20,
            height => later(height, height % 2 === 0 ? 1 : 5),
            height => {
                seen.push(height);
                return height >= 4 && height % 2 === 0 ? 'stop' : 'go';
            }
        );
        expect(stopped).toBe(4);
        expect(seen).toEqual([1, 2, 3, 4]);
    });

    it('fails at the height whose read failed, not at one read ahead', async () => {
        const seen: number[] = [];
        await expect(
            walkHeights(
                1,
                10,
                async height => {
                    if (height === 5) throw new Error('block 5');
                    return height;
                },
                height => {
                    seen.push(height);
                    return 'go';
                }
            )
        ).rejects.toThrow('block 5');
        expect(seen).toEqual([1, 2, 3, 4]);
    });

    it('walks nothing over an empty range', async () => {
        const read = jest.fn();
        await expect(walkHeights(5, 4, read, () => 'go')).resolves.toBeNull();
        expect(read).not.toHaveBeenCalled();
    });
});
