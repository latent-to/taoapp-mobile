import type { DevPair } from '../fixtures/chain';
import type { PhoneApp, PhoneHarness } from '../fixtures/phone';
import { encodeAddress, mnemonicToMiniSecret, sr25519PairFromSeed } from '@polkadot/util-crypto';
import { accountRowText, expectAccountListed } from './app';

/**
 * The accounts a test starts with. The extension imports them by their expanded secret; on the
 * phone they are the localnet's dev accounts, switched on in Developers after the node of one's
 * own is chosen (2026-10-21) — the same keys, held in the app.
 */
export async function setupDevAccounts(
    phone: PhoneHarness,
    endpoint: string,
    accounts: readonly { label: string; pair: DevPair }[],
): Promise<PhoneApp> {
    if (!accounts.length) throw new Error('At least one dev account is required.');
    const page = await phone.openApp();
    await switchOnDevAccounts(page, endpoint, accounts);
    return page;
}

/** Developer mode, the node of one's own, then the dev accounts, on the open app. */
export async function switchOnDevAccounts(
    page: PhoneApp,
    endpoint: string,
    accounts: readonly { label: string; pair: DevPair }[],
): Promise<void> {
    await page.runFlow('setup_dev_accounts.yaml', {
        ACCOUNTS: JSON.stringify(
            accounts.map((account) => ({
                name: account.label.toLowerCase(),
                label: account.label,
                address: account.pair.address,
            })),
        ),
        ENDPOINT: endpoint,
    });
}

/** The account a phrase derives with the wallet's default key type. */
export function addressOfPhrase(phrase: string): string {
    return encodeAddress(sr25519PairFromSeed(mnemonicToMiniSecret(phrase)).publicKey, 42);
}

export async function importSoftwareAccount(
    page: PhoneApp,
    secret: string,
    label: string,
    expectedAddress: string,
    knownOnWalletWithPin = false,
): Promise<void> {
    const known: Record<string, string> = knownOnWalletWithPin ? { ON_WALLET: 'true', PIN_SET: 'true' } : {};
    await page.runFlow('import_software_account.yaml', { SECRET: secret, LABEL: label, KEY_TYPE: 'sr25519', ...known });
    if (knownOnWalletWithPin)
        await page.runFlow('expect_account_label.yaml', {
            ADDRESS: expectedAddress,
            LABEL_PATTERN: accountRowText(label),
            ON_WALLET: 'true',
        });
    else await expectAccountListed(page, expectedAddress, label);
}

/** Generate a disposable localnet key through the real creation and random phrase-check UI. */
export async function createSoftwareAccount(page: PhoneApp, label: string, firstOfRun = false): Promise<string> {
    await page.writeClipboard('');
    await page.runFlow('create_wallet.yaml', { PHASE: 'prepare', LABEL: label, FIRST: String(firstOfRun) });
    // Never print these synthetic fixture words or retain them in source/reports.
    const words = (await page.readClipboard()).trim().split(/\s+/);
    if (![12, 24].includes(words.length) || words.some((word) => !/^[a-z]+$/.test(word))) {
        await page.writeClipboard('');
        throw new Error('The generated fixture phrase could not be read from its UI copy action.');
    }
    let address: string;
    try {
        await page.runFlow('create_wallet.yaml', { PHASE: 'finish', WORDS: JSON.stringify(words) });
        address = addressOfPhrase(words.join(' '));
    } finally {
        words.fill('');
        await page.writeClipboard('');
    }
    // The row is found by the address derived here from the phrase the app showed.
    await page.runFlow('expect_account_label.yaml', {
        ADDRESS: address,
        LABEL_PATTERN: accountRowText(label),
        ON_WALLET: 'true',
    });
    return address;
}

export async function addWatchOnlyAccount(page: PhoneApp, address: string, label: string): Promise<void> {
    await page.runFlow('add_watch_only_account.yaml', { ADDRESS: address, LABEL: label, ON_WALLET: 'true' });
    await page.runFlow('expect_account_label.yaml', {
        ADDRESS: address,
        LABEL_PATTERN: accountRowText(label),
        ON_WALLET: 'true',
    });
}

export async function removeAccountThroughUi(page: PhoneApp, label: string): Promise<void> {
    await page.runFlow('remove_account_through_ui.yaml', { LABEL_PATTERN: accountRowText(label) });
}
