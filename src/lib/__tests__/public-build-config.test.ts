/** A clone must never silently attach itself to the upstream deployment's services. */
const publicConfigEnvironment = [
    'APP_ENV',
    'TAO_NETWORK',
    'APP_ATTEST_ENVIRONMENT',
    'API_BASE_URL',
    'MCP_SERVER_URL',
    'TAO_API_KEY',
    'NOTIFICATIONS_API_URL',
    'WALLETCONNECT_PROJECT_ID',
    'SENTRY_DSN',
    'SENTRY_ORG',
    'SENTRY_PROJECT',
    'SENTRY_AUTH_TOKEN',
    'EXPO_OWNER',
    'EAS_PROJECT_ID',
    'EAS_UPDATE_ENABLED',
    'APPLE_TEAM_ID',
    'GOOGLE_SERVICES_JSON',
    'IOS_BUILD_NUMBER',
];
const savedEnvironment = { ...process.env };
const ownProjectId = '11111111-2222-4333-8444-555555555555';

function publicBuildConfig(environment: Record<string, string> = {}, baseConfig = {}) {
    jest.resetModules();
    for (const name of publicConfigEnvironment) delete process.env[name];
    Object.assign(process.env, environment);
    return require('../../../app.config')({ config: baseConfig });
}

afterEach(() => {
    process.env = { ...savedEnvironment };
});

it.each(['development', 'preview', 'production'])(
    'has no linked cloud account, telemetry, or OTA subscription in %s',
    appEnv => {
        const config = publicBuildConfig({ APP_ENV: appEnv });
        expect(config.owner).toBeUndefined();
        expect(config.extra.eas.projectId).toBeUndefined();
        expect(config.extra.sentryDsn).toBe('');
        expect(config.extra.taoApiKey).toBe('');
        expect(config.extra.walletConnectProjectId).toBe('');
        expect(config.extra.notificationsApiUrl).toBe('');
        expect(config.extra.apiBaseUrl).toBe('http://localhost:8000');
        expect(config.extra.mcpServerUrl).toBe('http://localhost:8080');
        expect(config.updates).toEqual({ enabled: false });
        expect(config.ios.appleTeamId).toBeUndefined();
        expect(config.android.googleServicesFile).toBeUndefined();
        expect(
            config.plugins.some(
                (plugin: unknown) => Array.isArray(plugin) && plugin[0] === '@sentry/react-native'
            )
        ).toBe(false);
        // The privacy plugin suppresses native SDK auto-init even without upload setup.
        expect(config.plugins).toContain('./plugins/withSentryPrivacy');
    }
);

it('accepts deployer service and native credentials without exposing build secrets', () => {
    const config = publicBuildConfig({
        API_BASE_URL: 'https://api.example.invalid',
        MCP_SERVER_URL: 'https://chat.example.invalid',
        TAO_API_KEY: 'restricted-client-key',
        NOTIFICATIONS_API_URL: 'https://push.example.invalid',
        WALLETCONNECT_PROJECT_ID: 'own-walletconnect-project',
        SENTRY_DSN: 'https://public@example.invalid/1',
        SENTRY_ORG: 'own-org',
        SENTRY_PROJECT: 'own-project',
        SENTRY_AUTH_TOKEN: 'build-only-secret',
        EXPO_OWNER: 'own-expo-account',
        EAS_PROJECT_ID: ownProjectId,
        APPLE_TEAM_ID: 'OWNTEAM123',
        GOOGLE_SERVICES_JSON: './own-firebase.json',
        IOS_BUILD_NUMBER: '42',
    });
    expect(config.extra).toMatchObject({
        apiBaseUrl: 'https://api.example.invalid',
        mcpServerUrl: 'https://chat.example.invalid',
        taoApiKey: 'restricted-client-key',
        notificationsApiUrl: 'https://push.example.invalid',
        walletConnectProjectId: 'own-walletconnect-project',
        sentryDsn: 'https://public@example.invalid/1',
        eas: { projectId: ownProjectId },
    });
    expect(config.owner).toBe('own-expo-account');
    expect(config.ios.appleTeamId).toBe('OWNTEAM123');
    expect(config.ios.buildNumber).toBe('42');
    expect(config.android.googleServicesFile).toBe('./own-firebase.json');
    expect(config.plugins).toContainEqual([
        '@sentry/react-native',
        { organization: 'own-org', project: 'own-project' },
    ]);
    expect(JSON.stringify(config)).not.toContain('build-only-secret');
    expect(config.updates).toEqual({ enabled: false });
});

it('enables updates only after explicit opt-in to the configured project', () => {
    const config = publicBuildConfig({
        EAS_PROJECT_ID: ownProjectId,
        EAS_UPDATE_ENABLED: 'true',
    });
    expect(config.updates).toEqual({
        enabled: true,
        url: `https://u.expo.dev/${ownProjectId}`,
    });
    expect(config.runtimeVersion).toEqual({ policy: 'fingerprint' });
});

it('does not retain a stale inherited OTA URL or account', () => {
    const config = publicBuildConfig(
        {},
        {
            owner: 'previous-account',
            updates: { enabled: true, url: 'https://updates.example.invalid' },
            extra: { eas: { projectId: ownProjectId } },
        }
    );
    expect(config.owner).toBeUndefined();
    expect(config.extra.eas.projectId).toBeUndefined();
    expect(config.updates).toEqual({ enabled: false });
});

it.each([
    [{ EAS_UPDATE_ENABLED: 'true' }, 'requires your own EAS_PROJECT_ID'],
    [{ EAS_UPDATE_ENABLED: 'yes' }, 'EAS_UPDATE_ENABLED must be true or false'],
    [{ EAS_PROJECT_ID: 'not-a-project-id' }, 'EAS_PROJECT_ID must be your Expo project UUID'],
    [{ SENTRY_ORG: 'own-org' }, 'Set both SENTRY_ORG and SENTRY_PROJECT'],
    [{ SENTRY_PROJECT: 'own-project' }, 'Set both SENTRY_ORG and SENTRY_PROJECT'],
    [{ APP_ENV: 'prodution' }, 'APP_ENV must be development, preview, or production'],
])('rejects incomplete or invalid deployment settings %p', (environment, message) => {
    expect(() => publicBuildConfig(environment as Record<string, string>)).toThrow(message);
});

it('treats blank optional integration values as unconfigured', () => {
    const config = publicBuildConfig({
        EAS_PROJECT_ID: '  ',
        EXPO_OWNER: ' ',
        GOOGLE_SERVICES_JSON: ' ',
        SENTRY_DSN: ' ',
        SENTRY_ORG: ' ',
        SENTRY_PROJECT: ' ',
        EAS_UPDATE_ENABLED: '  ',
    });
    expect(config.owner).toBeUndefined();
    expect(config.extra.eas.projectId).toBeUndefined();
    expect(config.extra.sentryDsn).toBe('');
    expect(config.android.googleServicesFile).toBeUndefined();
    expect(config.updates).toEqual({ enabled: false });
});

it('keeps EAS profiles free of deployment identities and private service endpoints', () => {
    const eas = require('../../../eas.json');
    expect(eas.submit).toEqual({ production: {} });
    const allowed = ['APP_ENV', 'TAO_NETWORK', 'APP_ATTEST_ENVIRONMENT'];
    for (const profile of Object.values(eas.build) as Array<any>) {
        for (const environment of [profile.env, profile.ios?.env, profile.android?.env]) {
            expect(Object.keys(environment || {}).filter(name => !allowed.includes(name))).toEqual(
                []
            );
        }
    }
});
