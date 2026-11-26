/**
 * The spot price stays rao from the chain read to every calculation, and a price that is not
 * the pool's, read now, is marked where the trade is decided.
 */
import { decodeSubnetAlphaPrices } from '../subnet-trade';
import { helpTopic } from '../help-topics';

jest.mock('../runtime-api-v15', () => ({
    decodeRuntimeApiResult: () => [
        // polkadot's toJSON: a number below 2^53, a hex string above it.
        { netuid: 5, price: '0x0020000000000001' },
        { netuid: 7, price: 81_431_440 },
        { netuid: 0, price: 1 },
        { netuid: 9, price: 0 },
    ],
}));

describe("the chain's price is kept as the rao it was sent in", () => {
    it('reads every u64 exactly, past float range, with Root one for one', () => {
        expect(decodeSubnetAlphaPrices('0x', '0x')).toEqual({
            '5': 2n ** 53n + 1n,
            '7': 81_431_440n,
            '0': 1_000_000_000n,
        });
    });
});

describe('a price that is not the pool read now wears the warning', () => {
    // Where it is worn, and when a chain spot stops being live, are driven through the
    // components and the feed: swap-transaction-details (components/swap), swap-form,
    // alpha-prices-feed, swap-controller.
    it('is a money-at-risk topic', () => {
        expect(helpTopic('swap-price-not-live').tone).toBe('warning');
    });
});
