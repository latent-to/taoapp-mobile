import { createPendingWalletReset, WALLET_RESET_PENDING_KEY } from '../wallet-reset-pending';

let mockAsyncData: Record<string, string> = {};
let mockRemoveJournalFailure = false;

const mockWelcomeReset = jest.fn<Promise<{ ok: true } | { ok: false }>, []>();
const mockStageJournal = jest.fn(async () => {
    mockAsyncData[WALLET_RESET_PENDING_KEY] = '1';
});
const mockRemoveJournal = jest.fn(async () => {
    if (mockRemoveJournalFailure) throw new Error('journal delete failed');
    delete mockAsyncData[WALLET_RESET_PENDING_KEY];
});

const mockClear = jest.fn(async () => {
    const journal = mockAsyncData[WALLET_RESET_PENDING_KEY];
    mockAsyncData = journal ? { [WALLET_RESET_PENDING_KEY]: journal } : {};
});

let pendingReset: ReturnType<typeof createPendingWalletReset>;

beforeEach(() => {
    mockAsyncData = {};
    mockRemoveJournalFailure = false;
    jest.clearAllMocks();
    mockWelcomeReset.mockImplementation(async () => {
        mockAsyncData.welcome_v1 = 'unseen';
        return { ok: true };
    });
    pendingReset = createPendingWalletReset({
        hasJournal: async () => mockAsyncData[WALLET_RESET_PENDING_KEY] === '1',
        stageJournal: mockStageJournal,
        clearAppStorageExceptJournal: mockClear,
        resetWelcome: mockWelcomeReset,
        removeJournal: mockRemoveJournal,
    });
});

describe('pending wallet reset journal', () => {
    it('does nothing when no reset is pending', async () => {
        await expect(pendingReset.finalize()).resolves.toBe(false);

        expect(mockClear).not.toHaveBeenCalled();
        expect(mockWelcomeReset).not.toHaveBeenCalled();
    });

    it('stages an idempotent journal', async () => {
        await pendingReset.stage();
        await pendingReset.stage();

        expect(mockStageJournal).toHaveBeenCalledTimes(2);
        expect(mockAsyncData[WALLET_RESET_PENDING_KEY]).toBe('1');
    });

    it('clears app storage, restores onboarding, then removes the journal', async () => {
        mockAsyncData[WALLET_RESET_PENDING_KEY] = '1';
        mockAsyncData.cachedWallet = 'private';

        await expect(pendingReset.finalize()).resolves.toBe(true);

        expect(mockClear).toHaveBeenCalledTimes(1);
        expect(mockWelcomeReset).toHaveBeenCalledTimes(1);
        expect(mockRemoveJournal).toHaveBeenCalledTimes(1);
        expect(mockWelcomeReset.mock.invocationCallOrder[0]).toBeGreaterThan(
            mockClear.mock.invocationCallOrder[0]
        );
        expect(mockRemoveJournal.mock.invocationCallOrder[0]).toBeGreaterThan(
            mockWelcomeReset.mock.invocationCallOrder[0]
        );
        expect(mockAsyncData).toEqual({ welcome_v1: 'unseen' });
    });

    it('preserves the journal while clearing every other value', async () => {
        mockAsyncData[WALLET_RESET_PENDING_KEY] = '1';
        mockAsyncData.cachedWallet = 'private';

        await expect(pendingReset.finalize()).resolves.toBe(true);

        expect(mockClear).toHaveBeenCalledTimes(1);
        expect(mockAsyncData).toEqual({ welcome_v1: 'unseen' });
    });

    it('keeps the journal when onboarding cannot be restored', async () => {
        mockAsyncData[WALLET_RESET_PENDING_KEY] = '1';
        mockWelcomeReset.mockResolvedValue({ ok: false });

        await expect(pendingReset.finalize()).rejects.toThrow('Could not restore onboarding state');

        expect(mockRemoveJournal).not.toHaveBeenCalled();
        expect(mockAsyncData[WALLET_RESET_PENDING_KEY]).toBe('1');
    });

    it('keeps the journal when app storage cannot be cleared', async () => {
        mockAsyncData[WALLET_RESET_PENDING_KEY] = '1';
        mockClear.mockRejectedValueOnce(new Error('storage clear failed'));

        await expect(pendingReset.finalize()).rejects.toThrow('storage clear failed');

        expect(mockWelcomeReset).not.toHaveBeenCalled();
        expect(mockAsyncData[WALLET_RESET_PENDING_KEY]).toBe('1');
    });

    it('keeps the journal retryable when journal removal fails', async () => {
        mockAsyncData[WALLET_RESET_PENDING_KEY] = '1';
        mockRemoveJournalFailure = true;

        await expect(pendingReset.finalize()).rejects.toThrow('journal delete failed');

        expect(mockAsyncData[WALLET_RESET_PENDING_KEY]).toBe('1');
    });
});
