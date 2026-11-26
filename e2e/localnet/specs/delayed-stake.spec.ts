import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS } from '../fixtures/config';
import { captureExtrinsicBeforeStep } from '../fixtures/extrinsic-by-nonce';
import { test, expect } from '../fixtures/test';
import { setupDevAccounts } from '../pages/account-lifecycle';
import { selectAccountByLabel } from '../pages/app';
import { WalletPendingPage } from '../pages/pending';
import { readProxyOperation, WalletProxyPage, type ProxyOperationEvidence } from '../pages/proxy';
import { configureDelayedProxyStaking, prepareBuy, selectProxyExecution, submitBuy } from '../pages/staking';

// Blocks are 0.3 s here (98 in 30 s, measured): long enough to see it waiting, about two minutes.
const DELAY_BLOCKS = 400;
const STAKE_AMOUNT_RAO = 100_000_000n;
// A new subnet's price moves 20% in 30 s here (measured), past any slippage limit before the next
// Maestro step lands (`Swap.PriceLimitExceeded`). Behind this much stake it moves 0.2% in 30 s.
const DEEP_POOL_STAKE_RAO = 100_000_000_000_000n;

const eventsOf = (evidence: ProxyOperationEvidence, section: string, method: string) =>
    evidence.events.filter((event) => event.section === section && event.method === method);

function expectFeePaidBy(evidence: ProxyOperationEvidence, payer: string): void {
    const data = eventsOf(evidence, 'transactionPayment', 'TransactionFeePaid')[0].data as Record<string, unknown>;
    expect(data.who).toBe(payer);
}

// The subnet and its stake are the world the test runs in; the app has no way to make them.
test.describe('Delayed stake', () => {
    test.use({ persistentMaestro: true });

    test('announces a stake through a delayed delegate and runs it from Pending after the delay', async ({
        phone,
        chain,
    }) => {
        const netuid = await chain.createSubnet('alice', 'charlie');
        await chain.addStake('charlie', 'charlie', netuid, DEEP_POOL_STAKE_RAO);
        const page = await setupDevAccounts(phone, chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
        ]);
        await selectAccountByLabel(page, 'Alice');
        const state = async () => ({
            real: await chain.accountBalance(E2E_ALICE_ADDRESS),
            realNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            signer: await chain.accountBalance(E2E_BOB_ADDRESS),
            signerNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
        });

        // Alice lets Bob stake for her, after a delay she can watch.
        const proxy = await WalletProxyPage.open(phone, 'proxy-create', true);
        const grantStep = await captureExtrinsicBeforeStep(chain, E2E_ALICE_ADDRESS);
        await proxy.createProxy(E2E_BOB_ADDRESS, 'Staking', DELAY_BLOCKS);
        const granted = await readProxyOperation(chain, grantStep);
        expect(eventsOf(granted, 'proxy', 'ProxyAdded')).toHaveLength(1);
        expectFeePaidBy(granted, E2E_ALICE_ADDRESS);
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([
            { delegate: E2E_BOB_ADDRESS, proxyType: 'Staking', delay: DELAY_BLOCKS },
        ]);
        await proxy.expectDelegate('Bob', 'Staking', DELAY_BLOCKS);
        await proxy.leaveAddProxy();

        // Bob announces a stake into the new subnet: his deposit and fee, nothing staked yet.
        await prepareBuy(page, netuid, true);
        await selectProxyExecution(page);
        await configureDelayedProxyStaking(page);
        const deposit = await chain.announcementDepositForOne();
        const before = await state();
        const announceStep = await captureExtrinsicBeforeStep(chain, E2E_BOB_ADDRESS);
        await submitBuy(page);
        const announced = await readProxyOperation(chain, announceStep, 240_000);
        expect(eventsOf(announced, 'proxy', 'Announced')).toHaveLength(1);
        expect(eventsOf(announced, 'subtensorModule', 'StakeAdded')).toHaveLength(0);
        expectFeePaidBy(announced, E2E_BOB_ADDRESS);
        const storage = await chain.proxyAnnouncements(E2E_BOB_ADDRESS, announced.blockHash);
        const callHash = String(
            (eventsOf(announced, 'proxy', 'Announced')[0].data as Record<string, unknown>).call_hash,
        );
        expect(storage.entries).toEqual([
            { callHash, realAddress: E2E_ALICE_ADDRESS, height: await chain.blockNumberAt(announced.blockHash) },
        ]);
        expect(storage.deposit).toBe(deposit);
        const afterAnnounce = await state();
        expect(afterAnnounce.signer.reserved - before.signer.reserved).toBe(deposit);
        expect(before.signer.free - afterAnnounce.signer.free).toBe(deposit + announced.actualFeeRao);
        expect(afterAnnounce.signerNonce).toBe(before.signerNonce + 1);
        expect(afterAnnounce.real).toEqual(before.real);
        expect(afterAnnounce.realNonce).toBe(before.realNonce);

        // Pending shows it waiting, with no way to run it yet.
        const pending = await WalletPendingPage.open(phone, true);
        await pending.expectCallHash(callHash);
        await pending.expectSingleAnnouncement('Pending');
        await pending.expectExecutable(false);
        // ...read while the delay still ran: a screen read after it would prove nothing. On Android,
        // the slower platform, about 330 of the 400 blocks were still to run here.
        expect(await chain.blockNumber()).toBeLessThan(storage.entries[0].height + DELAY_BLOCKS);

        // When the delay is over Alice runs it: exactly her stake moves, in that subnet alone.
        await chain.waitForFinalizedBlock(storage.entries[0].height + DELAY_BLOCKS + 1);
        await pending.expectSingleAnnouncement('Ready', true);
        await pending.expectExecutable(true);
        const executeStep = await captureExtrinsicBeforeStep(chain, E2E_ALICE_ADDRESS);
        await pending.execute('Alice');
        const executed = await readProxyOperation(chain, executeStep, 180_000);
        expect(eventsOf(executed, 'proxy', 'ProxyExecuted')).toHaveLength(1);
        // The event names who staked, with whom, how much and where: not subnet 0, this subnet.
        const stakes = eventsOf(executed, 'subtensorModule', 'StakeAdded');
        expect(stakes).toHaveLength(1);
        const [coldkey, hotkey, tao, , subnet] = stakes[0].data as unknown[];
        expect(coldkey).toBe(E2E_ALICE_ADDRESS);
        expect(hotkey).toBe(E2E_ALICE_ADDRESS);
        expect(BigInt(String(tao))).toBe(STAKE_AMOUNT_RAO);
        expect(Number(subnet)).toBe(netuid);
        expectFeePaidBy(executed, E2E_ALICE_ADDRESS);
        expect(await chain.proxyAnnouncements(E2E_BOB_ADDRESS)).toEqual({ entries: [], deposit: 0n });
        const after = await state();
        expect(before.real.free - after.real.free).toBe(STAKE_AMOUNT_RAO + executed.actualFeeRao);
        expect(after.real.reserved).toBe(before.real.reserved);
        expect(after.realNonce).toBe(before.realNonce + 1);
        expect(after.signer.reserved).toBe(before.signer.reserved);
        expect(before.signer.free - after.signer.free).toBe(announced.actualFeeRao);
        expect(after.signerNonce).toBe(before.signerNonce + 1);
        await pending.expectEmpty();
    });
});
