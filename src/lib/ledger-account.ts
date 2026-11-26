import { encodeAddress } from '@polkadot/util-crypto';
import { isSameAccount } from '@/src/lib/address-format';
import type { LedgerDevice } from '@/src/types/ledger';
import { LEDGER_APP_NAME, type LedgerAccountDescriptor } from '@/src/types/wallet';

const DERIVATION_INDEX_LIMIT = 2 ** 31;
const DESCRIPTOR_FIELDS = new Set([
    'version',
    'protocol',
    'app',
    'cryptoType',
    'ss58Prefix',
    'publicKey',
    'derivationPath',
    'accountIndex',
    'addressOffset',
    'deviceId',
    'deviceModel',
    'deviceModelName',
    'deviceName',
    'keyHint',
]);

/** The part of a descriptor that names a device: the only part that may ever change. */
export const LEDGER_DEVICE_FIELDS = [
    'deviceId',
    'deviceModel',
    'deviceModelName',
    'deviceName',
] as const;

export type LedgerDeviceFields = Pick<
    LedgerAccountDescriptor,
    (typeof LEDGER_DEVICE_FIELDS)[number]
>;

/** A connected device as a descriptor records it; blank names are left out. */
export function ledgerDeviceFields(device: LedgerDevice): LedgerDeviceFields {
    const modelName = device.modelName?.trim();
    const name = device.name.trim();
    return {
        deviceId: device.id,
        deviceModel: device.model,
        ...(modelName ? { deviceModelName: modelName } : {}),
        ...(name ? { deviceName: name } : {}),
    };
}

function isDerivationIndex(value: unknown): value is number {
    return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 0 &&
        value < DERIVATION_INDEX_LIMIT
    );
}

/** Reject an entire invalid edit: never turn a pasted path index into another account. */
export function nextLedgerDerivationIndexText(previous: string, next: string): string {
    return next === '' || (/^\d{1,10}$/.test(next) && isDerivationIndex(Number(next)))
        ? next
        : previous;
}
// One extra native character is a rejection sentinel: a long paste must not become
// a different valid ten-digit account before JavaScript sees it.
export const LEDGER_DERIVATION_INDEX_MAX_LENGTH = 11;

/** All five Generic Ed25519 path components are hardened. */
export function buildLedgerDerivationPath(accountIndex: number, addressOffset: number): string {
    if (!isDerivationIndex(accountIndex) || !isDerivationIndex(addressOffset)) {
        throw new Error('Ledger derivation indices must be integers from 0 through 2147483647.');
    }
    return `m/44'/354'/${accountIndex}'/0'/${addressOffset}'`;
}

/** A hydrated public record is not signing authority until this check succeeds. */
export function isValidLedgerAccountDescriptor(
    descriptor: unknown,
    address: string
): descriptor is LedgerAccountDescriptor {
    if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)) return false;
    const prototype = Object.getPrototypeOf(descriptor);
    if (prototype !== Object.prototype && prototype !== null) return false;
    const value = descriptor as Record<string, unknown>;
    // Reject undeclared fields so secrets/session state cannot enter this public descriptor.
    if (Object.keys(value).some(field => !DESCRIPTOR_FIELDS.has(field))) return false;
    if (
        value.version !== 1 ||
        value.protocol !== 'generic' ||
        value.app !== LEDGER_APP_NAME ||
        value.cryptoType !== 'ed25519' ||
        value.ss58Prefix !== 42 ||
        !isDerivationIndex(value.accountIndex) ||
        !isDerivationIndex(value.addressOffset)
    )
        return false;
    if (value.derivationPath !== buildLedgerDerivationPath(value.accountIndex, value.addressOffset))
        return false;
    if (typeof value.publicKey !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(value.publicKey))
        return false;
    for (const field of [...LEDGER_DEVICE_FIELDS, 'keyHint'] as const) {
        if (
            value[field] !== undefined &&
            (typeof value[field] !== 'string' || !value[field].trim())
        )
            return false;
    }
    try {
        return (
            isSameAccount(value.publicKey, address) &&
            encodeAddress(value.publicKey, 42) === address
        );
    } catch {
        return false;
    }
}

/** A Ledger model: the kit's code, its own name, and whether it can reach a phone at all. */
export interface LedgerModel {
    model: string;
    modelName: string;
    /** Only a Bluetooth model can sign on a phone; the others are USB-only. */
    bluetooth: boolean;
}

// The names a desktop sees over USB ("Nano X", "Ledger Nano S Plus"), matched loosely; codes and
// names as the device kit reports them over Bluetooth. Nano S Plus before Nano S: the shorter
// name is contained in the longer one.
const LEDGER_MODELS: readonly { match: RegExp; model: LedgerModel }[] = [
    {
        match: /nano\s*s\s*(plus|\+)/i,
        model: { model: 'nanoSP', modelName: 'Ledger Nano S Plus', bluetooth: false },
    },
    {
        match: /nano\s*s\b/i,
        model: { model: 'nanoS', modelName: 'Ledger Nano S', bluetooth: false },
    },
    { match: /nano\s*x/i, model: { model: 'nanoX', modelName: 'Ledger Nano X', bluetooth: true } },
    { match: /stax/i, model: { model: 'stax', modelName: 'Ledger Stax', bluetooth: true } },
    { match: /flex/i, model: { model: 'flex', modelName: 'Ledger Flex', bluetooth: true } },
];

/** The model a device name names, or null when it names none this app knows. */
export function ledgerModelFromName(name: string | undefined): LedgerModel | null {
    if (!name) return null;
    return LEDGER_MODELS.find(entry => entry.match.test(name))?.model ?? null;
}

/**
 * A Ledger's public record, as the extension writes it in a backup and as a kept definition holds
 * it, read into the descriptor a stored Ledger account carries — or null when the record does
 * not hold together: ed25519, the path canonical for its indices, and the address the one the
 * public key encodes. The model the extension saw over USB names the device until it is linked.
 */
export function ledgerDescriptorFromRecord(
    signer: Readonly<Record<string, unknown>> | undefined,
    address: string,
    cryptoType?: unknown
): LedgerAccountDescriptor | null {
    if (signer?.kind !== 'ledger') return null;
    if (cryptoType !== undefined && cryptoType !== 'ed25519') return null;
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
    const key = text(signer.publicKeyHex).replace(/^0x/i, '');
    const deviceName = text(signer.ledgerDeviceName);
    const keyHint = text(signer.ledgerKeyHint);
    const model = ledgerModelFromName(deviceName || undefined);
    const descriptor = {
        version: 1,
        protocol: 'generic',
        app: LEDGER_APP_NAME,
        cryptoType: 'ed25519',
        ss58Prefix: 42,
        publicKey: `0x${key}`.toLowerCase(),
        derivationPath: signer.derivationPath,
        accountIndex: signer.ledgerAccountIndex,
        addressOffset: signer.ledgerAddressOffset,
        ...(deviceName ? { deviceName } : {}),
        ...(model ? { deviceModel: model.model, deviceModelName: model.modelName } : {}),
        ...(keyHint ? { keyHint } : {}),
    };
    return isValidLedgerAccountDescriptor(descriptor, address) ? descriptor : null;
}
