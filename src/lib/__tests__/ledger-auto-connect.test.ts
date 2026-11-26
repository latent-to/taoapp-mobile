let mockStored: boolean | null;
const mockRead = jest.fn();
const mockWrite = jest.fn(async (..._args: unknown[]) => {});
jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: { getItem: () => mockRead(), setItem: (...args: unknown[]) => mockWrite(...args) },
}));
jest.mock('react', () => ({
    useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
    useEffect: (effect: () => void) => effect(),
}));
it.each([null, false, true])('waits for storage and honors saved auto-connect %s', async stored => {
    mockStored = stored;
    const held = Promise.withResolvers<string | null>();
    mockRead.mockReturnValue(held.promise);
    jest.resetModules();
    const {
        ledgerAutoConnectStore,
        useLedgerAutoConnectEnabled,
    } = require('../ledger-auto-connect');
    expect(useLedgerAutoConnectEnabled()).toBe(false);
    held.resolve(mockStored === null ? null : JSON.stringify(mockStored));
    await ledgerAutoConnectStore.load();
    expect(useLedgerAutoConnectEnabled()).toBe(stored === true);
    expect(ledgerAutoConnectStore.hasValue()).toBe(stored !== null);
    await ledgerAutoConnectStore.set(false);
    expect(useLedgerAutoConnectEnabled()).toBe(false);
    expect(ledgerAutoConnectStore.hasValue()).toBe(true);
});

it('distinguishes an unreadable stored preference from absence without writing', async () => {
    jest.resetModules();
    mockWrite.mockClear();
    mockRead.mockRejectedValueOnce(new Error('Storage unavailable'));
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        const {
            ledgerAutoConnectStore,
            useLedgerAutoConnectEnabled,
        } = require('../ledger-auto-connect');
        await ledgerAutoConnectStore.load();
        expect(ledgerAutoConnectStore.hasReadError()).toBe(true);
        expect(ledgerAutoConnectStore.hasValue()).toBe(false);
        expect(useLedgerAutoConnectEnabled()).toBe(false);
        expect(mockWrite).not.toHaveBeenCalled();
    } finally {
        log.mockRestore();
    }
});
