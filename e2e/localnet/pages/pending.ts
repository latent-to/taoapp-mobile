import { expect } from '@playwright/test';
import type { ChainHarness } from '../fixtures/chain';
import type { PhoneApp, PhoneHarness } from '../fixtures/phone';
import { openMorePage } from './app';
import { readProxyOperation, type ProxyOperationEvidence } from './proxy';
import type { ExtrinsicBeforeStep } from '../fixtures/extrinsic-by-nonce';

export type PendingOperationEvidence = ProxyOperationEvidence;

export async function readPendingOperation(
    chain: ChainHarness,
    before: ExtrinsicBeforeStep,
): Promise<PendingOperationEvidence> {
    const evidence = await readProxyOperation(chain, before, 180_000);
    const finalizedBlockHash = await chain.waitForFinalizedBlockHash(evidence.blockHash);
    expect(finalizedBlockHash.toLowerCase()).toBe(evidence.blockHash.toLowerCase());
    return evidence;
}

export class WalletPendingPage {
    constructor(readonly page: PhoneApp) {}

    static async open(phone: PhoneHarness, onWallet = false): Promise<WalletPendingPage> {
        const page = phone.currentApp();
        await openMorePage(page, 'pending', onWallet);
        return new WalletPendingPage(page);
    }

    /** From Pending's list, or with the item already open. */
    async expectSingleAnnouncement(status: 'Pending' | 'Ready', itemOpen = false): Promise<void> {
        await this.page.runFlow('expect_single_announcement.yaml', {
            STATUS_PATTERN: status === 'Ready' ? '.*READY.*' : '.*Can run in.*',
            STATUS_TIMEOUT_MS: String(status === 'Ready' ? 120_000 : 30_000),
            ITEM_OPEN: String(itemOpen),
        });
    }

    async expectExecutable(enabled: boolean): Promise<void> {
        await this.page.runFlow('expect_announcement_executable.yaml', { ENABLED: String(enabled) });
    }

    async expectCallHash(callHash: string): Promise<void> {
        expect(callHash).toMatch(/^0x[0-9a-f]{64}$/i);
        await this.page.runFlow('expect_pending_call_hash.yaml', { CALL_HASH: callHash });
    }

    async execute(executorLabel: string): Promise<void> {
        await this.page.runFlow('execute_announcement.yaml', {
            EXECUTOR_LABEL: executorLabel,
            FEE_TIMEOUT_MS: '35000',
            RESULT_TIMEOUT_MS: '180000',
        });
    }

    async rejectAsAccountOwner(realLabel: string): Promise<void> {
        await this.page.runFlow('reject_announcement.yaml', { REAL_LABEL: realLabel, RESULT_TIMEOUT_MS: '180000' });
    }

    /** From Pending's list, with the item closed, back to the wallet. */
    async leaveList(): Promise<void> {
        await this.page.runFlow('leave_pending.yaml', { ITEM_OPEN: 'false' });
    }

    async expectEmpty(): Promise<void> {
        await this.page.runFlow('expect_pending_count.yaml', { COUNT: '0' });
    }

    /** Nothing waits any more: the More hub has no door to Pending, once the tabs have read. */
    static async expectNothingWaits(phone: PhoneHarness): Promise<void> {
        await phone.currentApp().runFlow('expect_no_pending_door.yaml', { TIMEOUT_MS: '60000', ON_WALLET: 'true' });
    }

    async close(): Promise<void> {
        await this.page.runFlow('close_page.yaml');
    }
}
