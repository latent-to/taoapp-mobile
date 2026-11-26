/**
 * The Ledger devices the wallet knows, read from its accounts: each Ledger account records
 * the device it last connected through, so a device is the accounts that name it. Nothing
 * is kept about a device apart from its accounts — remove them and the device is gone.
 */
import { ledgerModelFromName } from '@/src/lib/ledger-account';
import { sortAccountsByLabel } from '@/src/lib/account-list';
import { ledgerDeviceLabel } from '@/src/types/ledger';
import type { StoredWallet } from '@/src/types/wallet';

/** The group of accounts that name no device yet — restored ones, until linked. */
export const UNKNOWN_LEDGER_DEVICE = 'Not linked to a device';

export interface LedgerDeviceGroup {
    /** The device's id; null for accounts that have not named a device yet. */
    id: string | null;
    label: string;
    accounts: StoredWallet[];
}

/**
 * Ledger accounts by the device they last connected through, with accounts sorted by label
 * within each device. Accounts that name no device yet come last, gathered by the model they
 * name (a Ledger restored from a backup knows its model, not yet its device) and together
 * when they name none.
 */
export function groupLedgerDevices(wallets: readonly StoredWallet[]): LedgerDeviceGroup[] {
    const known = new Map<string, LedgerDeviceGroup>();
    const unknown: StoredWallet[] = [];
    for (const wallet of wallets) {
        if (wallet.source !== 'ledger') continue;
        const ledger = wallet.ledger;
        if (!ledger?.deviceId) {
            unknown.push(wallet);
            continue;
        }
        const group = known.get(ledger.deviceId) ?? {
            id: ledger.deviceId,
            label: UNKNOWN_LEDGER_DEVICE,
            accounts: [],
        };
        group.accounts.push(wallet);
        // Named by the account that knows the device best: its model's own name first.
        const best =
            group.accounts.find(account => account.ledger?.deviceModelName) ?? group.accounts[0];
        group.label = ledgerDeviceLabel({
            id: ledger.deviceId,
            name: best.ledger?.deviceName ?? '',
            model: best.ledger?.deviceModel ?? '',
            modelName: best.ledger?.deviceModelName,
        });
        known.set(ledger.deviceId, group);
    }
    const groups = [...known.values()];
    const byModel = new Map<string, StoredWallet[]>();
    for (const wallet of unknown) {
        const label = notLinkedLabel(wallet.ledger?.deviceModelName);
        byModel.set(label, [...(byModel.get(label) ?? []), wallet]);
    }
    for (const [label, accounts] of byModel) groups.push({ id: null, label, accounts });
    // Sort only after naming the devices: the first account with model metadata still wins.
    for (const group of groups) group.accounts = sortAccountsByLabel(group.accounts);
    return groups;
}

/** A model's group before its device is linked here. */
function notLinkedLabel(modelName: string | undefined): string {
    const model = ledgerModelFromName(modelName);
    return model ? `${model.modelName} · not linked yet` : UNKNOWN_LEDGER_DEVICE;
}
