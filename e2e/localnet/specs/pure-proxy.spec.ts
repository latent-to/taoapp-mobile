import { captureExtrinsicBeforeStep } from '../fixtures/extrinsic-by-nonce';
import { E2E_ALICE_ADDRESS } from '../fixtures/config';
import { test, expect } from '../fixtures/test';
import { setupDevAccounts } from '../pages/account-lifecycle';
import { accountRowText, prepareDirectTransfer, submitPreparedTransfer } from '../pages/app';
import { readProxyOperation, WalletProxyPage, type ProxyOperationEvidence } from '../pages/proxy';

const PURE_LABEL = 'Savings';
const FUNDING_RAO = 1_000_000_000n;

const eventsOf = (evidence: ProxyOperationEvidence, section: string, method: string) =>
    evidence.events.filter((event) => event.section === section && event.method === method);

function expectFeePaidByAlice(evidence: ProxyOperationEvidence): void {
    const data = eventsOf(evidence, 'transactionPayment', 'TransactionFeePaid')[0].data as Record<string, unknown>;
    expect(data.who).toBe(E2E_ALICE_ADDRESS);
}

test.describe('Pure proxy', () => {
    test.use({ persistentMaestro: true });

    test('creates a pure, refuses to destroy it while it holds TAO, then destroys it emptied', async ({
        phone,
        chain,
    }) => {
        const page = await setupDevAccounts(phone, chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
        ]);
        const { deposit, existentialDeposit } = await chain.pureFundingConstants();
        const alice = async () => ({
            balance: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        });
        const signedByAlice = async (action: () => Promise<void>) => {
            const step = await captureExtrinsicBeforeStep(chain, E2E_ALICE_ADDRESS);
            await action();
            const evidence = await readProxyOperation(chain, step);
            expectFeePaidByAlice(evidence);
            return evidence;
        };
        const transferOf = (evidence: ProxyOperationEvidence) => {
            const transfers = eventsOf(evidence, 'balances', 'Transfer');
            expect(transfers).toHaveLength(1);
            return transfers[0].data as Record<string, unknown>;
        };
        const start = await alice();

        // Alice makes a pure: its deposit reserved on her, and only she can sign for it.
        const proxy = await WalletProxyPage.open(phone, 'pure-proxy-create', true);
        const created = await signedByAlice(() => proxy.createPureProxy('', PURE_LABEL));
        const pureEvents = eventsOf(created, 'proxy', 'PureCreated');
        expect(pureEvents).toHaveLength(1);
        const pureData = pureEvents[0].data as Record<string, unknown>;
        const pure = String(pureData.pure);
        expect(pureData.who).toBe(E2E_ALICE_ADDRESS);
        expect((pureData.proxy_type as { type: string }).type).toBe('Any');
        expect(await chain.proxyRelationships(pure)).toEqual([
            { delegate: E2E_ALICE_ADDRESS, proxyType: 'Any', delay: 0 },
        ]);
        const afterCreate = await alice();
        expect(afterCreate.balance.reserved - start.balance.reserved).toBe(deposit);
        expect(start.balance.free - afterCreate.balance.free).toBe(deposit + created.actualFeeRao);
        expect(afterCreate.nonce).toBe(start.nonce + 1);
        await page.runFlow('expect_account_label.yaml', {
            ADDRESS: pure,
            LABEL_PATTERN: accountRowText(PURE_LABEL),
            ON_WALLET: 'true',
        });

        // She funds it the way a user does; she is still the active account.
        await prepareDirectTransfer(page, pure, '1');
        const funded = await signedByAlice(() => submitPreparedTransfer(page));
        expect(transferOf(funded)).toEqual({ amount: FUNDING_RAO, from: E2E_ALICE_ADDRESS, to: pure });
        expect(await chain.accountBalance(pure)).toEqual({ free: FUNDING_RAO, reserved: 0n });
        const beforeRefusal = await alice();
        expect(beforeRefusal.nonce).toBe(start.nonce + 2);
        expect(afterCreate.balance.free - beforeRefusal.balance.free).toBe(FUNDING_RAO + funded.actualFeeRao);

        // Destroying it now would lose that TAO for good: the app refuses and leads to Send.
        await proxy.expectRemovalRefused(PURE_LABEL);
        expect(await alice()).toEqual(beforeRefusal);
        expect(await chain.accountBalance(pure)).toEqual({ free: FUNDING_RAO, reserved: 0n });
        expect(await chain.proxyRelationships(pure)).toHaveLength(1);

        // MAX takes all a withdrawal can: only the existential deposit stays on the address.
        await prepareDirectTransfer(page, E2E_ALICE_ADDRESS, 'MAX', true);
        const withdrawn = await signedByAlice(() => submitPreparedTransfer(page));
        const returned = FUNDING_RAO - existentialDeposit;
        expect(transferOf(withdrawn)).toEqual({ amount: returned, from: pure, to: E2E_ALICE_ADDRESS });
        expect(await chain.accountBalance(pure)).toEqual({ free: existentialDeposit, reserved: 0n });
        const afterWithdraw = await alice();
        expect(afterWithdraw.nonce).toBe(start.nonce + 3);
        expect(afterWithdraw.balance.free - beforeRefusal.balance.free).toBe(returned - withdrawn.actualFeeRao);
        await proxy.close();

        // Now it goes: its relation ends, the deposit returns, and the wallet no longer lists it.
        const destroyed = await signedByAlice(() => proxy.destroyPureProxy(PURE_LABEL));
        const killed = eventsOf(destroyed, 'proxy', 'PureKilled');
        expect(killed).toHaveLength(1);
        expect((killed[0].data as Record<string, unknown>).pure).toBe(pure);
        expect(await chain.proxyRelationships(pure)).toEqual([]);
        expect(await chain.accountBalance(pure)).toEqual({ free: existentialDeposit, reserved: 0n });
        const end = await alice();
        expect(end.nonce).toBe(start.nonce + 4);
        expect(end.balance.reserved).toBe(start.balance.reserved);
        // All Alice is short by: four fees and the existential deposit left on the dead address.
        expect(start.balance.free - end.balance.free).toBe(
            created.actualFeeRao +
                funded.actualFeeRao +
                withdrawn.actualFeeRao +
                destroyed.actualFeeRao +
                existentialDeposit,
        );
        await page.runFlow('leave_manage_accounts.yaml');
        await page.runFlow('expect_account_gone.yaml', { KEPT: E2E_ALICE_ADDRESS, ADDRESS: pure });
    });
});
