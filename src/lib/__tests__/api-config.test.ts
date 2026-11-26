const originalDev = (globalThis as any).__DEV__;

function loadApiConfig(extra: Record<string, unknown> | null) {
    jest.resetModules();
    (globalThis as any).__DEV__ = false;
    jest.doMock('expo-constants', () => ({
        __esModule: true,
        default: { expoConfig: extra ? { extra } : null },
    }));
    return require('@/src/config/api.config') as typeof import('@/src/config/api.config');
}

afterEach(() => {
    (globalThis as any).__DEV__ = originalDev;
    jest.resetModules();
    jest.dontMock('expo-constants');
});

it('uses local services without an Expo configuration', () => {
    const { API_CONFIG } = loadApiConfig(null);
    expect(API_CONFIG.BASE_URL).toBe('http://localhost:8000');
    expect(API_CONFIG.MCP_SERVER_URL).toBe('http://localhost:8080');
    expect(API_CONFIG.API_KEY).toBe('');
});

it('uses the configured deployer endpoints and client credential', () => {
    const { API_CONFIG, getEndpointUrl } = loadApiConfig({
        apiBaseUrl: 'https://api.example.org',
        mcpServerUrl: 'https://assistant.example.org',
        taoApiKey: 'client-test-key',
        appEnv: 'production',
    });
    expect(API_CONFIG.BASE_URL).toBe('https://api.example.org');
    expect(API_CONFIG.MCP_SERVER_URL).toBe('https://assistant.example.org');
    expect(API_CONFIG.API_KEY).toBe('client-test-key');
    expect(getEndpointUrl('/subnet/:netuid', { netuid: 1 })).toBe(
        'https://api.example.org/subnet/1'
    );
});
