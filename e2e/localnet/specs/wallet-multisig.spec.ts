import { captureExtrinsicBeforeStep } from '../fixtures/extrinsic-by-nonce';
import type { PhoneHarness } from '../fixtures/phone';
import { raoToTaoString } from '../../../src/lib/swap/amount';
import type { ChainHarness } from '../fixtures/chain';
import { blake2AsHex, decodeAddress, mnemonicGenerate } from '@polkadot/util-crypto';
import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS } from '../fixtures/config';
import {
    addressOfPhrase,
    createSoftwareAccount,
    importSoftwareAccount,
    removeAccountThroughUi,
    setupDevAccounts,
} from '../pages/account-lifecycle';
import { PhoneWalk, WalletMultisigPage, type MultisigOperationEvidence } from '../pages/multisig';
import { test, expect } from '../fixtures/test';
import { WalletProxyPage } from '../pages/proxy';
import { expectAccountListed, prepareDirectTransfer, submitPreparedTransfer } from '../pages/app';

const MULTISIG_LABEL = 'Stage 5 Multisig';
const MULTISIG_THRESHOLD = 2;
const TRANSFER_AMOUNT_RAO = 1_000_000_000n;
const MULTISIG_FUNDING_RAO = 5_000_000_000n;
const SHARE_PASSPHRASE = 'stage-five-multisig';

const SIGNATORIES = [E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS] as const;

function eventData(evidence: MultisigOperationEvidence, section: string, method: string): Record<string, unknown> {
    const matches = evidence.events.filter((event) => event.section === section && event.method === method);
    expect(matches).toHaveLength(1);
    return matches[0].data as Record<string, unknown>;
}

function expectFeePayer(evidence: MultisigOperationEvidence, expectedAddress: string): void {
    expect(eventData(evidence, 'transactionPayment', 'TransactionFeePaid').who).toBe(expectedAddress);
}

async function createParticipantMultisig(
    phone: PhoneHarness,
    signatories: readonly string[] = SIGNATORIES,
): Promise<{ address: string; page: WalletMultisigPage }> {
    const page = await WalletMultisigPage.open(phone, 'multisig-create');
    // Deviation: Add account → Multisig derives the address inline; no separate Preview page.
    const address = await page.createMultisig(signatories, MULTISIG_LABEL);
    return { address, page };
}

/** Two independent UI-only acceptance scenarios share wiring, never accounts or operations. */
async function fundingSequence(phone: PhoneHarness, chain: ChainHarness, throughPure: boolean): Promise<void> {
    const app = await setupDevAccounts(phone, chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
    const one = { label: 'Participant one', address: await createSoftwareAccount(app, 'Participant one', true) };
    // One is generated here; the other arrives as a phrase kept elsewhere. Neither holds anything.
    const phrase = mnemonicGenerate();
    const two = { label: 'Participant two', address: addressOfPhrase(phrase) };
    await importSoftwareAccount(app, phrase, two.label, two.address, true);
    expect(one.address).not.toBe(two.address);
    const created = await createParticipantMultisig(phone, [one.address, two.address]);
    const multisig = created.address;
    const page = created.page;
    const recipient = chain.devPair(throughPure ? 'purefundingrecipient' : 'directfundingrecipient').address;
    const initial = await Promise.all(
        [one.address, two.address, multisig].map((address) => chain.accountBalance(address)),
    );
    expect(initial).toEqual(Array.from({ length: 3 }, () => ({ free: 0n, reserved: 0n })));
    let payer = multisig;
    let payerLabel = MULTISIG_LABEL;
    const state = async () => ({
        one: await chain.accountBalance(one.address),
        oneNonce: await chain.accountNonce(one.address),
        two: await chain.accountBalance(two.address),
        twoNonce: await chain.accountNonce(two.address),
        multisig: await chain.accountBalance(multisig),
        multisigNonce: await chain.accountNonce(multisig),
        payer: await chain.accountBalance(payer),
        payerNonce: await chain.accountNonce(payer),
        recipient: await chain.freeBalance(recipient),
    });
    const walk = new PhoneWalk(app, page);
    const { toWallet, select, viewPending, act, prepare: prepareFromMultisig } = walk;
    const receipt = async (purpose: string, signer: string, action: () => Promise<void>) => {
        const step = await captureExtrinsicBeforeStep(chain, signer);
        await action();
        const evidence = await page.readOperation(chain, step);
        expectFeePayer(evidence, signer);
        return evidence;
    };
    const transferEvent = (evidence: MultisigOperationEvidence, from: string, to: string, amount?: bigint) => {
        const data = eventData(evidence, 'balances', 'Transfer');
        expect(data.from).toBe(from);
        expect(data.to).toBe(to);
        if (amount !== undefined) expect(BigInt(String(data.amount))).toBe(amount);
        return BigInt(String(data.amount));
    };
    const topUp = async (address: string, amount: bigint, purpose: string) => {
        const donor = await chain.accountBalance(E2E_ALICE_ADDRESS);
        const nonce = await chain.accountNonce(E2E_ALICE_ADDRESS);
        const before = await chain.accountBalance(address);
        await select('Alice');
        await prepareDirectTransfer(app, address, raoToTaoString(amount));
        const evidence = await receipt(purpose, E2E_ALICE_ADDRESS, () => submitPreparedTransfer(app));
        transferEvent(evidence, E2E_ALICE_ADDRESS, address, amount);
        expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(nonce + 1);
        expect(await chain.accountBalance(address)).toEqual({ ...before, free: before.free + amount });
        expect(await chain.accountBalance(E2E_ALICE_ADDRESS)).toEqual({
            ...donor,
            free: donor.free - amount - evidence.actualFeeRao,
        });
    };
    const directHash = blake2AsHex(chain.transferCallData(recipient, TRANSFER_AMOUNT_RAO));
    await topUp(one.address, MULTISIG_FUNDING_RAO, 'participant one admission funding');
    // A signer without funds cannot start it, and a funded co-signer does not help the one chosen.
    const afterFirstFunding = await state();
    await select(MULTISIG_LABEL);
    await prepareFromMultisig(recipient, '1', two.label);
    await page.attemptBlockedSigning();
    await chain.waitForBlocks(1);
    expect(await state()).toEqual(afterFirstFunding);
    expect(await chain.multisigOperation(multisig, directHash)).toBeNull();
    await page.expectNoSubmission();

    let pureDeposit = 0n;
    let pureSetup: unknown = null;
    if (throughPure) {
        const constants = await chain.pureFundingConstants();
        pureDeposit = constants.deposit;
        await topUp(two.address, MULTISIG_FUNDING_RAO, 'participant two pure-setup funding');
        await topUp(multisig, pureDeposit + constants.existentialDeposit, 'pure setup reserve funding');
        const before = await state();
        const proxy = await WalletProxyPage.open(phone, 'pure-proxy-create');
        const opened = await receipt('open pure creation', one.address, () =>
            proxy.createPureProxy(MULTISIG_LABEL, 'Funding Pure', one.label),
        );
        // A pure being created ends back on the wallet.
        walk.at = 'wallet';
        const setupHash = String(eventData(opened, 'multisig', 'NewMultisig').call_hash);
        const setup = await chain.multisigOperation(multisig, setupHash);
        expect(setup).toMatchObject({ depositor: one.address, approvals: [one.address] });
        await viewPending();
        const executed = await receipt('execute pure creation', two.address, () =>
            act(setupHash, 'execute', two.label, 'submit'),
        );
        const pure = eventData(executed, 'proxy', 'PureCreated');
        payer = String(pure.pure);
        payerLabel = 'Funding Pure';
        expect(pure.who).toBe(multisig);
        expect(await chain.proxyRelationships(payer)).toEqual([{ delegate: multisig, proxyType: 'Any', delay: 0 }]);
        expect(await chain.multisigOperation(multisig, setupHash)).toBeNull();
        const after = await state();
        expect(after.oneNonce).toBe(before.oneNonce + 1);
        expect(after.twoNonce).toBe(before.twoNonce + 1);
        expect(after.one.reserved).toBe(before.one.reserved);
        expect(before.one.free - after.one.free).toBe(opened.actualFeeRao);
        expect(before.two.free - after.two.free).toBe(executed.actualFeeRao);
        expect(after.multisig).toEqual({ free: constants.existentialDeposit, reserved: pureDeposit });
        expect(after.payer).toEqual({ free: 0n, reserved: 0n });
        await toWallet();
        await expectAccountListed(app, payer, payerLabel);

        // Setup required the second signature. Return its available funds through the real MAX UI;
        // the target-operation refusals below prove what the resulting balance cannot pay.
        await select(two.label);
        await prepareDirectTransfer(app, E2E_ALICE_ADDRESS, 'MAX');
        const drainBefore = await state();
        const donorBefore = await chain.freeBalance(E2E_ALICE_ADDRESS);
        const drained = await receipt('return participant two setup funds', two.address, () =>
            submitPreparedTransfer(app),
        );
        const returned = transferEvent(drained, two.address, E2E_ALICE_ADDRESS);
        const drainAfter = await state();
        expect(drainAfter.twoNonce).toBe(drainBefore.twoNonce + 1);
        expect(drainAfter.two.reserved).toBe(drainBefore.two.reserved);
        expect(drainBefore.two.free - drainAfter.two.free).toBe(returned + drained.actualFeeRao);
        expect(await chain.freeBalance(E2E_ALICE_ADDRESS)).toBe(donorBefore + returned);
        pureSetup = { constants, before, after, setupHash, setup, drainBefore, drainAfter };
    }

    await select(payerLabel);
    await prepareFromMultisig(recipient, '1', one.label);
    await page.expectSigningEnabled();
    const beforeOpen = await state();
    const opened = await receipt('open target transfer', one.address, () => page.submitPreparedTransfer());
    walk.at = 'wallet';
    expect(opened.events.filter((event) => event.section === 'balances' && event.method === 'Transfer')).toEqual([]);
    const callHash = String(eventData(opened, 'multisig', 'NewMultisig').call_hash);
    expect(callHash).toMatch(/^0x[0-9a-f]{64}$/i);
    if (!throughPure) expect(callHash).toBe(directHash);
    const pending = await chain.multisigOperation(multisig, callHash);
    expect(pending).toMatchObject({ depositor: one.address, approvals: [one.address] });
    expect(pending!.when).toEqual({
        height: await chain.blockNumberAt(opened.blockHash),
        index: opened.extrinsicIndex,
    });
    const afterOpen = await state();
    expect(afterOpen.oneNonce).toBe(beforeOpen.oneNonce + 1);
    expect(afterOpen.one.reserved - beforeOpen.one.reserved).toBe(pending!.deposit);
    expect(beforeOpen.one.free - afterOpen.one.free).toBe(pending!.deposit + opened.actualFeeRao);
    expect(afterOpen.recipient).toBe(beforeOpen.recipient);
    expect(afterOpen.payer).toEqual(beforeOpen.payer);
    expect(afterOpen.two).toEqual(beforeOpen.two);
    expect(afterOpen.twoNonce).toBe(beforeOpen.twoNonce);
    expect(afterOpen.multisigNonce).toBe(beforeOpen.multisigNonce);
    const unchanged = async (action: 'approve' | 'execute', participant: typeof one, operation = pending) => {
        const before = await state();
        await act(callHash, action, participant.label, 'blocked');
        await chain.waitForBlocks(1);
        expect(await state()).toEqual(before);
        expect(await chain.multisigOperation(multisig, callHash)).toEqual(operation);
    };
    await viewPending();
    await unchanged('approve', two);
    await unchanged('execute', two);
    await topUp(two.address, MULTISIG_FUNDING_RAO, 'participant two target admission funding');
    await select(MULTISIG_LABEL);
    await viewPending();
    // Its signature can be collected (submitted below), but the actual transfer payer remains empty.
    await unchanged('execute', two);
    const beforeApprove = await state();
    const approved = await receipt('approve target without executing', two.address, () =>
        act(callHash, 'approve', two.label, 'submit'),
    );
    expect(approved.events.filter((event) => event.section === 'balances' && event.method === 'Transfer')).toEqual([]);
    expect(
        approved.events.filter((event) => event.section === 'multisig' && event.method === 'MultisigExecuted'),
    ).toEqual([]);
    const thresholdMet = await chain.multisigOperation(multisig, callHash);
    expect(thresholdMet).toEqual({
        ...pending!,
        approvals: [one.address, two.address].sort((a, b) =>
            Buffer.compare(Buffer.from(decodeAddress(a)), Buffer.from(decodeAddress(b))),
        ),
    });
    const afterApprove = await state();
    expect(afterApprove.twoNonce).toBe(beforeApprove.twoNonce + 1);
    expect(beforeApprove.two.free - afterApprove.two.free).toBe(approved.actualFeeRao);
    expect(afterApprove.two.reserved).toBe(beforeApprove.two.reserved);
    expect(afterApprove.one).toEqual(beforeApprove.one);
    expect(afterApprove.oneNonce).toBe(beforeApprove.oneNonce);
    expect(afterApprove.multisigNonce).toBe(beforeApprove.multisigNonce);
    expect(afterApprove.payer).toEqual(beforeApprove.payer);
    expect(afterApprove.recipient).toBe(beforeApprove.recipient);
    await page.expectPendingOperations(1);
    await unchanged('execute', one, thresholdMet);
    await unchanged('execute', two, thresholdMet);

    await topUp(
        multisig,
        MULTISIG_FUNDING_RAO,
        throughPure ? 'rich controller, empty pure' : 'direct transfer funding',
    );
    if (throughPure) {
        await select(MULTISIG_LABEL);
        await viewPending();
        await unchanged('execute', one, thresholdMet);
        await unchanged('execute', two, thresholdMet);
        expect(await chain.accountBalance(payer)).toEqual({ free: 0n, reserved: 0n });
        // Move the controller's added funds to the pure through a separately approved Send.
        // The target's call hash/timepoint/approvals must survive this funding operation unchanged.
        await select(MULTISIG_LABEL);
        await prepareFromMultisig(payer, raoToTaoString(MULTISIG_FUNDING_RAO), one.label);
        const beforeFundOpen = await state();
        const fundOpened = await receipt('open controller-to-pure funding', one.address, () =>
            page.submitPreparedTransfer(),
        );
        walk.at = 'wallet';
        const fundHash = String(eventData(fundOpened, 'multisig', 'NewMultisig').call_hash);
        expect(fundHash).not.toBe(callHash);
        const funding = await chain.multisigOperation(multisig, fundHash);
        expect(funding).toMatchObject({ depositor: one.address, approvals: [one.address] });
        const afterFundOpen = await state();
        expect(afterFundOpen.oneNonce).toBe(beforeFundOpen.oneNonce + 1);
        expect(afterFundOpen.one.reserved - beforeFundOpen.one.reserved).toBe(funding!.deposit);
        expect(beforeFundOpen.one.free - afterFundOpen.one.free).toBe(funding!.deposit + fundOpened.actualFeeRao);
        expect(afterFundOpen.two).toEqual(beforeFundOpen.two);
        expect(afterFundOpen.twoNonce).toBe(beforeFundOpen.twoNonce);
        expect(afterFundOpen.payer).toEqual(beforeFundOpen.payer);
        expect(await chain.multisigOperation(multisig, callHash)).toEqual(thresholdMet);
        await viewPending(2);
        const fundBefore = await state();
        const fundExecuted = await receipt('execute controller-to-pure funding', two.address, () =>
            act(fundHash, 'execute', two.label, 'submit'),
        );
        transferEvent(fundExecuted, multisig, payer, MULTISIG_FUNDING_RAO);
        expect(await chain.multisigOperation(multisig, fundHash)).toBeNull();
        expect(await chain.multisigOperation(multisig, callHash)).toEqual(thresholdMet);
        const fundAfter = await state();
        expect(fundAfter.one.reserved).toBe(fundBefore.one.reserved - funding!.deposit);
        expect(fundAfter.one.free).toBe(fundBefore.one.free + funding!.deposit);
        expect(fundAfter.oneNonce).toBe(fundBefore.oneNonce);
        expect(fundAfter.two.reserved).toBe(fundBefore.two.reserved);
        expect(fundBefore.two.free - fundAfter.two.free).toBe(fundExecuted.actualFeeRao);
        expect(fundAfter.twoNonce).toBe(fundBefore.twoNonce + 1);
        expect(fundAfter.multisig).toEqual({
            free: (pureSetup as { constants: { existentialDeposit: bigint } }).constants.existentialDeposit,
            reserved: pureDeposit,
        });
        expect(fundAfter.payer.free - fundBefore.payer.free).toBe(MULTISIG_FUNDING_RAO);
    }

    await select(MULTISIG_LABEL);
    await viewPending();
    // Opposite executors: direct proves depositor execution; pure proves non-depositor execution.
    // Each participant can execute: the other one is reviewed here, the executor submits below.
    const executor = throughPure ? two : one;
    const beforeEligibility = await state();
    await act(callHash, 'execute', (throughPure ? one : two).label, 'eligible');
    expect(await state()).toEqual(beforeEligibility);
    expect(await chain.multisigOperation(multisig, callHash)).toEqual(thresholdMet);
    const beforeExecute = await state();
    const executed = await receipt('execute target transfer', executor.address, () =>
        act(callHash, 'execute', executor.label, 'submit'),
    );
    const result = eventData(executed, 'multisig', 'MultisigExecuted');
    expect(result.call_hash).toBe(callHash);
    expect(result.timepoint).toEqual(pending!.when);
    expect(result.result).toEqual({ success: true, value: undefined });
    transferEvent(executed, payer, recipient, TRANSFER_AMOUNT_RAO);
    if (throughPure)
        expect(eventData(executed, 'proxy', 'ProxyExecuted').result).toEqual({ success: true, value: undefined });
    expect(await chain.multisigOperation(multisig, callHash)).toBeNull();
    const afterExecute = await state();
    expect(afterExecute.oneNonce).toBe(beforeExecute.oneNonce + (throughPure ? 0 : 1));
    expect(afterExecute.twoNonce).toBe(beforeExecute.twoNonce + (throughPure ? 1 : 0));
    expect(afterExecute.one.reserved).toBe(beforeExecute.one.reserved - pending!.deposit);
    expect(afterExecute.one.free).toBe(
        beforeExecute.one.free + pending!.deposit - (throughPure ? 0n : executed.actualFeeRao),
    );
    expect(afterExecute.two.reserved).toBe(beforeExecute.two.reserved);
    expect(afterExecute.two.free).toBe(beforeExecute.two.free - (throughPure ? executed.actualFeeRao : 0n));
    expect(afterExecute.payer.free).toBe(beforeExecute.payer.free - TRANSFER_AMOUNT_RAO);
    expect(afterExecute.payer.reserved).toBe(beforeExecute.payer.reserved);
    expect(afterExecute.payerNonce).toBe(beforeExecute.payerNonce);
    expect(afterExecute.multisigNonce).toBe(beforeExecute.multisigNonce);
    expect(afterExecute.recipient - beforeExecute.recipient).toBe(TRANSFER_AMOUNT_RAO);
    expect(afterExecute.multisig.reserved).toBe(pureDeposit);
    await page.expectPendingOperations(0);
}

// Each independent full sequence owns one official persistent Maestro MCP process.
test.describe('Multisig staged funding', () => {
    test.use({ persistentMaestro: true });
    for (const throughPure of [false, true]) {
        test(
            throughPure
                ? 'funds and executes the same multisig operation through an initially empty pure'
                : 'allows the first approval while the multisig balance is zero',
            async ({ phone, chain }) => {
                await fundingSequence(phone, chain, throughPure);
            },
        );
    }
});

// One phone holds Alice's and Bob's keys; Charlie is the co-signer on another phone. The app cannot
// open an operation by hash alone, so his is the one chain call here that no UI on this phone makes.
test.describe('Multisig 2 of 3', () => {
    test.use({ persistentMaestro: true });

    test('shares the setup, cancels one operation and executes another by pasted call data', async ({
        phone,
        chain,
    }) => {
        const app = await setupDevAccounts(phone, chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
        ]);
        const created = await createParticipantMultisig(phone);
        const multisig = created.address;

        // The shared setup is the same account, and the imported one is what signs below.
        const exportPage = await WalletMultisigPage.open(phone, 'multisig-export-setup');
        const encryptedSetup = await exportPage.exportSetup(SHARE_PASSPHRASE);
        await exportPage.leaveShare();
        await removeAccountThroughUi(app, MULTISIG_LABEL);
        const page = await WalletMultisigPage.open(phone, 'multisig-import-setup');
        expect(await page.importSetup(encryptedSetup, SHARE_PASSPHRASE, multisig)).toBe(multisig);
        const walk = new PhoneWalk(app, page);

        const recipient = chain.devPair('dave').address;
        const state = async () => ({
            alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
            aliceNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            bob: await chain.accountBalance(E2E_BOB_ADDRESS),
            bobNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            charlie: await chain.accountBalance(E2E_CHARLIE_ADDRESS),
            charlieNonce: await chain.accountNonce(E2E_CHARLIE_ADDRESS),
            multisig: await chain.accountBalance(multisig),
            recipient: await chain.freeBalance(recipient),
        });
        const signed = async (signer: string, action: () => Promise<void>) => {
            const step = await captureExtrinsicBeforeStep(chain, signer);
            await action();
            const evidence = await page.readOperation(chain, step);
            expectFeePayer(evidence, signer);
            return evidence;
        };

        // Alice funds it the way a user does.
        await walk.select('Alice');
        await prepareDirectTransfer(app, multisig, raoToTaoString(MULTISIG_FUNDING_RAO));
        const funded = await signed(E2E_ALICE_ADDRESS, () => submitPreparedTransfer(app));
        expect(eventData(funded, 'balances', 'Transfer')).toEqual({
            amount: MULTISIG_FUNDING_RAO,
            from: E2E_ALICE_ADDRESS,
            to: multisig,
        });

        // Alice opens an operation and changes her mind. Only its opener can cancel it. Its amount
        // differs from Charlie's below: the same call would be one this phone already knows.
        await walk.select(MULTISIG_LABEL);
        await walk.prepare(recipient, '2', 'Alice');
        await page.expectSigningEnabled();
        const beforeOpen = await state();
        const opened = await signed(E2E_ALICE_ADDRESS, () => page.submitPreparedTransfer());
        walk.at = 'wallet';
        const openedHash = String(eventData(opened, 'multisig', 'NewMultisig').call_hash);
        const openedOperation = await chain.multisigOperation(multisig, openedHash);
        expect(openedOperation).toMatchObject({ depositor: E2E_ALICE_ADDRESS, approvals: [E2E_ALICE_ADDRESS] });
        expect(openedOperation!.when).toEqual({
            height: await chain.blockNumberAt(opened.blockHash),
            index: opened.extrinsicIndex,
        });
        const afterOpen = await state();
        expect(afterOpen.alice.reserved - beforeOpen.alice.reserved).toBe(openedOperation!.deposit);
        expect(beforeOpen.alice.free - afterOpen.alice.free).toBe(openedOperation!.deposit + opened.actualFeeRao);
        expect(afterOpen.recipient).toBe(beforeOpen.recipient);

        await walk.viewPending();
        const cancelled = await signed(E2E_ALICE_ADDRESS, () => page.cancelPending());
        walk.at = 'pending-list';
        const cancelledEvent = eventData(cancelled, 'multisig', 'MultisigCancelled');
        expect(cancelledEvent.multisig).toBe(multisig);
        expect(cancelledEvent.call_hash).toBe(openedHash);
        expect(await chain.multisigOperation(multisig, openedHash)).toBeNull();
        const afterCancel = await state();
        expect(afterCancel.aliceNonce).toBe(beforeOpen.aliceNonce + 2);
        expect(afterCancel.alice.reserved).toBe(beforeOpen.alice.reserved);
        expect(beforeOpen.alice.free - afterCancel.alice.free).toBe(opened.actualFeeRao + cancelled.actualFeeRao);
        expect(afterCancel.bobNonce).toBe(beforeOpen.bobNonce);
        expect(afterCancel.multisig).toEqual(beforeOpen.multisig);
        expect(afterCancel.recipient).toBe(beforeOpen.recipient);
        await page.expectPendingOperations(0);

        // Charlie, on his phone, opens one by hash: no block holds its call, and this phone has none.
        const callData = chain.transferCallData(recipient, TRANSFER_AMOUNT_RAO);
        const callHash = await chain.openMultisigByHash('charlie', SIGNATORIES, MULTISIG_THRESHOLD, callData);
        const operation = await chain.multisigOperation(multisig, callHash);
        expect(operation).toMatchObject({ depositor: E2E_CHARLIE_ADDRESS, approvals: [E2E_CHARLIE_ADDRESS] });
        await walk.viewPending();
        await page.openPendingItem(callHash);
        walk.at = 'pending-item';
        // An unknown call can be approved, not executed.
        await page.expectApproveOnly();

        // Someone's wrong call data is refused, and nothing happens.
        const beforeWrong = await state();
        await page.rejectMismatchedCallData(chain.transferCallData(E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO * 2n));
        await chain.waitForBlocks(1);
        expect(await state()).toEqual(beforeWrong);
        expect(await chain.multisigOperation(multisig, callHash)).toEqual(operation);
        await page.expectApproveOnly();

        // The call Charlie sends is accepted, and Bob's signature completes it at once.
        await page.keepCallData(callData);
        const beforeExecute = await state();
        const executed = await signed(E2E_BOB_ADDRESS, () => walk.act(callHash, 'execute', 'Bob', 'submit'));
        const result = eventData(executed, 'multisig', 'MultisigExecuted');
        expect(result.multisig).toBe(multisig);
        expect(result.call_hash).toBe(callHash);
        expect(result.result).toEqual({ success: true, value: undefined });
        expect(eventData(executed, 'balances', 'Transfer')).toEqual({
            amount: TRANSFER_AMOUNT_RAO,
            from: multisig,
            to: recipient,
        });
        expect(await chain.multisigOperation(multisig, callHash)).toBeNull();
        const afterExecute = await state();
        expect(afterExecute.bobNonce).toBe(beforeExecute.bobNonce + 1);
        expect(beforeExecute.bob.free - afterExecute.bob.free).toBe(executed.actualFeeRao);
        expect(afterExecute.bob.reserved).toBe(beforeExecute.bob.reserved);
        expect(afterExecute.charlie.reserved).toBe(beforeExecute.charlie.reserved - operation!.deposit);
        expect(afterExecute.charlie.free).toBe(beforeExecute.charlie.free + operation!.deposit);
        expect(afterExecute.alice).toEqual(beforeExecute.alice);
        expect(afterExecute.aliceNonce).toBe(beforeExecute.aliceNonce);
        expect(beforeExecute.multisig.free - afterExecute.multisig.free).toBe(TRANSFER_AMOUNT_RAO);
        expect(afterExecute.recipient - beforeExecute.recipient).toBe(TRANSFER_AMOUNT_RAO);
        await page.expectPendingOperations(0);
        await walk.toWallet();
    });
});
