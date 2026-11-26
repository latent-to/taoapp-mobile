import type { PhoneApp } from '../fixtures/phone';

export type E2eAccountType = 'sr25519' | 'ed25519';

/**
 * An account row speaks its badge after its name ("Alice, Dev"), so the name is matched
 * whole, with or without a spoken badge after the comma. `Alice` is still not `Alice Localnet`.
 */
export function accountRowText(label: string): string {
    return `^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(, .+)?$`;
}

export async function enableDeveloperMode(page: PhoneApp): Promise<void> {
    await page.runFlow('enable_developer_mode.yaml');
}

export async function switchToCustomEndpoint(page: PhoneApp, endpoint: string): Promise<void> {
    await page.runFlow('switch_to_custom_endpoint.yaml', { ENDPOINT: endpoint });
}

/** From wherever a step ended: Account details and Manage accounts are pushed over the tabs. */
export async function returnToWallet(page: PhoneApp): Promise<void> {
    await page.runFlow('close_page.yaml');
}

export async function selectAccountByLabel(page: PhoneApp, label: string): Promise<void> {
    await page.runFlow('select_account_by_label.yaml', { LABEL_PATTERN: accountRowText(label) });
}

export async function expectAccountListed(page: PhoneApp, address: string, label?: string): Promise<void> {
    if (label)
        await page.runFlow('expect_account_label.yaml', { ADDRESS: address, LABEL_PATTERN: accountRowText(label) });
    else await page.runFlow('expect_account_listed.yaml', { ADDRESS: address });
}

/** Navigation is UI only. Each function opens the same destination as its extension page object. */
export async function openMorePage(page: PhoneApp, door: 'pending', onWallet = false): Promise<void> {
    await page.runFlow('open_more_page.yaml', {
        DOOR: `${door}-door`,
        TITLE_ID: 'PendingTitle',
        ...(onWallet ? { ON_WALLET: 'true' } : {}),
    });
}

/** The account named in Manage accounts, or the active one (its row is read out with ", active"). */
const accountRowPattern = (label?: string): string => (label ? accountRowText(label) : '^.+, active(, .+)?$');

/** An account's actions sheet, opened from its row in Manage accounts. */
export async function openAccountActions(page: PhoneApp, label?: string, onWallet = false): Promise<void> {
    await page.runFlow('open_account_actions.yaml', {
        LABEL_PATTERN: accountRowPattern(label),
        ...(onWallet ? { ON_WALLET: 'true' } : {}),
    });
}

/**
 * An account's own page, opened from its actions sheet: its proxies, the pures it is creating and
 * what they hold reserved (the Proxies page is gone, 2026-10-29).
 */
export async function openAccountDetails(page: PhoneApp, label?: string, onWallet = false): Promise<void> {
    await page.runFlow('open_account_details.yaml', {
        LABEL_PATTERN: accountRowPattern(label),
        ...(onWallet ? { ON_WALLET: 'true' } : {}),
    });
}

/** Native Send shared by multisig initiation and delayed-proxy setup. */
export async function prepareTransfer(
    page: PhoneApp,
    recipient: string,
    amountTao: string,
    signatoryLabel: string,
): Promise<void> {
    await page.runFlow('prepare_transfer.yaml', {
        RECIPIENT: recipient,
        AMOUNT: amountTao,
        SIGNATORY_LABEL: signatoryLabel,
        CHECK_ROUTE: 'true',
    });
}

/** Native Send from an account with one way to sign: it shows no chooser. The chain proves the signer. */
export async function prepareDirectTransfer(
    page: PhoneApp,
    recipient: string,
    amountTao: string,
    sendAlreadyOpen = false,
): Promise<void> {
    await page.runFlow('prepare_transfer.yaml', {
        RECIPIENT: recipient,
        AMOUNT: amountTao,
        CHECK_ROUTE: 'false',
        ...(sendAlreadyOpen ? { ON_SEND: 'true' } : {}),
    });
}

export async function submitPreparedTransfer(page: PhoneApp): Promise<void> {
    await page.runFlow('submit_transfer.yaml');
}
