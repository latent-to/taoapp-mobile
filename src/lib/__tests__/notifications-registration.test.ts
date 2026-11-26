const mockStored = new Map<string, string>();
const mockGenerateKey = jest.fn();
const mockAttest = jest.fn();
const mockFetch = jest.fn();
let mockBaseUrl = 'http://10.0.0.42:18090';

jest.mock('expo-constants', () => ({
    __esModule: true,
    default: { expoConfig: { extra: { notificationsApiUrl: mockBaseUrl } } },
}));
jest.mock('../environment', () => ({ isPhysicalDevice: true }));
jest.mock('../secure-storage', () => ({
    secureGetItem: jest.fn(async (key: string) => mockStored.get(key) ?? null),
    secureSetItem: jest.fn(async (key: string, _fallback: string, value: string) => {
        mockStored.set(key, value);
    }),
    secureRemoveItem: jest.fn(async (key: string) => mockStored.delete(key)),
}));
jest.mock('@expo/app-integrity', () => ({
    isSupported: true,
    generateKeyAsync: mockGenerateKey,
    attestKeyAsync: mockAttest,
}));

const installation = {
    installation_id: '00000000-0000-4000-8000-000000000001',
    secret: 'installation-secret',
    network_id: `0x${'ab'.repeat(32)}`,
};
function response(body: unknown, status = 200) {
    return { ok: status >= 200 && status < 300, status, json: async () => body };
}
function load() {
    return require('../notifications-registration') as typeof import('../notifications-registration');
}
function newRegistration() {
    mockFetch
        .mockResolvedValueOnce(response({ challenge: 'server-challenge' }))
        .mockResolvedValueOnce(response(installation, 201));
}

const originalFetch = global.fetch;
beforeEach(() => {
    Object.assign(global, { __DEV__: false });
    jest.resetModules();
    jest.clearAllMocks();
    mockStored.clear();
    mockFetch.mockReset();
    mockGenerateKey.mockReset().mockResolvedValue('key-id');
    mockAttest.mockReset().mockResolvedValue('apple-attestation');
    mockBaseUrl = 'http://10.0.0.42:18090';
    global.fetch = mockFetch;
});
afterAll(() => {
    global.fetch = originalFetch;
});

test('registers the Apple attestation against the server challenge and stores credentials', async () => {
    newRegistration();
    await load().registerNotificationsInstallation('push-token', '1.0.0');
    expect(mockAttest).toHaveBeenCalledWith('key-id', 'server-challenge');
    expect(mockFetch.mock.calls[1][0]).toBe(`${mockBaseUrl}/api/mobile/devices`);
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({
        platform: 'ios',
        app_version: '1.0.0',
        push_token: 'push-token',
        attestation: {
            challenge: 'server-challenge',
            key_id: 'key-id',
            attestation: 'apple-attestation',
        },
    });
    expect(JSON.parse([...mockStored.values()][0])).toEqual({ ...installation, key_id: 'key-id' });
});

test('reuses persisted credentials after an app restart and updates the push token', async () => {
    newRegistration();
    await load().registerNotificationsInstallation('push-token', '1.0.0');
    jest.resetModules();
    mockFetch.mockResolvedValueOnce(response({}));
    await load().registerNotificationsInstallation('replacement-token', '1.0.1');
    expect(mockGenerateKey).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls.at(-1)[1]).toMatchObject({
        method: 'PATCH',
        headers: {
            'X-Installation-Id': installation.installation_id,
            'X-Installation-Secret': installation.secret,
        },
        body: JSON.stringify({ push_token: 'replacement-token', app_version: '1.0.1' }),
    });
});

test('does not send an unattested registration when Apple fails', async () => {
    mockFetch.mockResolvedValueOnce(response({ challenge: 'server-challenge' }));
    mockAttest.mockRejectedValueOnce(new Error('Apple unavailable'));
    await expect(load().registerNotificationsInstallation('push-token', '1.0.0')).rejects.toThrow(
        'Apple unavailable'
    );
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockStored.size).toBe(0);
});

test('does not create duplicate installations for overlapping registration calls', async () => {
    newRegistration();
    mockFetch.mockResolvedValueOnce(response({}));
    const { registerNotificationsInstallation } = load();
    await Promise.all([
        registerNotificationsInstallation('push-token', '1.0.0'),
        registerNotificationsInstallation('push-token', '1.0.0'),
    ]);
    expect(mockGenerateKey).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1);
});

test('runs a queued registration after the previous request fails', async () => {
    const error = new Error('Network unavailable');
    mockFetch.mockRejectedValueOnce(error);
    newRegistration();
    const { registerNotificationsInstallation } = load();

    const results = await Promise.allSettled([
        registerNotificationsInstallation('first-token', '1.0.0'),
        registerNotificationsInstallation('replacement-token', '1.0.1'),
    ]);

    expect(results).toEqual([
        { status: 'rejected', reason: error },
        { status: 'fulfilled', value: undefined },
    ]);
    expect(mockFetch.mock.calls.at(-1)[1]).toMatchObject({ method: 'POST' });
    expect(JSON.parse(mockFetch.mock.calls.at(-1)[1].body).push_token).toBe('replacement-token');
});

test('never sends installation credentials to a different notifications service', async () => {
    newRegistration();
    await load().registerNotificationsInstallation('push-token', '1.0.0');
    jest.resetModules();
    mockBaseUrl = 'http://10.0.0.42:18091';
    newRegistration();
    await load().registerNotificationsInstallation('push-token', '1.0.0');
    expect(mockGenerateKey).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls.at(-2)[1].headers).not.toHaveProperty('X-Installation-Secret');
    expect(mockStored.size).toBe(2);
});

test('registers again if the local server no longer knows the saved installation', async () => {
    newRegistration();
    const client = load();
    await client.registerNotificationsInstallation('push-token', '1.0.0');
    mockFetch.mockResolvedValueOnce(response({}, 401));
    newRegistration();
    await client.registerNotificationsInstallation('push-token', '1.0.0');
    expect(mockGenerateKey).toHaveBeenCalledTimes(2);
});
