import { expect } from '@playwright/test';
import type { ChainHarness } from '../fixtures/chain';
import type { PhoneApp, PhoneHarness } from '../fixtures/phone';
import { accountRowText, returnToWallet, selectAccountByLabel, openAccountActions, openAccountDetails } from './app';
import { extrinsicByNonce, type ExtrinsicBeforeStep } from '../fixtures/extrinsic-by-nonce';

export interface ProxyOperationEvidence {
    actualFeeRao: bigint;
    call: unknown;
    blockHash: string;
    events: Awaited<ReturnType<ChainHarness['extrinsicEvents']>>;
    extrinsicIndex: number;
    txHash: string;
}

export async function readProxyOperation(
    chain: ChainHarness,
    before: ExtrinsicBeforeStep,
    timeoutMs?: number,
): Promise<ProxyOperationEvidence> {
    const { txHash, blockHash, extrinsicIndex, events, call } = await extrinsicByNonce(chain, before, timeoutMs);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess')).toHaveLength(1);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicFailed')).toHaveLength(0);
    const feeEvents = events.filter(
        (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
    );
    expect(feeEvents).toHaveLength(1);
    const actualFeeRao = BigInt(String((feeEvents[0].data as Record<string, unknown>).actual_fee));
    expect(actualFeeRao).toBeGreaterThan(0n);
    return { actualFeeRao, blockHash, call, events, extrinsicIndex, txHash };
}

export class WalletProxyPage {
    constructor(readonly page: PhoneApp) {}

    static async open(
        phone: PhoneHarness,
        screen: 'proxy-create' | 'pure-proxy-create' = 'proxy-create',
        onWallet = false,
    ): Promise<WalletProxyPage> {
        const page = phone.currentApp();
        await page.runFlow('open_proxy_create.yaml', {
            OPTION: screen === 'proxy-create' ? 'proxy' : 'pure-proxy',
            ...(onWallet ? { ON_WALLET: 'true' } : {}),
        });
        return new WalletProxyPage(page);
    }

    static async openDetailsFromHome(phone: PhoneHarness, accountLabel: string): Promise<WalletProxyPage> {
        const page = phone.currentApp();
        await returnToWallet(page);
        await selectAccountByLabel(page, accountLabel);
        await openAccountDetails(page, accountLabel);
        return new WalletProxyPage(page);
    }

    async createProxy(delegateAddress: string, proxyType: string, delayBlocks = 0): Promise<void> {
        await this.page.runFlow('create_proxy.yaml', {
            DELEGATE: delegateAddress,
            PROXY_TYPE: proxyType,
            DELAY: String(delayBlocks),
        });
    }

    /** With its Account details open. */
    async expectDelegate(delegateLabel: string, proxyType: string, delayBlocks = 0): Promise<void> {
        await this.page.runFlow('expect_proxy_relationship.yaml', {
            PROXY_TYPE: proxyType,
            DELEGATE_LABEL: delegateLabel,
            DELAY: String(delayBlocks),
        });
    }

    async revokeProxy(delegateLabel: string): Promise<void> {
        await this.page.runFlow('revoke_proxy.yaml', { DELEGATE_LABEL: delegateLabel });
    }

    async createPureProxy(controllerLabel: string, label: string, signatoryLabel = ''): Promise<void> {
        await this.page.runFlow('create_pure_proxy.yaml', {
            // One pattern for an account row: escaped and anchored, so 'Alice' is not 'Alice Localnet'.
            CONTROLLER_PATTERN: controllerLabel === '' ? '' : accountRowText(controllerLabel),
            LABEL: label,
            SIGNATORY_LABEL: signatoryLabel,
        });
    }

    async destroyPureProxy(label: string): Promise<void> {
        await openAccountActions(this.page, label, true);
        await this.page.runFlow('destroy_pure_proxy.yaml');
    }

    /** From Wallet: its removal is shut for what it holds; ends on Send, its way out. */
    async expectRemovalRefused(label: string): Promise<void> {
        await openAccountActions(this.page, label, true);
        await this.page.runFlow('expect_pure_removal_refused.yaml');
    }

    /** After a grant, from the account's own page back to the wallet. */
    async leaveAddProxy(): Promise<void> {
        await this.page.runFlow('leave_add_proxy.yaml');
    }

    /** From an account's page opened through Manage accounts, back to the wallet. */
    async leaveAccountDetails(): Promise<void> {
        await this.page.runFlow('leave_account_details.yaml');
    }

    async close(): Promise<void> {
        await this.page.runFlow('close_page.yaml');
    }
}
