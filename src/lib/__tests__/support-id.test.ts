const mockGet = jest.fn();
const mockStore = jest.fn();
const mockUuid = jest.fn();
jest.mock('../storage', () => ({
    getData: (...args: unknown[]) => mockGet(...args),
    storeData: (...args: unknown[]) => mockStore(...args),
}));
jest.mock('uuid', () => ({ v4: () => mockUuid() }));
const ID = 'a04e92c6-0aba-4bf1-b816-fd46d3deaa17';
let getSupportId: typeof import('../support-id').getSupportId;
beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset().mockResolvedValue(null);
    mockStore.mockReset().mockResolvedValue(undefined);
    mockUuid.mockReset().mockReturnValue(ID);
    getSupportId = require('../support-id').getSupportId;
});
it('creates once across concurrent readers, survives restart and changes after storage reset', async () => {
    expect(await Promise.all(Array.from({ length: 20 }, () => getSupportId()))).toEqual(
        Array(20).fill(ID)
    );
    expect(mockUuid).toHaveBeenCalledTimes(1);
    expect(mockStore).toHaveBeenCalledTimes(1);
    expect(mockStore).toHaveBeenCalledWith('support_id_v1', ID);

    mockGet.mockResolvedValue(ID);
    jest.resetModules();
    await expect(require('../support-id').getSupportId()).resolves.toBe(ID);
    expect(mockUuid).toHaveBeenCalledTimes(1);

    const next = 'b04e92c6-0aba-4bf1-b816-fd46d3deaa17';
    mockGet.mockResolvedValue(null);
    mockUuid.mockReturnValue(next);
    jest.resetModules();
    await expect(require('../support-id').getSupportId()).resolves.toBe(next);
});
it('fails closed on read failure and retries without overwriting a stored identity', async () => {
    mockGet.mockRejectedValueOnce(new Error('unreadable')).mockResolvedValue(ID);
    await expect(getSupportId()).rejects.toThrow('unreadable');
    expect(mockStore).not.toHaveBeenCalled();
    await expect(getSupportId()).resolves.toBe(ID);
    expect(mockUuid).not.toHaveBeenCalled();
});
it('never publishes an unpersisted identity and permits retry after write failure', async () => {
    mockStore.mockRejectedValueOnce(new Error('full'));
    await expect(getSupportId()).rejects.toThrow('full');
    await expect(getSupportId()).resolves.toBe(ID);
    expect(mockStore).toHaveBeenCalledTimes(2);
});
it.each(['old-invalid', 7, { id: ID }])(
    'replaces an invalid stored value %p with a random UUID',
    async value => {
        mockGet.mockResolvedValue(value);
        await expect(getSupportId()).resolves.toBe(ID);
        expect(mockStore).toHaveBeenCalledWith('support_id_v1', ID);
    }
);

it('About and startup publish the same persisted ID to Sentry, with no address fields', async () => {
    const sdk = require('@sentry/react-native');
    sdk.setUser.mockClear();
    const { initializeSupportIdentity } = require('../support-id');
    await expect(initializeSupportIdentity()).resolves.toBe(ID);
    expect(sdk.setUser).toHaveBeenCalledWith({ id: ID });
});
