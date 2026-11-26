import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS } from '../fixtures/config';
import { captureExtrinsicBeforeStep } from '../fixtures/extrinsic-by-nonce';
import { test, expect } from '../fixtures/test';
import { setupDevAccounts } from '../pages/account-lifecycle';
import { prepareDirectTransfer, submitPreparedTransfer } from '../pages/app';
import { readProxyOperation } from '../pages/proxy';

const RAO_PER_TAO = 1_000_000_000n;

/** Written apart from the app's own code: every figure below is checked against this. */
function taoText(rao: bigint): string {
    const fraction = (rao % RAO_PER_TAO).toString().padStart(9, '0').replace(/0+$/, '');
    const whole = (rao / RAO_PER_TAO).toString();
    return fraction ? `${whole}.${fraction}` : whole;
}

/** A figure as a Maestro pattern: grouped as the screen reads it, a full match, its dot literal. */
function figurePattern(rao: bigint): string {
    const [whole, fraction] = taoText(rao).split('.');
    const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',');
    return `${grouped}${fraction ? `\\.${fraction}` : ''} τ`;
}

/** What the amount field reads: ungrouped, as typed. */
const fieldPattern = (text: string) => text.replace('.', '\\.');

const shareOf = (rao: bigint, percent: bigint) => (rao * percent) / 100n;

test.describe('Plain Send', () => {
    test.use({ persistentMaestro: true });

    test('sends shares with its own key at the fee it shows, and refuses one rao more than it can pay, and sends exactly the most', async ({
        phone,
        chain,
    }) => {
        const page = await setupDevAccounts(phone, chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
        ]);
        const { existentialDeposit } = await chain.pureFundingConstants();
        const everyone = async () => ({
            alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            bob: await chain.accountBalance(E2E_BOB_ADDRESS),
        });
        const mostAfterFee = (free: bigint, fee: bigint) => free - existentialDeposit - fee;

        // Signs what is prepared, and accounts for every rao of both: the amount moved, the fee paid
        // by the sender, nothing else.
        const send = async () => {
            const before = await everyone();
            const step = await captureExtrinsicBeforeStep(chain, E2E_ALICE_ADDRESS);
            await submitPreparedTransfer(page);
            const evidence = await readProxyOperation(chain, step);
            const fees = evidence.events.filter((event) => event.method === 'TransactionFeePaid');
            expect((fees[0].data as Record<string, unknown>).who).toBe(E2E_ALICE_ADDRESS);
            const transfers = evidence.events.filter(
                (event) => event.section === 'balances' && event.method === 'Transfer',
            );
            expect(transfers).toHaveLength(1);
            const data = transfers[0].data as Record<string, unknown>;
            expect(data.from).toBe(E2E_ALICE_ADDRESS);
            expect(data.to).toBe(E2E_BOB_ADDRESS);
            const amount = BigInt(String(data.amount));
            // The call itself: the transfer that keeps the sender's account alive, not wrapped.
            const call = evidence.call as {
                type: string;
                value: { type: string; value: { dest: { value: string }; value: bigint } };
            };
            expect([call.type, call.value.type]).toEqual(['Balances', 'transfer_keep_alive']);
            expect(call.value.value.dest.value).toBe(E2E_BOB_ADDRESS);
            expect(BigInt(call.value.value.value)).toBe(amount);
            const after = await everyone();
            expect(before.alice.free - after.alice.free).toBe(amount + evidence.actualFeeRao);
            expect(after.alice.reserved).toBe(before.alice.reserved);
            expect(after.nonce).toBe(before.nonce + 1);
            expect(after.bob.free - before.bob.free).toBe(amount);
            expect(after.bob.reserved).toBe(before.bob.reserved);
            return { amount, fee: evidence.actualFeeRao, freeBefore: before.alice.free };
        };

        // A quarter of what she can send after the fee, signed with her own key.
        await page.runFlow('prepare_share_transfer.yaml', { RECIPIENT: E2E_BOB_ADDRESS, PERCENT: '25' });
        const quarter = await send();
        expect(quarter.amount).toBe(shareOf(mostAfterFee(quarter.freeBefore, quarter.fee), 25n));

        // A half: before signing, the sheet says exactly the amount, the fee the chain has just
        // charged, and their sum.
        const free = (await everyone()).alice.free;
        const half = shareOf(mostAfterFee(free, quarter.fee), 50n);
        await page.runFlow('prepare_share_transfer.yaml', { RECIPIENT: E2E_BOB_ADDRESS, PERCENT: '50' });
        await page.runFlow('expect_send_costs.yaml', {
            FEE_PATTERN: figurePattern(quarter.fee),
            AMOUNT_PATTERN: figurePattern(half),
            TOTAL_PATTERN: figurePattern(half + quarter.fee),
        });
        const halved = await send();
        expect(halved.amount).toBe(half);
        expect(halved.fee).toBe(quarter.fee);

        // One rao past the most she can send and pay for: refused on the screen, nothing moves.
        const atRefusal = await everyone();
        const most = mostAfterFee(atRefusal.alice.free, halved.fee);
        const over = taoText(most + 1n);
        await prepareDirectTransfer(page, E2E_BOB_ADDRESS, over);
        await page.runFlow('attempt_send_too_much.yaml', { AMOUNT_PATTERN: fieldPattern(over) });
        await chain.waitForBlocks(2);
        expect(await everyone()).toEqual(atRefusal);

        // Exactly the most, on the same page: it signs, and only what must stay is left.
        const exact = taoText(most);
        let same = 0;
        while (same < over.length && over[same] === exact[same]) same += 1;
        await page.runFlow('correct_send_amount.yaml', {
            ERASE: String(over.length - same),
            TYPED: exact.slice(same),
            AMOUNT_PATTERN: fieldPattern(exact),
        });
        const whole = await send();
        expect(whole.amount).toBe(most);
        expect(whole.fee).toBe(halved.fee);
        expect((await everyone()).alice.free).toBe(existentialDeposit);
    });
});
