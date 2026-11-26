import { estimateFeeForMode, swapFeeKey, traderFeeShareRao } from '../swap/fee';
import type { SwapCallPlan } from '../swap/snapshot';
import { SubtensorWSClient } from '../subtensor-ws-client';
import type { TransactionMethod } from '@/src/types/wallet';

const method: TransactionMethod = {
    moduleName: 'SubtensorModule',
    callName: 'add_stake',
    args: {},
};
const transferMethod: TransactionMethod = {
    moduleName: 'Balances',
    callName: 'transfer_keep_alive',
    args: {},
};
const batchedMethod: TransactionMethod = {
    moduleName: 'Utility',
    callName: 'batch_all',
    args: {},
};

const RELAY = { url: 'https://relay.example', feeAddress: 'relay-fees', feeRao: 210_000n };

/** Only the four members the fee path touches; the real context is a React value. */
function subtensor(overrides: Record<string, unknown> = {}) {
    return {
        estimateFeeRao: jest.fn(async () => 1_480_000n),
        estimateShieldWrapperFeeRao: jest.fn(async () => 3_000_000n),
        buildTransferMethod: jest.fn(() => transferMethod),
        buildBatchAllMethod: jest.fn(() => batchedMethod),
        ...overrides,
    } as unknown as Parameters<typeof estimateFeeForMode>[0];
}

describe('the batch a charged relay signs', () => {
    const builders = SubtensorWSClient.prototype;
    const CHARGED = {
        url: 'https://relay.example',
        feeAddress: '5CGFafirkRFzQRRtRqEXXgmGH91wVbsKRfdGxuqAAQb8kLUi',
        feeRao: 210_000n,
    };
    const payment = builders.buildTransferMethod({
        dest: CHARGED.feeAddress,
        amount: CHARGED.feeRao,
    });
    const swap = (hotkey: string, amount: string) =>
        builders.buildSwapStakeLimitMethod({
            hotkey,
            originNetuid: 1,
            destinationNetuid: 2,
            amount,
            limitPrice: '5',
            allowPartial: false,
        });
    // Past what a double holds exactly, so a conversion on the way would show.
    const first = swap('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', '9007199254740993');
    const second = swap('5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty', '2');
    const trade = builders.buildBatchAllMethod([first, second]);

    /** What the estimate priced, which the executor must sign (`staking-executor.test.ts`). */
    async function priced(
        tradeMethod: TransactionMethod,
        relay:
            typeof CHARGED | (Omit<typeof CHARGED, 'feeAddress'> & { feeAddress: null }) = CHARGED,
        mode: 'external' | 'off' = 'external'
    ) {
        const estimateFeeRao = jest.fn(
            async (_address: string, _method: TransactionMethod) => 1_480_000n
        );
        await estimateFeeForMode(
            subtensor({
                estimateFeeRao,
                buildTransferMethod: builders.buildTransferMethod,
                buildBatchAllMethod: builders.buildBatchAllMethod,
            }),
            { address: 'a', method: tradeMethod, mode, relay }
        );
        return estimateFeeRao.mock.calls[0][1];
    }

    it('carries the payment and every call of the trade in one batch, never a batch in a batch', async () => {
        // The chain refuses a batch directly inside a batch (`NoNestingCallFilter`): the trade
        // would pay its network fee and never run.
        await expect(priced(trade)).resolves.toEqual({
            moduleName: 'Utility',
            callName: 'batch_all',
            args: { calls: [payment, first, second] },
        });
    });

    it('keeps the two-call batch of a trade of one call', async () => {
        await expect(priced(first)).resolves.toEqual({
            moduleName: 'Utility',
            callName: 'batch_all',
            args: { calls: [payment, first] },
        });
    });

    it('leaves the reviewed trade as it was', async () => {
        const frozen = Object.freeze({
            ...trade,
            args: Object.freeze({ calls: Object.freeze([first, second]) as TransactionMethod[] }),
        });
        await expect(priced(frozen)).resolves.toEqual({
            moduleName: 'Utility',
            callName: 'batch_all',
            args: { calls: [payment, first, second] },
        });
    });

    it.each([
        ['charges nothing', { ...CHARGED, feeRao: 0n }],
        ['has nobody to pay', { ...CHARGED, feeAddress: null }],
    ])('signs the trade as it stands for a relay that %s', async (_name, relay) => {
        await expect(priced(trade, relay)).resolves.toBe(trade);
    });

    it('takes apart only the atomic batch the trade is made of', async () => {
        const other = { ...trade, callName: 'batch' };
        await expect(priced(other)).resolves.toEqual({
            moduleName: 'Utility',
            callName: 'batch_all',
            args: { calls: [payment, other] },
        });
    });

    it('prices no payment for a batch with nothing in it', async () => {
        await expect(priced(builders.buildBatchAllMethod([]))).rejects.toThrow(
            'A batch with no calls'
        );
    });

    it('does not touch the trade outside the relay', async () => {
        await expect(priced(trade, CHARGED, 'off')).resolves.toBe(trade);
    });
});

describe('the fee each mode actually costs', () => {
    it('prices a plain swap as the call and nothing else', async () => {
        const deps = subtensor();
        await expect(
            estimateFeeForMode(deps, { address: 'a', method, mode: 'off', relay: RELAY })
        ).resolves.toEqual({
            totalRao: 1_480_000n,
            wrapperRao: 0n,
            components: [{ kind: 'network', amountRao: 1_480_000n, payer: 'trader' }],
        });
        expect(deps.estimateFeeRao).toHaveBeenCalledWith('a', method, undefined);
        expect(deps.estimateShieldWrapperFeeRao).not.toHaveBeenCalled();
    });

    it('prices the relay over the batch that is actually signed', async () => {
        const deps = subtensor();
        await expect(
            estimateFeeForMode(deps, { address: 'a', method, mode: 'external', relay: RELAY })
        ).resolves.toEqual({
            totalRao: 1_480_000n + 210_000n,
            wrapperRao: 0n,
            // The relay's charge is inside the batch the trader signs: theirs to pay.
            components: [
                { kind: 'network', amountRao: 1_480_000n, payer: 'trader' },
                { kind: 'relay_charge', amountRao: 210_000n, payer: 'trader' },
            ],
        });
        // Pricing the bare call and adding the charge on top understates a trade that is
        // really a two-call batch.
        expect(deps.buildTransferMethod).toHaveBeenCalledWith({
            dest: 'relay-fees',
            amount: 210_000n,
        });
        expect(deps.buildBatchAllMethod).toHaveBeenCalledWith([transferMethod, method]);
        expect(deps.estimateFeeRao).toHaveBeenCalledWith('a', batchedMethod, undefined);
    });

    it.each([
        ['direct', 'trader'],
        ['personal', 'relay_account'],
    ] as const)(
        'prices %s as both extrinsics, the envelope paid by the %s',
        async (mode, payer) => {
            // The wrapper's fee compensates the author for decrypting; it does not make the
            // inner free, and the user pays for both — from the relay account in personal mode.
            const deps = subtensor();
            await expect(
                estimateFeeForMode(deps, { address: 'a', method, mode, relay: null })
            ).resolves.toEqual({
                totalRao: 1_480_000n + 3_000_000n,
                wrapperRao: 3_000_000n,
                components: [
                    { kind: 'network', amountRao: 1_480_000n, payer: 'trader' },
                    { kind: 'wrapper', amountRao: 3_000_000n, payer },
                ],
            });
            expect(deps.estimateShieldWrapperFeeRao).toHaveBeenCalledWith(
                'a',
                method,
                mode === 'personal' ? 'standard' : undefined,
                { address: 'a', profile: undefined }
            );
        }
    );

    it('uses the envelope price it is given — the one a relay was judged against', async () => {
        const deps = subtensor();
        const estimate = await estimateFeeForMode(deps, {
            address: 'a',
            method,
            mode: 'personal',
            relay: null,
            knownWrapperRao: 2_500_000n,
        });
        expect(estimate?.wrapperRao).toBe(2_500_000n);
        expect(estimate?.totalRao).toBe(1_480_000n + 2_500_000n);
        expect(deps.estimateShieldWrapperFeeRao).not.toHaveBeenCalled();
    });

    it('lists no charge for a relay that charges nothing', async () => {
        const estimate = await estimateFeeForMode(subtensor(), {
            address: 'a',
            method,
            mode: 'external',
            relay: { url: 'https://relay', feeRao: 0n, feeAddress: null },
        });
        expect(estimate?.components).toEqual([
            { kind: 'network', amountRao: 1_480_000n, payer: 'trader' },
        ]);
    });

    it('reports no fee rather than a partial one when either half is unknown', async () => {
        await expect(
            estimateFeeForMode(subtensor({ estimateFeeRao: jest.fn(async () => null) }), {
                address: 'a',
                method,
                mode: 'direct',
                relay: null,
            })
        ).resolves.toBeNull();
        await expect(
            estimateFeeForMode(
                subtensor({ estimateShieldWrapperFeeRao: jest.fn(async () => null) }),
                { address: 'a', method, mode: 'direct', relay: null }
            )
        ).resolves.toBeNull();
    });

    it('refuses to price the relay mode where no relay exists', async () => {
        await expect(
            estimateFeeForMode(subtensor(), {
                address: 'a',
                method,
                mode: 'external',
                relay: null,
            })
        ).resolves.toBeNull();
    });
});

describe("the trader's share of the fee", () => {
    const fee = { feeRao: 4_480_000n, wrapperFeeRao: 3_000_000n };

    it('leaves the wrapper to the relay account in personal mode', () => {
        expect(traderFeeShareRao(fee, 'personal')).toBe(1_480_000n);
    });

    it.each(['off', 'external', 'direct'] as const)('is the whole fee in %s mode', mode => {
        expect(traderFeeShareRao(fee, mode)).toBe(4_480_000n);
    });

    it('stays unknown while the fee is', () => {
        expect(traderFeeShareRao({ feeRao: null, wrapperFeeRao: 0n }, 'personal')).toBeNull();
    });
});

describe('the fee cache key', () => {
    const calls: readonly SwapCallPlan[] = [
        { call: 'addStake', hotkey: 'h', netuid: 1, amountRao: 1n },
    ];

    it('separates relays, because the charge is inside the signed batch', () => {
        const dearer = { ...RELAY, feeRao: RELAY.feeRao * 2n };
        const elsewhere = { ...RELAY, feeAddress: 'other-relay' };
        expect(swapFeeKey(calls, 'external', 'a', RELAY)).not.toBe(
            swapFeeKey(calls, 'external', 'a', dearer)
        );
        expect(swapFeeKey(calls, 'external', 'a', RELAY)).not.toBe(
            swapFeeKey(calls, 'external', 'a', elsewhere)
        );
        expect(swapFeeKey(calls, 'external', 'a', RELAY)).not.toBe(
            swapFeeKey(calls, 'external', 'a', null)
        );
    });

    it('separates batches whose composition differs, not only their first call', () => {
        const swapEntry: SwapCallPlan = {
            call: 'swapStakeLimit',
            hotkey: 'b',
            originNetuid: 5,
            destinationNetuid: 9,
            amountRao: 1n,
            limitPriceRao: '1',
            allowPartial: false,
        };
        const moveEntry: SwapCallPlan = {
            call: 'moveStakeLimit',
            originHotkey: 'a',
            destinationHotkey: 'b',
            originNetuid: 5,
            destinationNetuid: 9,
            amountRao: 1n,
            limitPriceRao: '1',
            allowPartial: false,
        };
        // A mixed batch is priced differently from two swaps, though both start the same.
        expect(swapFeeKey([swapEntry, moveEntry], 'off', 'a', null)).not.toBe(
            swapFeeKey([swapEntry, swapEntry], 'off', 'a', null)
        );
    });

    it('separates all four modes', () => {
        const keys = (['off', 'external', 'direct', 'personal'] as const).map(mode =>
            swapFeeKey(calls, mode, 'a', RELAY)
        );
        expect(new Set(keys).size).toBe(4);
    });

    it('separates signers, because the estimate is taken against their account', () => {
        expect(swapFeeKey(calls, 'direct', 'a', RELAY)).not.toBe(
            swapFeeKey(calls, 'direct', 'b', RELAY)
        );
    });

    it('does not separate amounts, which do not change what an extrinsic costs', () => {
        const larger: readonly SwapCallPlan[] = [
            { call: 'addStake', hotkey: 'h', netuid: 1, amountRao: 999_999n },
        ];
        expect(swapFeeKey(larger, 'direct', 'a', RELAY)).toBe(
            swapFeeKey(calls, 'direct', 'a', RELAY)
        );
    });
});
