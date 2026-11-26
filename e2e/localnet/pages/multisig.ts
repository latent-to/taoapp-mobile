import { expect } from '@playwright/test';
import type { ChainHarness } from '../fixtures/chain';
import type { PhoneApp, PhoneHarness } from '../fixtures/phone';
import {
    accountRowText,
    openMorePage,
    selectAccountByLabel,
    prepareTransfer,
    submitPreparedTransfer,
    openAccountDetails,
} from './app';
import { readProxyOperation, type ProxyOperationEvidence } from './proxy';
import type { ExtrinsicBeforeStep } from '../fixtures/extrinsic-by-nonce';

export type MultisigOperationEvidence = ProxyOperationEvidence;
const MULTISIG_LABEL = 'Stage 5 Multisig';

export class WalletMultisigPage {
    constructor(readonly page: PhoneApp) {}

    static async open(phone: PhoneHarness, screen: string): Promise<WalletMultisigPage> {
        const page = phone.currentApp();
        if (screen === 'multisig-create' || screen === 'multisig-import-setup') {
            await page.runFlow('open_multisig.yaml', {
                MODE: screen === 'multisig-create' ? 'create' : 'import',
                ON_WALLET: 'true',
            });
        } else {
            // Both screens start from Wallet, where the step before them ended.
            await selectAccountByLabel(page, MULTISIG_LABEL);
            await openAccountDetails(page, MULTISIG_LABEL, true);
            await page.runFlow('open_multisig_share.yaml');
        }
        return new WalletMultisigPage(page);
    }

    async createMultisig(signatories: readonly string[], label: string): Promise<string> {
        if (signatories.length < 2) throw new Error('A multisig requires at least two signatories.');
        await this.page.writeClipboard('not-an-address');
        await this.page.runFlow('preview_multisig_journey.yaml', {
            SIGNATORIES: JSON.stringify(signatories),
            LABEL: label,
        });
        const address = await this.page.readClipboard();
        expect(address).toMatch(/^5[1-9A-HJ-NP-Za-km-z]{47}$/);
        await this.page.runFlow('keep_created_multisig.yaml', {
            ADDRESS: address,
            LABEL_PATTERN: accountRowText(label),
        });
        return address;
    }

    async exportSetup(passphrase: string): Promise<string> {
        await this.page.writeClipboard('not-a-share');
        await this.page.runFlow('export_multisig_setup.yaml', { PASSPHRASE: passphrase });
        const share = await this.page.readClipboard();
        expect(share).toMatch(/^taomsig:v1:/);
        return share;
    }

    async importSetup(encryptedSetup: string, passphrase: string, expectedAddress: string): Promise<string> {
        await this.page.writeClipboard('not-an-address');
        await this.page.runFlow('import_multisig_setup.yaml', { SHARE: encryptedSetup, PASSPHRASE: passphrase });
        // Read the product's preview, never return the expected address as if it came from the UI.
        const importedAddress = await this.page.readClipboard();
        expect(importedAddress).toBe(expectedAddress);
        await this.page.runFlow('keep_multisig_setup.yaml');
        await this.page.runFlow('expect_account_label.yaml', {
            ADDRESS: expectedAddress,
            LABEL_PATTERN: accountRowText(MULTISIG_LABEL),
            ON_WALLET: 'true',
        });
        return importedAddress;
    }

    async prepareTransfer(recipient: string, amountTao: string, signatoryLabel: string): Promise<void> {
        await prepareTransfer(this.page, recipient, amountTao, signatoryLabel);
    }

    async submitPreparedTransfer(): Promise<void> {
        await submitPreparedTransfer(this.page);
    }

    async expectSigningEnabled(): Promise<void> {
        await this.page.runFlow('expect_transfer_signing.yaml', { ENABLED: 'true' });
    }

    async attemptBlockedSigning(): Promise<void> {
        await this.page.runFlow('attempt_blocked_transfer.yaml');
    }

    async expectNoSubmission(): Promise<void> {
        await this.page.runFlow('expect_no_submission.yaml');
    }

    async readOperation(chain: ChainHarness, before: ExtrinsicBeforeStep): Promise<MultisigOperationEvidence> {
        return readProxyOperation(chain, before);
    }

    async viewPendingOperations(count = 1, onWallet = false): Promise<void> {
        await openMorePage(this.page, 'pending', onWallet);
        await this.expectPendingOperations(count);
    }

    async expectPendingOperations(count: number): Promise<void> {
        await this.page.runFlow('expect_pending_count.yaml', { COUNT: String(count) });
    }

    async pendingAction(
        callHash: string,
        action: 'approve' | 'execute',
        signatoryLabel: string,
        mode: 'blocked' | 'eligible' | 'submit',
        itemOpen = false,
        issue = 'Not enough TAO.*',
    ): Promise<void> {
        await this.page.runFlow('multisig_pending_action.yaml', {
            CALL_HASH: callHash,
            ACTION: action,
            SIGNATORY_LABEL: signatoryLabel,
            MODE: mode,
            ISSUE: issue,
            ITEM_OPEN: String(itemOpen),
        });
    }

    async leaveShare(): Promise<void> {
        await this.page.runFlow('leave_multisig_share.yaml');
    }

    async leaveSend(): Promise<void> {
        await this.page.runFlow('leave_send.yaml');
    }

    async leavePending(itemOpen: boolean): Promise<void> {
        await this.page.runFlow('leave_pending.yaml', { ITEM_OPEN: String(itemOpen) });
    }

    async cancelPending(): Promise<void> {
        await this.page.runFlow('multisig_cancel_pending.yaml');
    }

    async openPendingItem(callHash: string): Promise<void> {
        await this.page.runFlow('open_pending_item.yaml', { CALL_HASH: callHash });
    }

    /** With the item open. */
    async rejectMismatchedCallData(callDataHex: string): Promise<void> {
        await this.page.runFlow('reject_mismatched_call_data.yaml', { CALL_DATA: callDataHex });
    }

    /** With the item open and something already typed in its call field. */
    async keepCallData(callDataHex: string): Promise<void> {
        await this.page.runFlow('keep_call_data.yaml', { CALL_DATA: callDataHex });
    }

    async expectApproveOnly(): Promise<void> {
        await this.page.runFlow('expect_approve_only.yaml');
    }

    async close(): Promise<void> {
        await this.page.runFlow('close_page.yaml');
    }
}

/**
 * Where the phone stands and who is active. A step never asks the screen what the test already
 * knows: every such question Maestro answers "no" costs it seven seconds.
 */
export class PhoneWalk {
    at: 'wallet' | 'send' | 'pending-list' | 'pending-item' | 'unknown' = 'wallet';
    private active: string | null = null;

    constructor(
        private readonly app: PhoneApp,
        private readonly page: WalletMultisigPage,
    ) {}

    toWallet = async (): Promise<void> => {
        if (this.at === 'send') await this.page.leaveSend();
        else if (this.at === 'pending-list' || this.at === 'pending-item')
            await this.page.leavePending(this.at === 'pending-item');
        else if (this.at === 'unknown') await this.page.close();
        this.at = 'wallet';
    };

    select = async (label: string): Promise<void> => {
        await this.toWallet();
        if (this.active !== label) await selectAccountByLabel(this.app, label);
        this.active = label;
    };

    viewPending = async (count = 1): Promise<void> => {
        await this.toWallet();
        await this.page.viewPendingOperations(count, true);
        this.at = 'pending-list';
    };

    act = async (
        hash: string,
        action: 'approve' | 'execute',
        signer: string,
        mode: 'blocked' | 'eligible' | 'submit',
    ): Promise<void> => {
        await this.page.pendingAction(hash, action, signer, mode, this.at === 'pending-item');
        this.at = mode === 'submit' ? 'pending-list' : 'pending-item';
    };

    prepare = async (to: string, amount: string, signer: string): Promise<void> => {
        await this.page.prepareTransfer(to, amount, signer);
        this.at = 'send';
    };
}
