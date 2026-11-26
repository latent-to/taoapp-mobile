/**
 * The two things the chain will not forgive about an encrypted submission: the era on the
 * wrapper, and the size of the ciphertext it is priced against.
 *
 * Both were verified against live chains at specVersion 448 before being locked down here
 * — Finney and Testnet agree — so these assertions are a record of measured behaviour, not
 * of an assumption.
 */
import { hexToU8a } from '@polkadot/util';
import { SubtensorWSClient } from '../subtensor-ws-client';
import type { TransactionMethod, TransactionPayload } from '@/src/types/wallet';

const method: TransactionMethod = {
    moduleName: 'SubtensorModule',
    callName: 'add_stake_limit',
    args: {},
};

function client() {
    return new SubtensorWSClient({
        endpoints: ['ws://127.0.0.1:9944'],
        expectedGenesisHash: null,
        metadataPersistence: 'memory-only',
        redactEndpointLogs: true,
    });
}

describe('shield payload eras', () => {
    /** Records `(eraPeriod, nonce)` instead of talking to a node. */
    function withRecordedPayloads() {
        const ws = client();
        const internal = ws as any;
        const calls: { period: number; nonce: number | undefined }[] = [];
        internal.buildValidatedTransactionPayload = jest.fn(
            async (
                _address: string,
                _method: TransactionMethod,
                period: number,
                nonce?: number
            ) => {
                calls.push({ period, nonce });
                return {} as TransactionPayload;
            }
        );
        return { ws, calls };
    }

    it('signs the wrapper with the standard era the runtime allows', async () => {
        const { ws, calls } = withRecordedPayloads();
        await ws.buildShieldWrapperPayload('account', method, 7);

        // Eight: the standard every client signs with, the extension included, and the
        // ceiling the runtime accepts. A wrapper lands two to five blocks after signing;
        // a shorter era only takes away the blocks it could be opened in.
        expect(calls[0].period).toBe(8);
        expect(calls[0].period).toBeLessThanOrEqual(8);
        expect(calls[0].nonce).toBe(7);
    });

    it('signs the inner longer than the wrapper, so the wrapper dies first', async () => {
        const { ws, calls } = withRecordedPayloads();
        await ws.buildShieldInnerPayload('account', method, 8);
        await ws.buildShieldWrapperPayload('account', method, 7);

        const [inner, wrapper] = calls;
        expect(inner.period).toBe(16);
        // A stale inner outliving its wrapper could be replayed by a later author.
        expect(inner.period).toBeGreaterThan(wrapper.period);
    });

    it('lets the wrapper take the relay account nonce the chain hands out', async () => {
        const { ws, calls } = withRecordedPayloads();
        await ws.buildShieldWrapperPayload('relay-account', method);

        // Personal mode signs the wrapper as a different account, whose nonce is fetched
        // rather than derived from the trader's.
        expect(calls[0].nonce).toBeUndefined();
    });
});

describe('the ciphertext the wrapper fee is priced against', () => {
    it('is exactly the size the real one will be', async () => {
        const ws = client();
        const internal = ws as any;
        const INNER_BYTES = 142;

        // The inner's length comes from the fee probe, never a signing payload.
        internal.buildFeeProbePayload = jest.fn(async () => ({
            payload: {} as TransactionPayload,
        }));
        internal.buildValidatedTransactionPayload = jest.fn(async () => {
            throw new Error('a fee never builds a signing payload');
        });
        internal.buildProbeExtrinsic = jest.fn(() => new Uint8Array(INNER_BYTES));
        internal.estimateFeeRao = jest.fn(async () => 189_087n);

        await ws.estimateShieldWrapperFeeRao('account', method);

        const [, wrapperMethod] = internal.estimateFeeRao.mock.calls[0];
        expect(wrapperMethod).toMatchObject({
            moduleName: 'MevShield',
            callName: 'submit_encrypted',
        });

        // The pallet's own overhead — key hash 16 + KEM length 2 + ML-KEM-768 ciphertext
        // 1088 + AEAD nonce 24 = 1130 — plus the plaintext and its Poly1305 tag. Measured
        // on testnet: a 142-byte inner produced a 1288-byte ciphertext on chain.
        const ciphertext = hexToU8a(wrapperMethod.args.ciphertext);
        expect(ciphertext.length).toBe(1130 + INNER_BYTES + 16);
        expect(ciphertext.length).toBe(1288);
    });

    it('grows with the inner call, instead of assuming a fixed size', async () => {
        const ws = client();
        const internal = ws as any;
        // The inner's length comes from the fee probe, never a signing payload.
        internal.buildFeeProbePayload = jest.fn(async () => ({
            payload: {} as TransactionPayload,
        }));
        internal.buildValidatedTransactionPayload = jest.fn(async () => {
            throw new Error('a fee never builds a signing payload');
        });
        internal.estimateFeeRao = jest.fn(async () => 1n);

        const sizeFor = async (innerBytes: number) => {
            internal.buildProbeExtrinsic = jest.fn(() => new Uint8Array(innerBytes));
            await ws.estimateShieldWrapperFeeRao('account', method);
            const calls = internal.estimateFeeRao.mock.calls;
            const [, wrapperMethod] = calls[calls.length - 1];
            return hexToU8a(wrapperMethod.args.ciphertext).length;
        };

        // A batched inner can be far larger than any fixed guess would allow for, and
        // understating its length understates the fee the user is shown.
        expect(await sizeFor(2000)).toBe((await sizeFor(142)) + (2000 - 142));
    });
});
