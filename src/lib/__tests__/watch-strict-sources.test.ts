import { u8aToHex } from '@polkadot/util';
import { SubtensorWSClient } from '../subtensor-ws-client';
import { validateCurrentTaoMetrics } from '../watch-price-source';
import { advancePortfolioSourceObservations } from '../portfolio-source-observations';
import { validateSubnetScreenerForPortfolio } from '../watch-screener-source';

const ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

describe('strict watch-authoritative sources', () => {
    it('advances only the successful source during a partial portfolio refresh', () => {
        const current = { walletObservedAt: 100, screenerObservedAt: 200 };

        expect(
            advancePortfolioSourceObservations(
                current,
                { walletSucceeded: false, screenerSucceeded: true },
                300
            )
        ).toEqual({ walletObservedAt: 100, screenerObservedAt: 300 });
        expect(
            advancePortfolioSourceObservations(
                current,
                { walletSucceeded: true, screenerSucceeded: false },
                300
            )
        ).toEqual({ walletObservedAt: 300, screenerObservedAt: 200 });
    });

    it('accepts an empty screener but rejects malformed valuation fields', () => {
        expect(validateSubnetScreenerForPortfolio([])).toEqual([]);
        expect(() => validateSubnetScreenerForPortfolio({})).toThrow('response');
        expect(() =>
            validateSubnetScreenerForPortfolio([{ netuid: 1, price: Number.NaN }])
        ).toThrow('price');
        expect(() => validateSubnetScreenerForPortfolio([{ netuid: -1, price: 1 }])).toThrow(
            'netuid'
        );
    });

    it('does not convert an RPC balance failure into a valid zero', async () => {
        const client = new SubtensorWSClient();
        (client as unknown as { call: () => Promise<never> }).call = jest.fn(async () => {
            throw new Error('rpc unavailable');
        });

        await expect(client.getBalanceForColdkeyStrict(ADDRESS)).rejects.toThrow('rpc unavailable');
        await expect(client.getBalanceForColdkey(ADDRESS)).resolves.toBe(0);
    });

    it('keeps an absent System.Account entry as a legitimate strict zero', async () => {
        const client = new SubtensorWSClient();
        (client as unknown as { call: () => Promise<null> }).call = jest.fn(async () => null);

        await expect(client.getBalanceForColdkeyStrict(ADDRESS)).resolves.toBe(0);
    });

    it('rejects an undefined System.Account result as malformed', async () => {
        const client = new SubtensorWSClient();
        (client as unknown as { call: () => Promise<undefined> }).call = jest.fn(
            async () => undefined
        );

        await expect(client.getBalanceForColdkeyStrict(ADDRESS)).rejects.toThrow('Malformed');
    });

    it('decodes the production-shaped 56-byte Subtensor AccountInfo', async () => {
        const bytes = new Uint8Array(56);
        new DataView(bytes.buffer).setBigUint64(16, 1_500_000_000n, true);
        const client = new SubtensorWSClient();
        (client as unknown as { call: () => Promise<string> }).call = jest.fn(async () =>
            u8aToHex(bytes)
        );

        await expect(client.getBalanceForColdkeyStrict(ADDRESS)).resolves.toBe(1.5);
    });

    it('hands the free balance over in exact rao, past where a float can hold it', async () => {
        // 2^53 + 1 rao (~9.007M TAO): the first balance a JS number cannot carry exactly.
        const rao = 2n ** 53n + 1n;
        const bytes = new Uint8Array(56);
        new DataView(bytes.buffer).setBigUint64(16, rao, true);
        const client = new SubtensorWSClient();
        (client as unknown as { call: () => Promise<string> }).call = jest.fn(async () =>
            u8aToHex(bytes)
        );

        await expect(client.getBalanceRaoForColdkeyStrict(ADDRESS)).resolves.toBe(rao);
        await expect(client.getBalanceRaoForColdkeyStrict(ADDRESS)).resolves.not.toBe(
            BigInt(Number(rao))
        );
    });

    it('decodes free, reserved and frozen in exact rao, and an absent account as all zero', async () => {
        const bytes = new Uint8Array(56);
        const view = new DataView(bytes.buffer);
        view.setBigUint64(16, 7_000_000_000n, true);
        view.setBigUint64(24, 2_000_000_000n, true);
        view.setBigUint64(32, 3_000_000_001n, true);
        const client = new SubtensorWSClient();
        const call = jest.fn<Promise<string | null>, []>(async () => u8aToHex(bytes));
        (client as unknown as { call: typeof call }).call = call;

        await expect(client.getAccountBalancesRaoStrict(ADDRESS)).resolves.toEqual({
            free: 7_000_000_000n,
            reserved: 2_000_000_000n,
            frozen: 3_000_000_001n,
        });
        // The free balance stays what the other reads return.
        await expect(client.getBalanceRaoForColdkeyStrict(ADDRESS)).resolves.toBe(7_000_000_000n);
        call.mockResolvedValueOnce(null);
        await expect(client.getAccountBalancesRaoStrict(ADDRESS)).resolves.toEqual({
            free: 0n,
            reserved: 0n,
            frozen: 0n,
        });
    });

    it('reads the existential deposit from the runtime, and says unknown when it cannot', async () => {
        const u64 = (value: bigint) => {
            const bytes = new Uint8Array(8);
            new DataView(bytes.buffer).setBigUint64(0, value, true);
            return bytes;
        };
        const pallet = (name: string, constants: Record<string, Uint8Array>) => ({
            name: { toString: () => name },
            constants: Object.entries(constants).map(([constantName, bytes]) => ({
                name: { toString: () => constantName },
                value: { toU8a: () => bytes },
            })),
        });
        const client = new SubtensorWSClient();
        const load = jest.fn(async () => ({
            metadata: {
                asV14: {
                    pallets: [
                        pallet('SubtensorModule', { InitialMinStake: u64(2_000_000n) }),
                        pallet('Balances', { ExistentialDeposit: u64(500n) }),
                    ],
                },
            },
        }));
        (client as unknown as { ensureMetadataLoaded: typeof load }).ensureMetadataLoaded = load;

        await expect(client.getExistentialDepositRao()).resolves.toBe(500n);
        // One read of the constants serves the minimum stake as well.
        await expect(client.getMinStakeRao()).resolves.toBe(2_000_000n);

        const unreadable = new SubtensorWSClient();
        (
            unreadable as unknown as { ensureMetadataLoaded: () => Promise<never> }
        ).ensureMetadataLoaded = async () => {
            throw new Error('metadata unavailable');
        };
        await expect(unreadable.getExistentialDepositRao()).resolves.toBeNull();
    });

    it('rejects invalid addresses and truncated or trailing balance storage', async () => {
        const client = new SubtensorWSClient();
        const call = jest.fn<Promise<string>, []>();
        (client as unknown as { call: typeof call }).call = call;

        await expect(client.getBalanceForColdkeyStrict('invalid')).rejects.toThrow('Invalid');
        call.mockResolvedValueOnce(u8aToHex(new Uint8Array(55)));
        await expect(client.getBalanceForColdkeyStrict(ADDRESS)).rejects.toThrow('Malformed');
        call.mockResolvedValueOnce(u8aToHex(new Uint8Array(57)));
        await expect(client.getBalanceForColdkeyStrict(ADDRESS)).rejects.toThrow('Malformed');
    });

    it('keeps a SCALE-encoded empty stake vector as a legitimate empty result', async () => {
        const client = new SubtensorWSClient();
        (client as unknown as { call: () => Promise<string> }).call = jest.fn(async () => '0x00');

        await expect(client.getStakeInfoForColdkeyStrict(ADDRESS)).resolves.toEqual([]);
    });

    it('hands every position the chain reports to the caller, dust included', async () => {
        // The old alpha-count filter here compared alpha against a TAO threshold and
        // silently dropped real holdings on high-priced subnets. Dust is a question of
        // worth, so it is decided where prices exist (isDustHolding) — never here.
        const { TypeRegistry } = require('@polkadot/types');
        const registry = new TypeRegistry();
        const encoded = registry.createType(
            'Vec<(AccountId32, AccountId32, Compact<u16>, Compact<u64>, Compact<u64>, Compact<u64>, Compact<u64>, Compact<u64>, bool)>',
            [
                // 5 rao of alpha on a subnet: tiny as a count, but its worth is unknown here.
                [ADDRESS, ADDRESS, 5, 5, 0, 0, 0, 0, true],
                // 0.001 alpha: the position the old filter lost on a high-priced subnet.
                [ADDRESS, ADDRESS, 9, 1_000_000, 0, 0, 0, 0, true],
                // 5 rao on Root, below even the display floor: still reported.
                [ADDRESS, ADDRESS, 0, 5, 0, 0, 0, 0, true],
                [ADDRESS, ADDRESS, 7, 5_000_000, 0, 0, 0, 0, true],
            ]
        );
        const client = new SubtensorWSClient();
        (client as unknown as { call: () => Promise<string> }).call = jest.fn(async () =>
            u8aToHex(encoded.toU8a())
        );

        const result = await client.getStakeInfoForColdkeyStrict(ADDRESS);
        expect(result.map(item => item.netuid)).toEqual([5, 9, 0, 7]);
        expect(result.map(item => item.stakeRao)).toEqual([5n, 1_000_000n, 5n, 5_000_000n]);
    });

    it('rejects stake RPC, empty, and malformed results instead of reporting empty stake', async () => {
        const client = new SubtensorWSClient();
        const call = jest.fn<Promise<string>, []>();
        (client as unknown as { call: typeof call }).call = call;

        call.mockRejectedValueOnce(new Error('rpc unavailable'));
        await expect(client.getStakeInfoForColdkeyStrict(ADDRESS)).rejects.toThrow(
            'rpc unavailable'
        );
        call.mockResolvedValueOnce('0x');
        await expect(client.getStakeInfoForColdkeyStrict(ADDRESS)).rejects.toThrow('no data');
        call.mockResolvedValueOnce('0x04');
        await expect(client.getStakeInfoForColdkeyStrict(ADDRESS)).rejects.toThrow();
    });

    it('validates price, change, backend timestamp, and iPhone observation time', () => {
        expect(
            validateCurrentTaoMetrics(
                { price: 0, percent_change_24h: -2.5, timestamp: '2026-08-20T00:00:00Z' },
                123
            )
        ).toEqual({ priceUsd: 0, change24hPercent: -2.5, observedAt: 123 });

        expect(() =>
            validateCurrentTaoMetrics({
                price: Number.NaN,
                percent_change_24h: 0,
                timestamp: '2026-08-20',
            })
        ).toThrow('price');
        expect(() =>
            validateCurrentTaoMetrics({ price: -1, percent_change_24h: 0, timestamp: '2026-08-20' })
        ).toThrow('price');
        expect(() =>
            validateCurrentTaoMetrics({
                price: 1,
                percent_change_24h: Number.POSITIVE_INFINITY,
                timestamp: '2026-08-20',
            })
        ).toThrow('24h');
        expect(() =>
            validateCurrentTaoMetrics({ price: 1, percent_change_24h: 0, timestamp: 'not-a-date' })
        ).toThrow('timestamp');
    });
});
