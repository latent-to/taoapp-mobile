/**
 * Dust is a display decision: the data stays full — the chain client filters nothing, the
 * swap controller hands every position on, every total counts everything — and only what a
 * screen draws, or a side stands on, reads the visible split.
 *
 * The swap controller's half of this (every position handed on, the visible split, no side
 * stood on dust) is in `src/contexts/__tests__/swap-controller.test.ts`; the swap form's (the
 * pickers' shelf, the flip, the dust CTA, the held figures, the pair Simple offers) is in
 * `src/components/swap/__tests__/swap-form.test.ts`.
 */
import { SubtensorWSClient } from '@/src/lib/subtensor-ws-client';
import { valueHoldings } from '@/src/lib/holdings-valuation';

const TAO = 1_000_000_000n;
const MIN_STAKE = 2_000_000n;
const ACCOUNT = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const VALIDATOR_A = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const VALIDATOR_B = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';

describe('dust is a display decision', () => {
    describe('the chain client', () => {
        const STAKE_INFO_TYPE =
            'Vec<(AccountId32, AccountId32, Compact<u16>, Compact<u64>, Compact<u64>, Compact<u64>, Compact<u64>, Compact<u64>, bool)>';
        let client: SubtensorWSClient;
        let call: jest.Mock;
        beforeEach(() => {
            client = new SubtensorWSClient();
            call = jest.fn();
            const stubbed = client as unknown as {
                call: jest.Mock;
                getMinStakeTao: () => Promise<number>;
            };
            stubbed.call = call;
            stubbed.getMinStakeTao = async () => 0.002;
        });

        it('reports every position the chain holds, however small, to the rao', async () => {
            // The chain's own answer, encoded as the runtime API returns it: a real holding,
            // a holding of one rao, and an empty entry the chain still lists.
            const registry = (client as unknown as { registry: any }).registry;
            const entry = (hotkey: string, netuid: number, stakeRao: bigint) => [
                hotkey,
                ACCOUNT,
                netuid,
                stakeRao,
                0,
                0,
                0,
                0,
                true,
            ];
            call.mockResolvedValue(
                registry
                    .createType(STAKE_INFO_TYPE, [
                        entry(VALIDATOR_A, 5, 3n * TAO + 7n),
                        entry(VALIDATOR_B, 7, 1n),
                        entry(VALIDATOR_A, 9, 0n),
                    ])
                    .toHex()
            );

            const positions = await client.getStakeInfoForColdkeyStrict(ACCOUNT);

            expect(
                positions.map(item => ({
                    netuid: item.netuid,
                    hotkey: item.hotkey,
                    stakeRao: item.stakeRao,
                }))
            ).toEqual([
                { netuid: 5, hotkey: VALIDATOR_A, stakeRao: 3n * TAO + 7n },
                { netuid: 7, hotkey: VALIDATOR_B, stakeRao: 1n },
                { netuid: 9, hotkey: VALIDATOR_A, stakeRao: 0n },
            ]);
        });
    });

    describe('the wallet valuation', () => {
        it('hides dust rows while every total still counts them', () => {
            const valuation = valueHoldings({
                unstakedRao: TAO,
                stakes: [
                    // 3 alpha at 0.5 TAO: 1.5 TAO, drawn.
                    { netuid: 5, hotkey: VALIDATOR_A, stakeRao: 3n * TAO },
                    // 1,000 rao of alpha at 0.5 TAO: 500 rao, under the minimum — dust.
                    { netuid: 7, hotkey: VALIDATOR_B, stakeRao: 1_000n },
                ],
                basketRao: 0n,
                spot: {
                    rao: { '5': 500_000_000n, '7': 500_000_000n },
                    source: { '5': 'live', '7': 'live' },
                },
                minStakeRao: MIN_STAKE,
                chainPricesObservedAt: 1_000,
                screenerObservedAt: null,
                walletObservedAt: 1_000,
            });
            const whole = TAO + 1_500_000_000n + 500n;

            expect(valuation.subnets.map(row => row.netuid)).toEqual([5]);
            expect(valuation.dustSubnets.map(row => [row.netuid, row.taoValueRao])).toEqual([
                [7, 500n],
            ]);
            expect(valuation.knownRao).toBe(whole);
            expect(valuation.totalRao).toBe(whole);
            expect(valuation.positions.map(item => item.alphaRao)).toEqual([3n * TAO, 1_000n]);
        });
    });
});
