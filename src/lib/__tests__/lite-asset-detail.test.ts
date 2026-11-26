import { selectAssetDetail } from '@/src/lib/lite-asset-detail';
import type { SwapPositionEntry } from '@/src/lib/swap/positions';

const RAO = 1_000_000_000n;
const position = (
    hotkey: string,
    netuid: number,
    alphaRao: bigint,
    taoValueRao: bigint | null = alphaRao / 2n
): SwapPositionEntry => ({ hotkey, netuid, alphaRao, taoValueRao });

const names = new Map([['5HotA', 'Alpha Validator']]);

describe('lite asset detail', () => {
    it('splits a subnet position by validator, largest stake first', () => {
        const detail = selectAssetDetail({
            positions: [
                position('5HotB', 7, (3n * RAO) / 2n),
                position('5HotA', 7, 4n * RAO),
                position('5HotA', 9, 100n * RAO), // another subnet — not this position
                position('5HotB', 7, RAO / 2n), // same validator twice on chain: one row here
            ],
            netuid: 7,
            nameByHotkey: names,
            minStakeRao: 1n,
        });

        expect(detail.isRoot).toBe(false);
        expect(detail.validators).toEqual([
            { hotkey: '5HotA', name: 'Alpha Validator', alphaRao: 4n * RAO, taoValueRao: 2n * RAO },
            { hotkey: '5HotB', name: '', alphaRao: 2n * RAO, taoValueRao: RAO },
        ]);
    });

    it('treats root stake as TAO itself', () => {
        const detail = selectAssetDetail({
            positions: [position('5HotA', 0, (5n * RAO) / 2n, (5n * RAO) / 2n)],
            netuid: 0,
            minStakeRao: 1n,
            nameByHotkey: names,
        });

        expect(detail.isRoot).toBe(true);
        expect(detail.validators[0].taoValueRao).toBe((5n * RAO) / 2n);
    });

    it('keeps an unpriced worth unknown, never zero', () => {
        const detail = selectAssetDetail({
            positions: [position('5HotA', 7, RAO, null), position('5HotA', 7, RAO)],
            netuid: 7,
            nameByHotkey: names,
            minStakeRao: 1n,
        });
        expect(detail.validators).toEqual([
            { hotkey: '5HotA', name: 'Alpha Validator', alphaRao: 2n * RAO, taoValueRao: null },
        ]);
        // Whichever row comes first.
        expect(
            selectAssetDetail({
                positions: [position('5HotA', 7, RAO), position('5HotA', 7, RAO, null)],
                netuid: 7,
                nameByHotkey: names,
                minStakeRao: 1n,
            }).validators[0].taoValueRao
        ).toBeNull();
    });

    it('drops empty rows and orders stake ties by hotkey for a stable list', () => {
        const detail = selectAssetDetail({
            positions: [
                position('5HotB', 7, RAO),
                position('5HotA', 7, RAO),
                position('5HotC', 7, 0n),
                position('5HotD', 7, RAO + 1n),
            ],
            netuid: 7,
            nameByHotkey: new Map(),
            minStakeRao: 1n,
        });

        expect(detail.validators.map(v => v.hotkey)).toEqual(['5HotD', '5HotA', '5HotB']);
    });

    it('keeps all rows when every validator alone is dust but their sum is not', () => {
        const detail = selectAssetDetail({
            positions: [position('5HotA', 7, 4n * RAO), position('5HotB', 7, 4n * RAO)].map(p => ({
                ...p,
                taoValueRao: 1_000_000n,
            })),
            netuid: 7,
            nameByHotkey: names,
            minStakeRao: 2_000_000n,
        });
        // An empty sheet under a nonzero header would explain nothing.
        expect(detail.validators.map(row => row.hotkey)).toEqual(['5HotA', '5HotB']);
    });

    it('hides a dust validator row by worth, keeping the rest', () => {
        const detail = selectAssetDetail({
            positions: [
                position('5HotA', 7, 4n * RAO),
                // Aggregated worth below the threshold: the row would draw as 0.0000.
                position('5HotB', 7, 1n),
            ],
            netuid: 7,
            nameByHotkey: names,
            minStakeRao: 2_000_000n,
        });
        expect(detail.validators.map(row => row.hotkey)).toEqual(['5HotA']);
    });
});
