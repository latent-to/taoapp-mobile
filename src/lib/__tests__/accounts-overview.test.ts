import {
    accountRow,
    forEachLimited,
    overviewReadAddresses,
    portfolioPageReady,
    portfolioTotal,
} from '../accounts-overview';
import { resolveSpotPrices } from '../swap/spot-prices';
import type { StakeInfo } from '../subtensor-ws-client';

const RAO = 1_000_000_000n;
const stake = (netuid: number, stakeRao: bigint) =>
    ({ netuid, hotkey: 'h', stakeRao }) as StakeInfo;
const spot = resolveSpotPrices({}, { '7': RAO / 4n }, true);
const NO_BASKETS = { redeemableRao: 0n, validators: 0 };
const ready = (
    unstakedRao: bigint,
    stakes: StakeInfo[],
    basket: { redeemableRao: bigint; validators: number } | null = NO_BASKETS
) =>
    accountRow({
        snapshot: { stakeInfo: stakes, unstakedRao, basket, observedAt: 1 },
        failed: false,
        spot,
        minStakeRao: null,
        chainPricesObservedAt: 1,
        screenerObservedAt: 1,
    });

describe('which accounts the overview reads', () => {
    it('reads every shown account but the active one, once each, in a stable order', () => {
        expect(
            overviewReadAddresses(
                [
                    { address: '5C' },
                    { address: '5A', hiddenFromPortfolio: true },
                    { address: '5B' },
                    { address: '5Active' },
                    { address: '5B' },
                ],
                '5Active'
            )
        ).toEqual(['5B', '5C']);
    });
});

describe('reading a few accounts at a time', () => {
    it('never runs more than the limit at once, and one failure stops nothing', async () => {
        let running = 0;
        let peak = 0;
        const done: number[] = [];
        await forEachLimited([1, 2, 3, 4, 5, 6, 7, 8, 9], 4, async item => {
            running += 1;
            peak = Math.max(peak, running);
            await new Promise(resolve => setImmediate(resolve));
            running -= 1;
            if (item === 3) throw new Error('socket');
            done.push(item);
        });
        expect(peak).toBe(4);
        expect(done.sort()).toEqual([1, 2, 4, 5, 6, 7, 8, 9]);
    });
});

describe('an account row', () => {
    it('loads until read, offers Retry when the read failed with nothing kept', () => {
        const base = { spot, minStakeRao: null, chainPricesObservedAt: 1, screenerObservedAt: 1 };
        expect(accountRow({ ...base, snapshot: null, failed: false })).toEqual({ kind: 'loading' });
        expect(accountRow({ ...base, snapshot: null, failed: true })).toEqual({ kind: 'failed' });
        // Figures kept from before win over a failed refresh.
        expect(
            accountRow({
                ...base,
                snapshot: {
                    stakeInfo: [],
                    unstakedRao: RAO,
                    basket: { redeemableRao: 0n, validators: 0 },
                    observedAt: 1,
                },
                failed: true,
            }).kind
        ).toBe('ready');
    });

    it('is valued exactly as the wallet values it', () => {
        const row = ready(RAO, [stake(7, 4n * RAO), stake(0, 2n * RAO)]);
        expect(row.kind === 'ready' && row.valuation.totalRao).toBe(4n * RAO);
    });
});

describe('the portfolio total', () => {
    it('sums every account in rao', () => {
        expect(portfolioTotal([ready(RAO, [stake(7, 4n * RAO)]), ready(3n, [])])).toEqual({
            kind: 'ready',
            totalRao: 2n * RAO + 3n,
            knownRao: 2n * RAO + 3n,
        });
        expect(portfolioTotal([])).toEqual({ kind: 'ready', totalRao: 0n, knownRao: 0n });
    });

    it('states no figure while any account is still loading', () => {
        expect(portfolioTotal([ready(RAO, []), { kind: 'loading' }])).toEqual({ kind: 'loading' });
    });

    it('has no whole when a holding has no price or an account failed — only what is known', () => {
        expect(portfolioTotal([ready(RAO, [stake(9, RAO)]), ready(RAO, [])])).toEqual({
            kind: 'ready',
            totalRao: null,
            knownRao: 2n * RAO,
        });
        expect(portfolioTotal([ready(RAO, []), { kind: 'failed' }])).toEqual({
            kind: 'ready',
            totalRao: null,
            knownRao: RAO,
        });
    });
});

describe('the root baskets across accounts', () => {
    it('sum into the whole in rao, and an unread one leaves no whole', () => {
        const total = portfolioTotal([
            ready(RAO, [], { redeemableRao: 7n, validators: 1 }),
            ready(2n * RAO, [stake(7, 4n * RAO)], { redeemableRao: RAO + 1n, validators: 2 }),
        ]);
        expect(total).toEqual({
            kind: 'ready',
            totalRao: RAO + 7n + 2n * RAO + RAO + RAO + 1n,
            knownRao: RAO + 7n + 2n * RAO + RAO + RAO + 1n,
        });
        expect(portfolioTotal([ready(RAO, []), ready(RAO, [], null)])).toEqual({
            kind: 'ready',
            totalRao: null,
            knownRao: 2n * RAO,
        });
    });
});

describe('when the portfolio page shows', () => {
    const keptCopy = accountRow({
        snapshot: {
            stakeInfo: [],
            unstakedRao: RAO,
            basket: NO_BASKETS,
            observedAt: 1,
            kept: true,
        },
        failed: false,
        spot,
        minStakeRao: null,
        chainPricesObservedAt: 1,
        screenerObservedAt: 1,
    });

    it('opens at once on a last good copy of any account, the rest filling in', () => {
        expect(portfolioPageReady([{ kind: 'loading' }, keptCopy])).toBe(true);
        expect(portfolioPageReady([keptCopy, { kind: 'failed' }, { kind: 'loading' }])).toBe(true);
    });

    it('with nothing kept, waits until every account has answered, live or failed', () => {
        expect(portfolioPageReady([{ kind: 'loading' }, { kind: 'loading' }])).toBe(false);
        // One live answer, or one failure, is not the page: the others are still out.
        expect(portfolioPageReady([{ kind: 'loading' }, ready(RAO, [])])).toBe(false);
        expect(portfolioPageReady([{ kind: 'loading' }, { kind: 'failed' }])).toBe(false);
        expect(portfolioPageReady([ready(RAO, []), { kind: 'failed' }])).toBe(true);
        expect(portfolioPageReady([])).toBe(true);
    });
});
