import { blake2AsHex } from '@polkadot/util-crypto';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS } from '../fixtures/config';
import { captureExtrinsicBeforeStep } from '../fixtures/extrinsic-by-nonce';
import { test, expect } from '../fixtures/test';
import { setupDevAccounts } from '../pages/account-lifecycle';
import {
    enableDeveloperMode,
    prepareTransfer,
    selectAccountByLabel,
    submitPreparedTransfer,
    switchToCustomEndpoint,
} from '../pages/app';
import { readPendingOperation, WalletPendingPage } from '../pages/pending';
import { readProxyOperation, WalletProxyPage, type ProxyOperationEvidence } from '../pages/proxy';

// Blocks are 0.3 s here (98 in 30 s, measured): long enough to see it waiting, about two minutes.
const DELAY_BLOCKS = 400;
const TRANSFER_AMOUNT_RAO = 500_000_000n;

const eventsOf = (evidence: ProxyOperationEvidence, section: string, method: string) =>
    evidence.events.filter((event) => event.section === section && event.method === method);

function expectFeePaidBy(evidence: ProxyOperationEvidence, payer: string): void {
    const data = eventsOf(evidence, 'transactionPayment', 'TransactionFeePaid')[0].data as Record<string, unknown>;
    expect(data.who).toBe(payer);
}

test.describe('Delayed proxy', () => {
    test.use({ persistentMaestro: true });

    test('announces a transfer, keeps it across a restart, runs it once, then the owner rejects another', async ({
        phone,
        chain,
    }) => {
        let page = await setupDevAccounts(phone, chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
        ]);
        await selectAccountByLabel(page, 'Alice');
        const state = async () => ({
            delegate: await chain.accountBalance(E2E_BOB_ADDRESS),
            delegateNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            real: await chain.accountBalance(E2E_ALICE_ADDRESS),
            realNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            recipient: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
        });
        const callHash = blake2AsHex(
            (
                await chain.buildSignPayload(
                    E2E_ALICE_ADDRESS,
                    CHAIN_PALLETS.balances,
                    CHAIN_CALLS.transferKeepAlive,
                    [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
                    true,
                )
            ).method,
            256,
        );
        const deposit = await chain.announcementDepositForOne();

        // Alice lets Bob spend for her, but only after a delay she can watch.
        const beforeGrant = await state();
        const proxy = await WalletProxyPage.open(phone, 'proxy-create', true);
        const grantStep = await captureExtrinsicBeforeStep(chain, E2E_ALICE_ADDRESS);
        await proxy.createProxy(E2E_BOB_ADDRESS, 'Any', DELAY_BLOCKS);
        const granted = await readProxyOperation(chain, grantStep);
        expect(eventsOf(granted, 'proxy', 'ProxyAdded')).toHaveLength(1);
        expectFeePaidBy(granted, E2E_ALICE_ADDRESS);
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([
            { delegate: E2E_BOB_ADDRESS, proxyType: 'Any', delay: DELAY_BLOCKS },
        ]);
        const afterGrant = await state();
        const relationDeposit = afterGrant.real.reserved - beforeGrant.real.reserved;
        expect(relationDeposit).toBeGreaterThan(0n);
        expect(beforeGrant.real.free - afterGrant.real.free).toBe(relationDeposit + granted.actualFeeRao);
        expect(afterGrant.realNonce).toBe(beforeGrant.realNonce + 1);
        expect(afterGrant.delegate).toEqual(beforeGrant.delegate);
        expect(afterGrant.delegateNonce).toBe(beforeGrant.delegateNonce);
        await proxy.expectDelegate('Bob', 'Any', DELAY_BLOCKS);
        await proxy.leaveAddProxy();

        // Bob announces a transfer from Alice: his deposit and fee, nothing moves yet.
        const announceAs = async () => {
            const before = await state();
            await prepareTransfer(page, E2E_CHARLIE_ADDRESS, '0.5', 'Bob');
            const step = await captureExtrinsicBeforeStep(chain, E2E_BOB_ADDRESS);
            await submitPreparedTransfer(page);
            const announced = await readProxyOperation(chain, step);
            expect(eventsOf(announced, 'proxy', 'Announced')).toHaveLength(1);
            expect(eventsOf(announced, 'balances', 'Transfer')).toHaveLength(0);
            expect((eventsOf(announced, 'proxy', 'Announced')[0].data as Record<string, unknown>).call_hash).toBe(
                callHash,
            );
            expectFeePaidBy(announced, E2E_BOB_ADDRESS);
            const storage = await chain.proxyAnnouncements(E2E_BOB_ADDRESS, announced.blockHash);
            expect(storage.entries).toEqual([
                { callHash, realAddress: E2E_ALICE_ADDRESS, height: await chain.blockNumberAt(announced.blockHash) },
            ]);
            expect(storage.deposit).toBe(deposit);
            const after = await state();
            expect(after.delegate.reserved - before.delegate.reserved).toBe(deposit);
            expect(before.delegate.free - after.delegate.free).toBe(deposit + announced.actualFeeRao);
            expect(after.delegateNonce).toBe(before.delegateNonce + 1);
            expect(after.real).toEqual(before.real);
            expect(after.realNonce).toBe(before.realNonce);
            expect(after.recipient).toBe(before.recipient);
            return { announced, storage, before, after };
        };
        const first = await announceAs();

        // Pending shows it waiting, with no way to run it yet.
        let pending = await WalletPendingPage.open(phone, true);
        await pending.expectCallHash(callHash);
        await pending.expectSingleAnnouncement('Pending');
        await pending.expectExecutable(false);
        // ...read while the delay still ran: a screen read after it would prove nothing. On Android,
        // the slower platform, about 330 of the 400 blocks were still to run here.
        expect(await chain.blockNumber()).toBeLessThan(first.storage.entries[0].height + DELAY_BLOCKS);

        // When the delay is over it can run, once, as Alice: the deposit returns to Bob.
        await chain.waitForFinalizedBlock(first.storage.entries[0].height + DELAY_BLOCKS + 1);
        await pending.expectSingleAnnouncement('Ready', true);
        await pending.expectExecutable(true);
        const executeStep = await captureExtrinsicBeforeStep(chain, E2E_ALICE_ADDRESS);
        await pending.execute('Alice');
        const executed = await readProxyOperation(chain, executeStep, 180_000);
        expect(eventsOf(executed, 'proxy', 'ProxyExecuted')).toHaveLength(1);
        expect(eventsOf(executed, 'balances', 'Transfer').map((event) => event.data)).toEqual([
            { amount: TRANSFER_AMOUNT_RAO, from: E2E_ALICE_ADDRESS, to: E2E_CHARLIE_ADDRESS },
        ]);
        expectFeePaidBy(executed, E2E_ALICE_ADDRESS);
        expect(await chain.proxyAnnouncements(E2E_BOB_ADDRESS)).toEqual({ entries: [], deposit: 0n });
        const afterRun = await state();
        expect(afterRun.delegate.reserved).toBe(first.before.delegate.reserved);
        expect(first.before.delegate.free - afterRun.delegate.free).toBe(first.announced.actualFeeRao);
        expect(afterRun.delegateNonce).toBe(first.before.delegateNonce + 1);
        expect(afterRun.realNonce).toBe(first.before.realNonce + 1);
        expect(afterRun.real.reserved).toBe(first.before.real.reserved);
        expect(first.before.real.free - afterRun.real.free).toBe(TRANSFER_AMOUNT_RAO + executed.actualFeeRao);
        expect(afterRun.recipient - first.before.recipient).toBe(TRANSFER_AMOUNT_RAO);
        await pending.expectEmpty();

        // Bob announces again. Nothing has moved since it ran: it ran once.
        await pending.leaveList();
        const second = await announceAs();
        expect(second.before).toEqual(afterRun);

        // The phone restarts. This chain is a node kept for the session, so the phone forgets the
        // call's bytes (`wallet-store.ts` sessions): what the chain holds is listed again.
        page = await phone.reopenApp();
        await enableDeveloperMode(page);
        await switchToCustomEndpoint(page, chain.wsEndpoint);
        pending = await WalletPendingPage.open(phone);
        await pending.expectCallHash(callHash);
        expect(await state()).toEqual(second.after);

        // Alice refuses it: her fee, Bob's deposit back, no transfer ever.
        const rejectStep = await captureExtrinsicBeforeStep(chain, E2E_ALICE_ADDRESS);
        await pending.rejectAsAccountOwner('Alice');
        const rejected = await readPendingOperation(chain, rejectStep);
        expectFeePaidBy(rejected, E2E_ALICE_ADDRESS);
        expect(eventsOf(rejected, 'balances', 'Transfer')).toHaveLength(0);
        expect(await chain.proxyAnnouncements(E2E_BOB_ADDRESS, rejected.blockHash)).toEqual({
            entries: [],
            deposit: 0n,
        });
        expect(await chain.proxyAnnouncements(E2E_BOB_ADDRESS)).toEqual({ entries: [], deposit: 0n });
        const end = await state();
        expect(end.delegate.reserved).toBe(second.before.delegate.reserved);
        expect(end.delegate.free - second.after.delegate.free).toBe(deposit);
        expect(second.before.delegate.free - end.delegate.free).toBe(second.announced.actualFeeRao);
        expect(end.delegateNonce).toBe(second.after.delegateNonce);
        expect(end.real.reserved).toBe(second.before.real.reserved);
        expect(second.before.real.free - end.real.free).toBe(rejected.actualFeeRao);
        expect(end.realNonce).toBe(second.before.realNonce + 1);
        expect(end.recipient).toBe(second.before.recipient);
        await pending.expectEmpty();
        await pending.leaveList();
        await WalletPendingPage.expectNothingWaits(phone);
    });
});
