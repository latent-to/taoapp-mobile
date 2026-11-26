import type { PendingTransaction, TransactionSettlement } from '@/src/lib/pending-transactions';
import type { NetworkCacheScope } from '@/src/lib/network-cache-scope';
import type { SubtensorWSClient } from '@/src/lib/subtensor-ws-client';
import type { LedgerAccountDescriptor, TransactionPayload } from './wallet';
import { LEDGER_APP_NAME } from './wallet';

export interface LedgerDevice {
    id: string;
    name: string;
    model: string;
    modelName?: string;
}

/** The longest model name a badge shows whole; a longer one is cut with an ellipsis. */
const MODEL_NAME_LIMIT = 12;

/**
 * A model's name without the maker's ("Ledger Nano X" → "Nano X"), short enough for a
 * badge. The kit spells some names with non-breaking spaces ("Ledger Nano Gen5"). Null
 * when there is no name to show.
 */
export function ledgerModelShortName(modelName: string | undefined): string | null {
    const name = modelName
        ?.replace(/\s+/g, ' ')
        .replace(/^Ledger /i, '')
        .trim();
    if (!name) return null;
    return name.length > MODEL_NAME_LIMIT ? `${name.slice(0, MODEL_NAME_LIMIT - 1)}…` : name;
}

/** The one name of adding accounts from a Ledger, wherever it is offered or titled. */
export const ADD_LEDGER_ACCOUNTS = 'Add Ledger accounts';

/** Human model name and advertised device code, never the private BLE identifier. */
export function ledgerDeviceLabel(device: LedgerDevice): string {
    const model = device.modelName?.trim() || 'Ledger';
    const code = device.name.trim();
    return code && code !== model ? `${model} (${code})` : model;
}

export type LedgerProgress =
    | 'scanning'
    | 'connecting'
    | 'disconnected'
    | 'checking-app'
    | 'ready'
    | 'unlock-device'
    | 'open-app'
    | 'verify-address'
    | 'approve-transaction'
    | 'validating-transaction';

/** Readiness from the connected device, never inferred from discovery or a saved account. */
export type LedgerDeviceStatus = Extract<
    LedgerProgress,
    'disconnected' | 'checking-app' | 'unlock-device' | 'open-app' | 'ready'
>;

/** Adapter-owned connection state; saved device metadata never implies readiness. */
export interface LedgerConnectionState {
    readonly status: LedgerProgress;
    readonly operationProgress?: Extract<LedgerProgress, 'verify-address' | 'approve-transaction'>;
    readonly accountId?: string;
    readonly errorCode?: LedgerErrorCode;
}

/** Checked after connection waits and immediately before bytes leave the client. */
export interface TransactionPublicationGuard {
    check(): Promise<void>;
    assertCurrent(): void;
    onHandedOff?(): void;
}

/** Durable recovery provenance; generations/client instances are intentionally not persisted. */
export interface LedgerTransactionOrigin {
    readonly version: 1;
    readonly genesisHash: string;
    readonly backendIdentity: string;
    readonly customSessionId: string | null;
    readonly walletId: string;
}

/** Captured before signing; a handed-off transaction never follows a replacement client. */
export interface LedgerTransactionTracking {
    readonly origin: LedgerTransactionOrigin;
    readonly scope: NetworkCacheScope;
    readonly client: SubtensorWSClient;
    readonly address: string;
    readonly walletId: string;
    readonly fromBlockNumber: number | undefined;
    /** UI ownership only; loss of visibility never discards a pending transaction. */
    isVisible(): boolean;
}

/** Consumer-owned business context; recovery identity is supplied by the coordinator. */
export type LedgerTransactionJournal = Pick<PendingTransaction, 'kind' | 'summary' | 'snapshot'> &
    Partial<Pick<PendingTransaction, 'accountChange' | 'verdictLayers'>>;
export type LedgerPublicationRecord = Pick<
    PendingTransaction,
    'extrinsicHash' | 'wrapperHash' | 'shielded' | 'bookedNonce' | 'blockNumberAtSubmit'
>;

/** One consumer request delegates ownership, review and all publication policy. */
export interface LedgerTransactionRequest {
    readonly tracking: LedgerTransactionTracking;
    /** Reuse the consumer activity; the consumer retains its lifetime and display fields. */
    attachActivity(token: symbol): void;
    prepare<T>(payload: TransactionPayload | undefined, action: () => Promise<T>): Promise<T>;
    sign(
        payload: TransactionPayload,
        signer: (payload: TransactionPayload, options?: LedgerOperationOptions) => Promise<string>
    ): Promise<string>;
    submit(
        payload: TransactionPayload,
        signedExtrinsic: string,
        submit: (signed: string, guard?: TransactionPublicationGuard) => Promise<string>,
        options?: {
            onHandedOff?: () => void;
            checkConditions?: () => Promise<void>;
            record?: LedgerPublicationRecord;
        }
    ): Promise<{
        extrinsicHash: string;
        status: 'accepted' | 'uncertain';
        blockNumberAtSubmit: number;
    }>;
    publish<T>(
        payload: TransactionPayload,
        dispatch: () => Promise<T>,
        onHandedOff: (() => void) | undefined,
        record: LedgerPublicationRecord
    ): Promise<T>;
    /**
     * A chain verdict or explicit relay refusal, never an unknown transport result.
     * `settlement` is the verdict as Activity records it; a relay refusal passes its own.
     */
    settle(settlement?: TransactionSettlement): Promise<void>;
    cancel(): void;
    finish(): void;
}

/**
 * What was reviewed moved on chain before the device signed — the fee, the account's nonce, the
 * relay's window: nothing was signed, and the page reads it again (no error of its own to say).
 * Its message stays the one the page would say if the move came back at once.
 */
export class ReviewMovedError extends Error {
    readonly moved: 'fee' | 'nonce' | 'relay-window' | 'state';
    constructor(moved: 'fee' | 'nonce' | 'relay-window' | 'state', message: string) {
        super(message);
        this.name = 'ReviewMovedError';
        this.moved = moved;
    }
}

/** The exact signed bytes left the app, but the node's answer is not a verdict. */
export class ExtrinsicSubmissionUncertainError extends Error {
    constructor(readonly extrinsicHash: string) {
        super('Could not confirm submission yet. Checking the same transaction on chain.');
        this.name = 'ExtrinsicSubmissionUncertainError';
    }
}

export interface LedgerOperationOptions {
    signal?: AbortSignal;
    /** Ownership guard, evaluated before and after every asynchronous device action. */
    isCurrent?: () => boolean;
    onProgress?: (progress: LedgerProgress) => void;
    timeoutMs?: number;
}

/** Created by WalletProvider before discovery; cancel on blur/unmount. */
export interface LedgerWalletOperation {
    readonly signal: AbortSignal;
    isCurrent(): boolean;
    cancel(): void;
}

/** Only a receipt issued by the active adapter can be registered. Plain data is insufficient. */
export interface VerifiedLedgerAccount {
    readonly address: string;
    readonly descriptor: LedgerAccountDescriptor;
}

export type LedgerErrorCode =
    | 'unavailable'
    | 'permission-denied'
    | 'bluetooth-off'
    | 'rejected'
    | 'cancelled'
    | 'timeout'
    | 'disconnected'
    | 'wrong-account'
    | 'invalid-account'
    | 'busy'
    | 'cleanup-pending'
    | 'cleanup-failed'
    | 'unsupported'
    | 'device-error';

const messages: Record<LedgerErrorCode, string> = {
    unavailable: 'Ledger Bluetooth requires a native TAOApp build.',
    'permission-denied': 'Allow Bluetooth access in Settings, then retry.',
    'bluetooth-off': 'Turn on Bluetooth, then retry.',
    rejected: 'The request was declined on Ledger.',
    cancelled: 'Ledger request cancelled.',
    timeout: 'Ledger did not respond in time. Retry when the device is ready.',
    disconnected: 'Ledger disconnected. Connect the device and retry.',
    'wrong-account': 'This Ledger does not match the saved account.',
    'invalid-account': 'Ledger returned an invalid account.',
    busy: 'A Ledger request is already in progress.',
    'cleanup-pending':
        'Ledger is still closing the previous connection. Wait a moment, then retry.',
    'cleanup-failed':
        'Ledger connection cleanup failed. Close and reopen TAOApp before reconnecting.',
    unsupported: 'This Ledger operation is not supported yet.',
    'device-error': `Ledger request failed. Unlock the device, open ${LEDGER_APP_NAME} and retry.`,
};

export class LedgerOperationError extends Error {
    constructor(readonly code: LedgerErrorCode) {
        super(messages[code]);
        this.name = 'LedgerOperationError';
    }
}

/** Do not surface native/RPC stacks or arbitrary SDK messages in the UI. */
export function normalizeLedgerError(error: unknown): LedgerOperationError {
    if (error instanceof LedgerOperationError) return error;
    const value = error as {
        name?: string;
        _tag?: string;
        code?: string | number;
        errorCode?: string | number;
        statusCode?: string | number;
        originalError?: { errorCode?: string | number };
    } | null;
    const tag = `${value?.name ?? ''} ${value?._tag ?? ''} ${value?.code ?? ''}`.toLowerCase();
    if (/permission|unauthoriz/.test(tag) || value?.errorCode === 101)
        return new LedgerOperationError('permission-denied');
    if (/poweredoff|powered.off|bluetooth.*off/.test(tag) || value?.errorCode === 102)
        return new LedgerOperationError('bluetooth-off');
    if (
        /reject|denied|refused/.test(tag) ||
        [0x6985, '6985', '0x6985', '5501'].includes(
            value?.statusCode ?? value?.errorCode ?? value?.originalError?.errorCode ?? ''
        )
    )
        return new LedgerOperationError('rejected');
    if (/disconnect|notconnected|connectionnotfound|devicenotfound/.test(tag))
        return new LedgerOperationError('disconnected');
    if (/cancel|abort|stopped/.test(tag)) return new LedgerOperationError('cancelled');
    if (/notsupported/.test(tag)) return new LedgerOperationError('unavailable');
    if (/busy/.test(tag)) return new LedgerOperationError('busy');
    return new LedgerOperationError('device-error');
}

export function ledgerProgressLabel(
    progress: LedgerProgress | 'preparing' | null,
    transactionPhase?: string
): string | undefined {
    // A completed device signature must not cover encryption, wrapper approval,
    // submission or confirmation while the request still owns publication checks.
    if (
        transactionPhase !== undefined &&
        !['preparing', 'validating', 'signing'].includes(transactionPhase)
    )
        return undefined;
    if (!progress) return undefined;
    return {
        preparing: 'Preparing Ledger transaction…',
        scanning: 'Looking for Ledger…',
        connecting: 'Connecting…',
        disconnected: 'Ledger not connected',
        'checking-app': 'Checking Ledger app…',
        ready: 'Ledger ready',
        'unlock-device': 'Unlock your Ledger',
        'open-app': `Open ${LEDGER_APP_NAME} on Ledger`,
        'verify-address': 'Verify address on Ledger',
        'approve-transaction': 'Approve on Ledger',
        'validating-transaction': 'Validating signed transaction…',
    }[progress];
}

/** Compact active-account status; all account surfaces use the same wording. */
export function ledgerConnectionLabel(connection?: LedgerConnectionState): string | undefined {
    switch (connection?.status) {
        case 'ready':
            return undefined;
        case 'scanning':
        case 'connecting':
            return 'Connecting…';
        case 'checking-app':
            return 'Checking Ledger…';
        case 'unlock-device':
            return 'Unlock Ledger';
        case 'open-app':
            return 'Open Polkadot';
        default:
            return 'Reconnect';
    }
}
