/**
 * The amount invariant for the quote: the pool simulation takes and returns rao exactly, and
 * the reverse entry ("You receive" typed, "You pay" derived) prices it without float steps.
 */
import { u8aToHex } from '@polkadot/util';
import { TypeRegistry } from '@polkadot/types';
import { SubtensorWSClient } from '../subtensor-ws-client';
import { reverseInputFromSpot } from '../../hooks/useSwapQuote';

jest.mock('../../contexts/SubtensorContext', () => ({
    SubtensorContext: require('react').createContext(null),
}));

const SIM_RESULT = '{"taoAmount": "u64", "alphaAmount": "u64", "taoFee": "u64", "alphaFee": "u64"}';
const BEYOND_FLOAT = 2n ** 53n + 1n; // the first rao count a JS number cannot hold

function clientAnswering(result: { taoAmount: bigint; alphaAmount: bigint }) {
    const client = new SubtensorWSClient();
    const encoded = new TypeRegistry()
        .createType(SIM_RESULT, { ...result, taoFee: 0, alphaFee: 0 })
        .toU8a();
    const call = jest.fn(async (_method: string, _params: unknown[]) => u8aToHex(encoded));
    const internal = client as unknown as { call: typeof call; ws: unknown };
    internal.call = call;
    internal.ws = { readyState: 1 };
    (globalThis as { WebSocket?: { OPEN: number } }).WebSocket ??= { OPEN: 1 };
    return { client, call };
}

/** The u64 amount the request carried, read back from its encoded params. */
const sentRao = (params: unknown[]): bigint => {
    const hex = params[1] as string;
    const bytes = Uint8Array.from(Buffer.from(hex.slice(2), 'hex'));
    return new DataView(bytes.buffer).getBigUint64(2, true);
};

describe('the pool simulation speaks rao', () => {
    it('sends the amount to the rao and reads the answer to the rao, past float range', async () => {
        const { client, call } = clientAnswering({ taoAmount: BEYOND_FLOAT, alphaAmount: 0n });
        await expect(client.simSwapAlphaForTao(5, BEYOND_FLOAT)).resolves.toBe(BEYOND_FLOAT);
        expect(sentRao(call.mock.calls[0][1])).toBe(BEYOND_FLOAT);

        const other = clientAnswering({ taoAmount: 0n, alphaAmount: BEYOND_FLOAT + 2n });
        await expect(other.client.simSwapTaoForAlpha(5, BEYOND_FLOAT)).resolves.toBe(
            BEYOND_FLOAT + 2n
        );
        expect(sentRao(other.call.mock.calls[0][1])).toBe(BEYOND_FLOAT);
    });
});

describe('the reverse entry is exact', () => {
    let seed = 13n;
    const next = (bound: bigint) => {
        seed = (seed * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
        return seed % bound;
    };
    const R = 1_000_000_000n;
    const price = () => next(10n ** 12n) + 1n; // TAO rao per whole alpha, as the chain quotes it

    it('stake: TAO = alpha · price; unstake: alpha = TAO / price; swap: one fraction', () => {
        for (let i = 0; i < 3000; i++) {
            const out = next(10n ** 16n);
            const dest = price();
            const source = price();
            expect(
                reverseInputFromSpot({ kind: 'legs', source: null, dest: 5 }, out, R, dest)
            ).toBe((out * dest) / R);
            expect(
                reverseInputFromSpot({ kind: 'legs', source: 5, dest: null }, out, source, R)
            ).toBe((out * R) / source);
            expect(
                reverseInputFromSpot({ kind: 'legs', source: 5, dest: 7 }, out, source, dest)
            ).toBe((out * dest) / source);
        }
    });

    it('derives nothing from a missing price', () => {
        expect(reverseInputFromSpot({ kind: 'legs', source: null, dest: 5 }, 10n, R, 0n)).toBe(0n);
        expect(reverseInputFromSpot({ kind: 'legs', source: 5, dest: 7 }, 10n, 0n, R)).toBe(0n);
    });
});
