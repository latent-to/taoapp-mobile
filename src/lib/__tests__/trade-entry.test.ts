import { swapOperationOffered } from '@/src/backendless/features';
import { FREE_TAO_SIDE, netuidSide, TRADE_ACTION_LABELS, tradeSides } from '@/src/lib/swap/sides';
import { offersWalletTrade, type WalletTradeCapability } from '@/src/lib/wallet-trade-capability';

const finney = { directStake: true, directTrade: true };
const stakeOnly = { directStake: true, directTrade: false };
const nothing = { directStake: false, directTrade: false };

describe('trade entry: one pair for every Buy and Sell', () => {
    it('buys a subnet with free TAO and sells it back into free TAO', () => {
        expect(tradeSides(7, 'buy')).toEqual({ source: FREE_TAO_SIDE, dest: netuidSide(7) });
        expect(tradeSides(7, 'sell')).toEqual({ source: netuidSide(7), dest: FREE_TAO_SIDE });
    });

    it('names the two actions once', () => {
        expect(TRADE_ACTION_LABELS).toEqual({ buy: 'Buy', sell: 'Sell' });
    });
});

describe('swapOperationOffered', () => {
    it('lets Root stake and unstake on stake alone, and asks for trade everywhere else', () => {
        expect(swapOperationOffered(stakeOnly, { onRoot: true, operation: 'stake' })).toBe(true);
        expect(swapOperationOffered(stakeOnly, { onRoot: true, operation: 'unstake' })).toBe(true);
        expect(swapOperationOffered(stakeOnly, { onRoot: true, operation: 'swap' })).toBe(false);
        expect(swapOperationOffered(stakeOnly, { onRoot: false, operation: 'stake' })).toBe(false);
        expect(swapOperationOffered(finney, { onRoot: false, operation: 'stake' })).toBe(true);
        expect(swapOperationOffered(nothing, { onRoot: true, operation: 'stake' })).toBe(false);
    });
});

describe('offersWalletTrade', () => {
    it.each<[WalletTradeCapability, boolean]>([
        ['ready', true],
        ['connect', true],
        ['reconnect', true],
        ['view-only', false],
    ])('offers the entry for %s: %s', (capability, offered) => {
        expect(offersWalletTrade(capability, finney, 7)).toBe(offered);
    });

    it('never leads to a swap the network will refuse', () => {
        expect(offersWalletTrade('ready', stakeOnly, 0)).toBe(true);
        expect(offersWalletTrade('ready', stakeOnly, 7)).toBe(false);
    });
});
