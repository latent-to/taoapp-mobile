import {
    BLOCK_EMISSION_RUNTIME_METHOD,
    fetchHalvingSnapshot,
    formulaEmissionRao,
    halvingEra,
    halvingThreshold,
    isHalvingSnapshot,
    issuanceProgressBps,
    nextHalving,
    resolveEmission,
    totalIssuanceKey,
    TOTAL_SUPPLY_RAO,
    type HalvingChainReader,
} from '@/src/lib/halvings';

const TAO = 1_000_000_000n;
/** u64 little-endian hex, the way the chain stores a balance. */
const u64Hex = (value: bigint) => {
    let hex = '';
    for (let i = 0; i < 8; i++)
        hex += ((value >> BigInt(8 * i)) & 0xffn).toString(16).padStart(2, '0');
    return `0x${hex}`;
};

// Mainnet, block 9,198,325 (2026-10-02): the figures the screen was checked against.
const LIVE_ISSUANCE = 11_576_826_936_411_622n;

describe('halving thresholds', () => {
    it('pins the thresholds in exact rao', () => {
        expect(halvingThreshold(0)).toBe(0n);
        expect(halvingThreshold(1)).toBe(10_500_000n * TAO);
        expect(halvingThreshold(2)).toBe(15_750_000n * TAO);
        expect(halvingThreshold(3)).toBe(18_375_000n * TAO);
        expect(halvingThreshold(4)).toBe(19_687_500n * TAO);
    });

    it('counts a halving from the threshold rao itself, not one before', () => {
        expect(halvingEra(halvingThreshold(1) - 1n)).toBe(0);
        expect(halvingEra(halvingThreshold(1))).toBe(1);
        expect(halvingEra(halvingThreshold(2) - 1n)).toBe(1);
        expect(halvingEra(halvingThreshold(2))).toBe(2);
    });

    it('halves the formula reward at each threshold and stops at the cap', () => {
        expect(formulaEmissionRao(0n)).toBe(TAO);
        expect(formulaEmissionRao(halvingThreshold(1) - 1n)).toBe(TAO);
        expect(formulaEmissionRao(halvingThreshold(1))).toBe(TAO / 2n);
        expect(formulaEmissionRao(halvingThreshold(3))).toBe(TAO / 8n);
        expect(formulaEmissionRao(TOTAL_SUPPLY_RAO)).toBe(0n);
    });
});

describe('resolveEmission', () => {
    it('takes the runtime answer when it has one', () => {
        expect(resolveEmission(500_000_000n, LIVE_ISSUANCE)).toEqual({
            emissionRao: 500_000_000n,
            source: 'runtime',
        });
    });

    it('falls back to the formula when the API is missing', () => {
        expect(resolveEmission(null, LIVE_ISSUANCE)).toEqual({
            emissionRao: 500_000_000n,
            source: 'formula',
        });
    });

    it('treats a runtime zero below the cap as a failed calculation, not the end of issuance', () => {
        expect(resolveEmission(0n, LIVE_ISSUANCE)).toEqual({
            emissionRao: 500_000_000n,
            source: 'formula',
        });
    });
});

describe('nextHalving', () => {
    it('reads the live mainnet case', () => {
        const next = nextHalving({
            blockNumber: 9_198_325,
            issuanceRao: LIVE_ISSUANCE.toString(),
            emissionRao: '500000000',
            emissionSource: 'runtime',
        });
        expect(next).not.toBeNull();
        expect(next!.number).toBe(2);
        expect(next!.thresholdRao).toBe(15_750_000n * TAO);
        expect(next!.remainingRao).toBe(4_173_173_063_588_378n);
        // 4,173,173.063588378 τ at 0.5 τ a block, rounded up to a whole block.
        expect(next!.blocks).toBe(8_346_347n);
        expect(next!.etaMs).toBe(8_346_347 * 12_000);
        expect(next!.nextEmissionRao).toBe(250_000_000n);
    });

    it('has no next halving once the halved reward rounds to zero below the cap', () => {
        // Halving 30 leaves 19,557,774 rao to the cap, and 1 τ >> 30 is 0 rao.
        const issuance = halvingThreshold(30);
        expect(TOTAL_SUPPLY_RAO - issuance).toBe(19_557_774n);
        expect(formulaEmissionRao(issuance)).toBe(0n);
        expect(
            nextHalving({
                blockNumber: 1,
                issuanceRao: issuance.toString(),
                emissionRao: '0',
                emissionSource: 'formula',
            })
        ).toBeNull();
    });

    it('has no next halving once the cap is reached', () => {
        expect(
            nextHalving({
                blockNumber: 1,
                issuanceRao: TOTAL_SUPPLY_RAO.toString(),
                emissionRao: '0',
                emissionSource: 'formula',
            })
        ).toBeNull();
    });
});

describe('issuance progress', () => {
    it('rounds down and clamps', () => {
        expect(issuanceProgressBps(LIVE_ISSUANCE)).toBe(5512);
        expect(issuanceProgressBps(0n)).toBe(0);
        expect(issuanceProgressBps(TOTAL_SUPPLY_RAO + 1n)).toBe(10_000);
    });
});

describe('TotalIssuance key', () => {
    it('is twox128(SubtensorModule) ++ twox128(TotalIssuance), checked against mainnet', () => {
        expect(totalIssuanceKey()).toBe(
            '0x658faa385070e074c85bf6b568cf055557c875e4cff74148e4628f264b974c80'
        );
    });
});

describe('fetchHalvingSnapshot', () => {
    const reader = (overrides: Partial<HalvingChainReader> = {}): HalvingChainReader => ({
        getStorageRaw: async () => u64Hex(LIVE_ISSUANCE),
        callRuntime: async method => {
            expect(method).toBe(BLOCK_EMISSION_RUNTIME_METHOD);
            return u64Hex(500_000_000n);
        },
        getBlockNumber: async () => 9_198_325,
        ...overrides,
    });

    it('decodes issuance and the runtime reward', async () => {
        await expect(fetchHalvingSnapshot(reader())).resolves.toEqual({
            blockNumber: 9_198_325,
            issuanceRao: LIVE_ISSUANCE.toString(),
            emissionRao: '500000000',
            emissionSource: 'runtime',
        });
    });

    it('falls back to the formula when the runtime call throws', async () => {
        const snapshot = await fetchHalvingSnapshot(
            reader({
                callRuntime: async () => {
                    throw new Error('RPC Error: method not found (-32601)');
                },
            })
        );
        expect(snapshot.emissionRao).toBe('500000000');
        expect(snapshot.emissionSource).toBe('formula');
    });

    it('fails rather than show zero issuance when the value is absent', async () => {
        await expect(
            fetchHalvingSnapshot(reader({ getStorageRaw: async () => null }))
        ).rejects.toThrow(/TotalIssuance/);
    });

    it('fails when issuance cannot be read', async () => {
        await expect(
            fetchHalvingSnapshot(
                reader({
                    getStorageRaw: async () => {
                        throw new Error('offline');
                    },
                })
            )
        ).rejects.toThrow('offline');
    });
});

describe('isHalvingSnapshot', () => {
    it('accepts a snapshot and rejects floats or unknown sources', () => {
        const good = {
            blockNumber: 1,
            issuanceRao: '1',
            emissionRao: '1',
            emissionSource: 'runtime',
        };
        expect(isHalvingSnapshot(good)).toBe(true);
        expect(isHalvingSnapshot({ ...good, issuanceRao: '1.5' })).toBe(false);
        expect(isHalvingSnapshot({ ...good, emissionSource: 'api' })).toBe(false);
        expect(isHalvingSnapshot(null)).toBe(false);
    });
});
