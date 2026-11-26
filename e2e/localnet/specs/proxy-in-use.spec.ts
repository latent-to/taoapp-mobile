import { captureExtrinsicBeforeStep } from '../fixtures/extrinsic-by-nonce';
import type { ChainHarness } from '../fixtures/chain';
import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS } from '../fixtures/config';
import { test, expect } from '../fixtures/test';
import { addWatchOnlyAccount, setupDevAccounts } from '../pages/account-lifecycle';
import { openAccountDetails, prepareDirectTransfer, selectAccountByLabel } from '../pages/app';
import { readProxyOperation, WalletProxyPage } from '../pages/proxy';
import {
    disableMev,
    expectForcedProxyRoutes,
    fillBuy,
    openStakingForm,
    prepareBuy,
    selectProxyExecution,
    selectStakingSubnet,
    submitBuy,
    switchForcedProxyDelegate,
} from '../pages/staking';

// A new subnet's price moves 20% in 30 s here (measured), past any slippage limit before the next
// Maestro step lands (`Swap.PriceLimitExceeded`). Behind this much stake it moves 0.2% in 30 s.
const DEEP_POOL_STAKE_RAO = 100_000_000_000_000n;
const STAKE_AMOUNT_RAO = 100_000_000n;

type ScopedEvent = Awaited<ReturnType<ChainHarness['extrinsicEvents']>>[number];

const eventsOf = (events: ScopedEvent[], section: string, method: string) =>
    events.filter((event) => event.section === section && event.method === method);

/** The event names who staked, with whom, how much and where: not subnet 0, the test's subnet. */
function expectStakeOf(events: ScopedEvent[], staker: string, netuid: number): void {
    const stakes = eventsOf(events, 'subtensorModule', 'StakeAdded');
    expect(stakes).toHaveLength(1);
    const [coldkey, hotkey, tao, , subnet] = stakes[0].data as unknown[];
    expect(coldkey).toBe(staker);
    expect(hotkey).toBe(E2E_ALICE_ADDRESS);
    expect(BigInt(String(tao))).toBe(STAKE_AMOUNT_RAO);
    expect(Number(subnet)).toBe(netuid);
}

function expectFeePaidBy(events: ScopedEvent[], payer: string): void {
    const data = eventsOf(events, 'transactionPayment', 'TransactionFeePaid')[0].data as Record<string, unknown>;
    expect(data.who).toBe(payer);
}

// Dave is someone else's account this phone only watches: his relations are made on his own
// phone, the one chain call here that no UI on this phone makes. A subnet and its stake are the
// world the test runs in; the app has no way to make them.
test.describe('Proxy in use', () => {
    test.use({ persistentMaestro: true });

    test('gives access, stakes through it, revokes it, and signs for a watched account through a delegate', async ({
        phone,
        chain,
    }) => {
        const netuid = await chain.createSubnet('alice', 'charlie');
        await chain.addStake('charlie', 'charlie', netuid, DEEP_POOL_STAKE_RAO);
        const page = await setupDevAccounts(phone, chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
            { label: 'Charlie', pair: chain.devPair('charlie') },
        ]);
        await selectAccountByLabel(page, 'Alice');
        await page.runFlow('expect_positive_tao_balance.yaml');

        const account = async (address: string) => ({
            balance: await chain.accountBalance(address),
            nonce: await chain.accountNonce(address),
        });

        // Alice lets Bob stake for her, and nothing else.
        const bobProxy = await WalletProxyPage.open(phone, 'proxy-create', true);
        const beforeGrant = await account(E2E_ALICE_ADDRESS);
        const grantStep = await captureExtrinsicBeforeStep(chain, E2E_ALICE_ADDRESS);
        await bobProxy.createProxy(E2E_BOB_ADDRESS, 'Staking');
        const granted = await readProxyOperation(chain, grantStep);
        expect(eventsOf(granted.events, 'proxy', 'ProxyAdded')).toHaveLength(1);
        expectFeePaidBy(granted.events, E2E_ALICE_ADDRESS);
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([
            { delegate: E2E_BOB_ADDRESS, proxyType: 'Staking', delay: 0 },
        ]);
        const afterGrant = await account(E2E_ALICE_ADDRESS);
        expect(afterGrant.nonce).toBe(beforeGrant.nonce + 1);
        expect(afterGrant.balance.reserved).toBeGreaterThan(beforeGrant.balance.reserved);
        expect(beforeGrant.balance.free - afterGrant.balance.free).toBe(
            afterGrant.balance.reserved - beforeGrant.balance.reserved + granted.actualFeeRao,
        );
        await bobProxy.leaveAddProxy();

        // Bob stakes Alice's TAO: her stake and balance move, his key signs and he pays the fee.
        await prepareBuy(page, netuid, true);
        await selectProxyExecution(page);
        await disableMev(page);
        const beforeStake = { real: await account(E2E_ALICE_ADDRESS), signer: await account(E2E_BOB_ADDRESS) };
        const stakeStep = await captureExtrinsicBeforeStep(chain, E2E_BOB_ADDRESS);
        await submitBuy(page);
        const staked = await readProxyOperation(chain, stakeStep, 240_000);
        expect(eventsOf(staked.events, 'proxy', 'ProxyExecuted')).toHaveLength(1);
        expectStakeOf(staked.events, E2E_ALICE_ADDRESS, netuid);
        expectFeePaidBy(staked.events, E2E_BOB_ADDRESS);
        const afterStake = { real: await account(E2E_ALICE_ADDRESS), signer: await account(E2E_BOB_ADDRESS) };
        expect(beforeStake.real.balance.free - afterStake.real.balance.free).toBe(STAKE_AMOUNT_RAO);
        expect(afterStake.real.nonce).toBe(beforeStake.real.nonce);
        expect(beforeStake.signer.balance.free - afterStake.signer.balance.free).toBe(staked.actualFeeRao);
        expect(afterStake.signer.nonce).toBe(beforeStake.signer.nonce + 1);
        await page.runFlow('open_wallet_tab.yaml');

        // Alice gives Charlie everything: the app makes her confirm that twice.
        const charlieProxy = await WalletProxyPage.open(phone, 'proxy-create', true);
        const beforeAny = await account(E2E_ALICE_ADDRESS);
        const anyStep = await captureExtrinsicBeforeStep(chain, E2E_ALICE_ADDRESS);
        await charlieProxy.createProxy(E2E_CHARLIE_ADDRESS, 'Any');
        const grantedAny = await readProxyOperation(chain, anyStep);
        expect(eventsOf(grantedAny.events, 'proxy', 'ProxyAdded')).toHaveLength(1);
        expectFeePaidBy(grantedAny.events, E2E_ALICE_ADDRESS);
        expect((await account(E2E_ALICE_ADDRESS)).nonce).toBe(beforeAny.nonce + 1);
        await charlieProxy.leaveAddProxy();

        // A transfer can now be signed two ways: Bob's Staking cannot move it, Charlie's Any can.
        await prepareDirectTransfer(page, E2E_BOB_ADDRESS, '0.1');
        await page.runFlow('expect_choice_to_sign.yaml');
        await page.runFlow('leave_send.yaml');

        // Alice takes it back: the relation goes, its deposit returns, Bob's stays.
        await openAccountDetails(page, 'Alice', true);
        await charlieProxy.expectDelegate('Charlie', 'Any');
        const beforeRevoke = await account(E2E_ALICE_ADDRESS);
        const revokeStep = await captureExtrinsicBeforeStep(chain, E2E_ALICE_ADDRESS);
        await charlieProxy.revokeProxy('Charlie');
        const revoked = await readProxyOperation(chain, revokeStep);
        expect(eventsOf(revoked.events, 'proxy', 'ProxyRemoved')).toHaveLength(1);
        expectFeePaidBy(revoked.events, E2E_ALICE_ADDRESS);
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([
            { delegate: E2E_BOB_ADDRESS, proxyType: 'Staking', delay: 0 },
        ]);
        const afterRevoke = await account(E2E_ALICE_ADDRESS);
        expect(afterRevoke.nonce).toBe(beforeRevoke.nonce + 1);
        expect(afterRevoke.balance.reserved).toBe(beforeAny.balance.reserved);
        expect(afterRevoke.balance.free - beforeRevoke.balance.free).toBe(
            beforeRevoke.balance.reserved - afterRevoke.balance.reserved - revoked.actualFeeRao,
        );
        await charlieProxy.leaveAccountDetails();

        // The same transfer has one way to sign again: the app has forgotten the route.
        await prepareDirectTransfer(page, E2E_BOB_ADDRESS, '0.1');
        await page.runFlow('expect_one_way_to_sign.yaml');
        await page.runFlow('leave_send.yaml');

        // A watched account has no key here: only its delegates can sign, and the chooser says so.
        const dave = chain.devPair('dave').address;
        await chain.addProxy('dave', 'alice', 'Staking', 0);
        await chain.addProxy('dave', 'charlie', 'Staking', 0);
        const daveRelations = await chain.proxyRelationships(dave);
        expect(daveRelations).toHaveLength(2);
        expect(daveRelations).toEqual(
            expect.arrayContaining([
                { delegate: E2E_ALICE_ADDRESS, proxyType: 'Staking', delay: 0 },
                { delegate: E2E_CHARLIE_ADDRESS, proxyType: 'Staking', delay: 0 },
            ]),
        );
        await addWatchOnlyAccount(page, dave, 'Dave');
        await openStakingForm(page, 'Buy', true);
        await selectAccountByLabel(page, 'Dave');
        // A fresh localnet has staking off in SN 0 (`SubtokenEnabled`); a subnet of its own has it on.
        await selectStakingSubnet(page, 'Destination amount', netuid);
        await fillBuy(page);
        await expectForcedProxyRoutes(page, 'Dave');
        await switchForcedProxyDelegate(page, 'Alice');
        await switchForcedProxyDelegate(page, 'Charlie');

        // Who was picked last signs: Dave's stake grows, Charlie pays, Dave's key never appears.
        const beforeForced = {
            real: await account(dave),
            signer: await account(E2E_CHARLIE_ADDRESS),
            other: await account(E2E_ALICE_ADDRESS),
        };
        const forcedStep = await captureExtrinsicBeforeStep(chain, E2E_CHARLIE_ADDRESS);
        await submitBuy(page);
        const forced = await readProxyOperation(chain, forcedStep, 240_000);
        expect(eventsOf(forced.events, 'proxy', 'ProxyExecuted')).toHaveLength(1);
        expectStakeOf(forced.events, dave, netuid);
        expectFeePaidBy(forced.events, E2E_CHARLIE_ADDRESS);
        const afterForced = {
            real: await account(dave),
            signer: await account(E2E_CHARLIE_ADDRESS),
            other: await account(E2E_ALICE_ADDRESS),
        };
        expect(beforeForced.real.balance.free - afterForced.real.balance.free).toBe(STAKE_AMOUNT_RAO);
        expect(afterForced.real.nonce).toBe(beforeForced.real.nonce);
        expect(afterForced.signer.nonce).toBe(beforeForced.signer.nonce + 1);
        expect(beforeForced.signer.balance.free - afterForced.signer.balance.free).toBe(forced.actualFeeRao);
        expect(afterForced.other.nonce).toBe(beforeForced.other.nonce);
    });
});
