import { ledgerAccountLabel } from './account-name';
import {
    buildLedgerDerivationPath,
    LEDGER_DEVICE_FIELDS,
    type LedgerDeviceFields,
} from './ledger-account';
import type { StoredWallet, WalletContextValue } from '@/src/types/wallet';
import type { LedgerWalletAdapter } from '@/src/wallets/LedgerWalletAdapter';
import {
    LedgerOperationError,
    normalizeLedgerError,
    type LedgerDevice,
    type LedgerDeviceStatus,
    type LedgerProgress,
    type LedgerWalletOperation,
    type VerifiedLedgerAccount,
} from '@/src/types/ledger';

type Stage =
    'prepare' | 'scanning' | 'connecting' | 'account' | 'verifying' | 'review' | 'saving' | 'error';
type Editing = { address: string; value: string } | null;
export interface LedgerImportState {
    stage: Stage;
    devices: LedgerDevice[];
    selectedDevice: LedgerDevice | null;
    accounts: VerifiedLedgerAccount[];
    selected: Set<string>;
    labels: Record<string, string>;
    editing: Editing;
    deviceStatus: LedgerDeviceStatus;
    progress: LedgerProgress;
    error: string | null;
    errorCode: string | null;
    cleanupPending: boolean;
}
const emptyState = (): LedgerImportState => ({
    stage: 'prepare',
    devices: [],
    selectedDevice: null,
    accounts: [],
    selected: new Set(),
    labels: {},
    editing: null,
    deviceStatus: 'disconnected',
    progress: 'connecting',
    error: null,
    errorCode: null,
    cleanupPending: false,
});
type ImportWallet = Pick<
    WalletContextValue,
    | 'beginLedgerOperation'
    | 'reconnect'
    | 'registerLedgerWallets'
    | 'activeWallet'
    | 'wallets'
    | 'linkLedgerDevice'
>;

/** What linking found: how many of the accounts the chosen Ledger holds. */
export interface LedgerLinkResult {
    linked: number;
    of: number;
}

/** Owns the import workflow. React only renders its snapshot and supplies route lifetime. */
export class LedgerImport {
    private snapshot = emptyState();
    get state(): LedgerImportState {
        return this.snapshot;
    }
    private operation: LedgerWalletOperation | null = null;
    private cleanups: (() => void)[] = [];
    private nextIndex = 0;
    private completed = false;
    private readonly listeners = new Set<(state: LedgerImportState) => void>();

    constructor(
        private readonly context: {
            adapter: LedgerWalletAdapter;
            wallet(): ImportWallet;
            ownsRoute(): boolean;
            complete(accountsSaved: boolean): void;
            existingWalletId?: string;
            /**
             * Link mode: accounts that name no device yet. Once a device is ready, each
             * one's address is read from it at the account's own path; the accounts whose
             * stored key it holds are recorded as on that device. Nothing is added.
             */
            linkWalletIds?: readonly string[];
        }
    ) {}

    /** Set when a link run has finished, for the words the screen says on its way out. */
    linkResult: LedgerLinkResult | null = null;
    /** The accounts the last registration kept, as the store returned them. */
    registered: readonly StoredWallet[] = [];

    subscribe = (listener: (state: LedgerImportState) => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };
    private update(patch: Partial<LedgerImportState>) {
        this.snapshot = { ...this.state, ...patch };
        this.listeners.forEach(listener => listener(this.state));
    }
    private alive(op: LedgerWalletOperation): boolean {
        return !this.completed && this.operation === op && this.context.ownsRoute();
    }
    private release() {
        this.cleanups.splice(0).forEach(cleanup => cleanup());
    }
    cancel = () => {
        if (this.completed) return;
        const op = this.operation;
        this.operation = null;
        this.release();
        op?.cancel();
        this.nextIndex = 0;
        this.update({ ...emptyState(), cleanupPending: this.context.adapter.isCleanupPending() });
    };
    refreshCleanup = () => this.update({ cleanupPending: this.context.adapter.isCleanupPending() });
    setError = (error: string) => this.update({ error });
    setEditing = (editing: Editing) => this.update({ editing });
    saveName = () => {
        const { editing, accounts, labels } = this.state;
        const account = accounts.find(item => item.address === editing?.address);
        if (!editing || !account || this.state.stage !== 'review') return;
        this.update({
            labels: {
                ...labels,
                [account.address]:
                    editing.value.trim() || ledgerAccountLabel(account.descriptor.accountIndex),
            },
            editing: null,
        });
    };
    toggleAccount = (address: string) => {
        if (this.state.stage !== 'review' || this.state.editing?.address === address) return;
        const selected = new Set(this.state.selected);
        if (selected.has(address)) selected.delete(address);
        else selected.add(address);
        this.update({ selected });
    };
    private fail(cause: unknown, message?: string) {
        const error = normalizeLedgerError(cause);
        const devices = this.state.devices;
        this.cancel();
        this.update({
            stage: 'error',
            errorCode: error.code,
            devices,
            error:
                message ??
                (error.code === 'timeout' && !devices.length
                    ? 'No Ledger devices found. Turn on Bluetooth and search again.'
                    : error.message),
        });
    }
    private complete(accountsSaved = false) {
        this.completed = true;
        this.operation = null;
        this.release();
        this.context.complete(accountsSaved);
    }
    search = () => {
        if (!this.context.ownsRoute() || !['prepare', 'error'].includes(this.state.stage)) return;
        if (this.context.adapter.isCleanupPending()) {
            this.fail(new LedgerOperationError('cleanup-pending'));
            return;
        }
        this.cancel();
        this.update({ stage: 'scanning' });
        try {
            const op = this.context.wallet().beginLedgerOperation();
            this.operation = op;
            const abort = () => {
                // The persistence promise owns completion and rollback during registration.
                if (this.alive(op) && this.state.stage !== 'saving')
                    this.fail(new LedgerOperationError('cancelled'));
            };
            op.signal.addEventListener('abort', abort, { once: true });
            this.cleanups.push(() => op.signal.removeEventListener('abort', abort));
            this.cleanups.push(
                this.context.adapter.discoverDevices(
                    devices => {
                        if (this.alive(op) && op.isCurrent() && this.state.stage === 'scanning')
                            this.update({ devices });
                    },
                    error => {
                        if (this.alive(op) && this.state.stage === 'scanning') this.fail(error);
                    },
                    { signal: op.signal, isCurrent: () => this.alive(op) && op.isCurrent() }
                )
            );
        } catch (error) {
            this.fail(error);
        }
    };
    select = async (deviceId: string) => {
        const op = this.operation;
        if (!op || !this.alive(op) || !op.isCurrent() || this.state.stage !== 'scanning') return;
        this.update({
            stage: 'connecting',
            progress: 'connecting',
            selectedDevice: this.state.devices.find(device => device.id === deviceId) ?? null,
        });
        const options = {
            signal: op.signal,
            isCurrent: () => this.alive(op) && op.isCurrent(),
            onProgress: (progress: LedgerProgress) => {
                if (this.alive(op)) this.update({ progress });
            },
        };
        try {
            if (this.context.existingWalletId !== undefined) {
                if (this.context.wallet().activeWallet?.id !== this.context.existingWalletId)
                    throw new LedgerOperationError('cancelled');
                const linking = !this.context.wallet().activeWallet?.ledger?.deviceId;
                await this.context.wallet().reconnect({ ...options, deviceId, operation: op });
                if (this.alive(op) && op.isCurrent()) this.complete(linking);
                else op.cancel();
                return;
            }
            await this.context.adapter.selectDevice(deviceId, options);
            if (!this.alive(op) || !op.isCurrent()) {
                op.cancel();
                return;
            }
            this.update({ stage: 'account', deviceStatus: 'checking-app' });
            const unsubscribe = this.context.adapter.observeDeviceStatus(
                status => {
                    if (!this.alive(op) || !op.isCurrent()) return;
                    this.update({ deviceStatus: status });
                    if (status === 'ready' && this.state.stage === 'account')
                        queueMicrotask(() => {
                            if (this.alive(op) && this.state.stage === 'account')
                                void (this.context.linkWalletIds ? this.link() : this.loadMore());
                        });
                },
                error => {
                    if (!this.alive(op)) return;
                    if (error.code === 'cancelled' || error.code === 'disconnected') this.cancel();
                    else this.fail(error);
                }
            );
            // Observables may emit synchronously and cancel this import during subscribe.
            if (this.alive(op)) this.cleanups.push(unsubscribe);
            else unsubscribe();
        } catch (error) {
            if (this.alive(op)) this.fail(error);
        }
    };
    loadAccounts = async (indices: number[], sequential = false) => {
        const op = this.operation;
        if (
            !op ||
            !this.alive(op) ||
            !op.isCurrent() ||
            this.state.deviceStatus !== 'ready' ||
            !['account', 'review'].includes(this.state.stage)
        )
            return;
        this.update({ stage: 'verifying' });
        try {
            const loaded = new Map(
                this.state.accounts.map(account => [account.descriptor.accountIndex, account])
            );
            for (const index of indices) {
                buildLedgerDerivationPath(index, 0);
                if (loaded.has(index)) continue;
                const account = await this.context.adapter.getAccount(index, 0, {
                    signal: op.signal,
                    isCurrent: () => this.alive(op) && op.isCurrent(),
                });
                if (!this.alive(op) || !op.isCurrent()) return;
                loaded.set(index, account);
            }
            if (!this.alive(op) || !op.isCurrent()) return;
            if (sequential) this.nextIndex = indices[indices.length - 1] + 1;
            this.update({
                stage: 'review',
                accounts: [...loaded.values()].sort(
                    (a, b) => a.descriptor.accountIndex - b.descriptor.accountIndex
                ),
            });
        } catch (error) {
            if (this.alive(op)) this.fail(error);
        }
    };
    private link = async () => {
        const op = this.operation;
        const ids = this.context.linkWalletIds;
        if (
            !ids ||
            !op ||
            !this.alive(op) ||
            !op.isCurrent() ||
            this.state.deviceStatus !== 'ready' ||
            this.state.stage !== 'account'
        )
            return;
        this.update({ stage: 'verifying' });
        const options = { signal: op.signal, isCurrent: () => this.alive(op) && op.isCurrent() };
        try {
            const targets = this.context
                .wallet()
                .wallets.filter(
                    wallet =>
                        ids.includes(wallet.id) &&
                        wallet.source === 'ledger' &&
                        wallet.ledger !== undefined
                );
            if (targets.length === 0) {
                // Removed or linked elsewhere meanwhile: nothing is left to look for.
                this.complete();
                op.cancel();
                return;
            }
            const matched: string[] = [];
            let device: LedgerDeviceFields | null = null;
            for (const wallet of targets) {
                const stored = wallet.ledger!;
                // Read only, nothing shown on the Ledger: the address it derives at this
                // account's own path, compared with the key the account was stored with.
                const read = await this.context.adapter.getAccount(
                    stored.accountIndex,
                    stored.addressOffset,
                    options
                );
                if (!this.alive(op) || !op.isCurrent()) return;
                if (
                    read.address !== wallet.address ||
                    read.descriptor.publicKey.toLowerCase() !== stored.publicKey.toLowerCase()
                )
                    continue;
                matched.push(wallet.id);
                device ??= Object.fromEntries(
                    LEDGER_DEVICE_FIELDS.filter(field => read.descriptor[field] !== undefined).map(
                        field => [field, read.descriptor[field]]
                    )
                ) as LedgerDeviceFields;
            }
            if (matched.length === 0) {
                this.fail(
                    new LedgerOperationError('wrong-account'),
                    'None of these accounts are on this Ledger.'
                );
                return;
            }
            // The device the keys were just read from, as an import records it. Without its
            // id there is nothing to link them to.
            if (!device?.deviceId) {
                this.fail(new LedgerOperationError('device-error'));
                return;
            }
            this.update({ stage: 'saving' });
            const linked = await this.context.wallet().linkLedgerDevice(matched, device);
            if (!this.alive(op)) return;
            if (linked === 0) {
                this.fail(
                    new LedgerOperationError('device-error'),
                    'These accounts could not be linked to this Ledger.'
                );
                return;
            }
            this.linkResult = { linked, of: targets.length };
            this.complete(true);
            // Nothing was added: the session served only this check, so it closes here
            // rather than lingering as nobody's connection.
            op.cancel();
        } catch (error) {
            if (this.alive(op)) this.fail(error);
        }
    };
    loadMore = () =>
        this.loadAccounts(
            Array.from({ length: 5 }, (_, index) => this.nextIndex + index),
            true
        );
    register = async () => {
        const op = this.operation;
        const { selected, editing, stage, deviceStatus, accounts, labels } = this.state;
        if (
            !op ||
            !this.alive(op) ||
            !op.isCurrent() ||
            !selected.size ||
            editing ||
            stage !== 'review' ||
            deviceStatus !== 'ready' ||
            this.context.existingWalletId !== undefined
        )
            return;
        this.update({ stage: 'saving' });
        try {
            this.registered = await this.context.wallet().registerLedgerWallets(
                accounts
                    .filter(account => selected.has(account.address))
                    .map(account => ({
                        account,
                        label:
                            labels[account.address]?.trim() ||
                            ledgerAccountLabel(account.descriptor.accountIndex),
                    })),
                op
            );
            if (this.alive(op)) this.complete(true);
        } catch (error) {
            if (this.alive(op))
                this.fail(
                    error,
                    error instanceof Error &&
                        error.message === 'This wallet is already in your wallet list.'
                        ? error.message
                        : undefined
                );
        }
    };
}
