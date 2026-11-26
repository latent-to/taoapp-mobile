/**
 * Expo build configuration. Expo CLI loads standard .env files; keep local values in
 * .env.local and configure your own EAS environment for cloud builds.
 * Values under `extra` are bundled into the client and are NOT secrets. Never put
 * signing credentials, SENTRY_AUTH_TOKEN, or privileged server keys there.
 */

const optionalEnv = name => process.env[name]?.trim() || undefined;

// Environment detection
const APP_ENV = optionalEnv('APP_ENV') || 'development';
const TAO_NETWORK = optionalEnv('TAO_NETWORK') || 'finney';
const APP_ATTEST_ENVIRONMENT =
    optionalEnv('APP_ATTEST_ENVIRONMENT') ||
    (APP_ENV === 'development' ? 'development' : 'production');

if (!['development', 'preview', 'production'].includes(APP_ENV)) {
    throw new Error('APP_ENV must be development, preview, or production.');
}

if (!['finney', 'testnet'].includes(TAO_NETWORK)) {
    throw new Error(`TAO_NETWORK must be one of: finney, testnet. Received: ${TAO_NETWORK}`);
}

if (!['development', 'production'].includes(APP_ATTEST_ENVIRONMENT)) {
    throw new Error('APP_ATTEST_ENVIRONMENT must be development or production.');
}

// Cloud services belong to the deployer. A clone neither reports to the upstream Sentry
// project nor downloads upstream over-the-air updates. Updates require both your own EAS
// project and an explicit opt-in; merely enabling push notifications must not enable OTA.
const EAS_PROJECT_ID = optionalEnv('EAS_PROJECT_ID');
const EAS_UPDATE_ENABLED = optionalEnv('EAS_UPDATE_ENABLED') || 'false';
if (EAS_PROJECT_ID && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(EAS_PROJECT_ID)) {
    throw new Error('EAS_PROJECT_ID must be your Expo project UUID.');
}
if (!['true', 'false'].includes(EAS_UPDATE_ENABLED)) {
    throw new Error('EAS_UPDATE_ENABLED must be true or false.');
}
if (EAS_UPDATE_ENABLED === 'true' && !EAS_PROJECT_ID) {
    throw new Error('EAS_UPDATE_ENABLED=true requires your own EAS_PROJECT_ID.');
}

const SENTRY_ORG = optionalEnv('SENTRY_ORG');
const SENTRY_PROJECT = optionalEnv('SENTRY_PROJECT');
if (Boolean(SENTRY_ORG) !== Boolean(SENTRY_PROJECT)) {
    throw new Error('Set both SENTRY_ORG and SENTRY_PROJECT to enable Sentry build uploads.');
}

// A custom Subtensor endpoint may be plain ws:// on a developer's machine or LAN, which
// needs cleartext transport. That opt-out stays out of production: there App Transport
// Security remains on, iOS still reaches a local-network RPC through the local networking
// exception, and production API traffic keeps its transport guarantees.
const allowsArbitraryCleartext = APP_ENV !== 'production';

// Sites open TAOApp with https links on this domain (Universal Links / App Links); the domain
// serves /.well-known/apple-app-site-association and assetlinks.json for this app.
const APP_LINK_DOMAIN = 'wallet.tao.app';
const APP_LINK_PATH = '/wc';
// Development-signed builds can read the domain's file directly instead of Apple's cache;
// every other build ignores the developer entry and uses the plain one.
const iosAppLinkDomains =
    APP_ENV === 'production'
        ? [`applinks:${APP_LINK_DOMAIN}`]
        : [`applinks:${APP_LINK_DOMAIN}`, `applinks:${APP_LINK_DOMAIN}?mode=developer`];

module.exports = ({ config }) => ({
    ...config,
    name: 'TAOApp',
    slug: 'taoapp',
    scheme: 'taoapp',
    owner: optionalEnv('EXPO_OWNER'),
    version: '1.0.0',
    orientation: 'default',
    icon: './assets/icon.png',
    userInterfaceStyle: 'automatic',
    splash: {
        // The dark theme's page ground (`background.primary`): the launch reveal and the
        // lock that follow stand on it, so the start never changes ground.
        backgroundColor: '#1c1c1c',
    },
    plugins: [
        'expo-font',
        'expo-sharing',
        [
            'expo-splash-screen',
            {
                image: './assets/icon.png',
                backgroundColor: '#1c1c1c',
                imageWidth: 1,
                resizeMode: 'contain',
            },
        ],
        // Native SDK autolinking and privacy filtering still work without upload credentials.
        ...(SENTRY_ORG && SENTRY_PROJECT
            ? [['@sentry/react-native', { organization: SENTRY_ORG, project: SENTRY_PROJECT }]]
            : []),
        [
            'expo-notifications',
            {
                icon: './assets/notification-icon.png',
                color: '#0c101c',
                defaultChannel: 'push',
            },
        ],
        [
            'expo-local-authentication',
            {
                faceIDPermission: 'Allow TAOApp to use Face ID to unlock the app.',
            },
        ],
        [
            // The biometric unlock token lives behind a Face ID-protected
            // Keychain item; reading it needs its own usage string.
            'expo-secure-store',
            {
                faceIDPermission: 'Allow TAOApp to use Face ID to unlock the app.',
            },
        ],
        // Before the icons below, so its manifest mod runs after theirs: moves Android's
        // launcher onto aliases and trims them (modules/android-shell).
        './plugins/withAndroidIconAliases',
        [
            'expo-alternate-app-icons',
            [
                {
                    // Shown while developer mode is on (src/hooks/useDeveloperMode.ts).
                    name: 'Dev',
                    ios: './assets/icon-dev.png',
                    android: {
                        foregroundImage: './assets/icon-dev-android-foreground.png',
                        backgroundColor: '#0c101c',
                    },
                },
            ],
        ],
        './plugins/withAppleWatch',
        './plugins/withMinSdk',
        './plugins/withSentryPrivacy',
        [
            'react-native-ble-plx',
            {
                neverForLocation: true,
                isBackgroundEnabled: false,
                bluetoothAlwaysPermission: 'Allow TAOApp to connect to your Ledger over Bluetooth.',
            },
        ],
        [
            'expo-camera',
            {
                cameraPermission:
                    'Allow TAOApp to use the camera to scan QR codes, such as addresses and backups from TAOApp extension.',
                // The camera only ever scans codes here; nothing records sound.
                microphonePermission: false,
                recordAudioAndroid: false,
            },
        ],
    ],
    ios: {
        supportsTablet: true,
        ...(optionalEnv('APPLE_TEAM_ID') ? { appleTeamId: optionalEnv('APPLE_TEAM_ID') } : {}),
        bundleIdentifier: 'app.tao.ios',
        entitlements: {
            'com.apple.developer.devicecheck.appattest-environment': APP_ATTEST_ENVIRONMENT,
        },
        associatedDomains: iosAppLinkDomains,
        buildNumber: optionalEnv('IOS_BUILD_NUMBER') || '1',
        infoPlist: {
            ITSAppUsesNonExemptEncryption: false,
            // The account list stays out of iCloud backups (AsyncStorage's own default,
            // pinned here so no library update flips it): seeds never leave this device,
            // so a restored list would name accounts whose keys are not there.
            RCTAsyncStorageExcludeFromBackup: true,
            UIBackgroundModes: ['remote-notification'],
            NSAppTransportSecurity: allowsArbitraryCleartext
                ? { NSAllowsArbitraryLoads: true }
                : { NSAllowsLocalNetworking: true },
            NSLocalNetworkUsageDescription:
                'Allow TAOApp to connect to a custom Subtensor RPC on your local network.',
        },
    },
    android: {
        adaptiveIcon: {
            foregroundImage: './assets/icon.png',
            backgroundColor: '#0c101c',
        },
        package: 'com.taoapp.mobile',
        // Firebase push is optional; a fresh clone does not contain this private file.
        ...(optionalEnv('GOOGLE_SERVICES_JSON')
            ? { googleServicesFile: optionalEnv('GOOGLE_SERVICES_JSON') }
            : {}),
        // No Auto Backup: it would restore the account list without the keys that decrypt
        // its seeds, which never leave the device — accounts that cannot sign.
        allowBackup: false,
        usesCleartextTraffic: allowsArbitraryCleartext,
        // expo-screen-capture's manifest requests these for its screenshot
        // LISTENER, which this app never calls — we only block capture, and
        // blocking needs no permission. Google Play flags READ_MEDIA_IMAGES on
        // apps that cannot justify it, so strip both at manifest merge.
        // DETECT_SCREEN_CAPTURE (API 34+) stays: an install-time "normal"
        // permission, invisible to users and unflagged by Play.
        blockedPermissions: [
            'android.permission.READ_MEDIA_IMAGES',
            'android.permission.READ_EXTERNAL_STORAGE',
        ],
        intentFilters: [
            {
                action: 'VIEW',
                data: [{ scheme: 'taoapp' }],
                category: ['BROWSABLE', 'DEFAULT'],
            },
            {
                action: 'VIEW',
                autoVerify: true,
                data: [{ scheme: 'https', host: APP_LINK_DOMAIN, pathPrefix: APP_LINK_PATH }],
                category: ['BROWSABLE', 'DEFAULT'],
            },
        ],
    },
    web: {
        favicon: './assets/favicon.png',
    },
    extra: {
        // Environment identifier
        appEnv: APP_ENV,
        // Validated build default. Runtime selection is hydrated from versioned local storage.
        taoNetwork: TAO_NETWORK,

        // API Configuration
        apiBaseUrl: optionalEnv('API_BASE_URL') || 'http://localhost:8000',
        notificationsApiUrl: optionalEnv('NOTIFICATIONS_API_URL') || '',
        taoApiKey: optionalEnv('TAO_API_KEY') || '',

        // MCP Server Configuration
        mcpServerUrl: optionalEnv('MCP_SERVER_URL') || 'http://localhost:8080',

        // WalletConnect Configuration
        walletConnectProjectId: optionalEnv('WALLETCONNECT_PROJECT_ID') || '',

        // Error reporting is disabled until a deployer supplies their own public DSN.
        sentryDsn: optionalEnv('SENTRY_DSN') || '',

        // EAS Configuration
        eas: {
            ...(EAS_PROJECT_ID ? { projectId: EAS_PROJECT_ID } : {}),
            build: {
                experimental: {
                    ios: {
                        appExtensions: [
                            {
                                targetName: 'TAOapp Watch App',
                                bundleIdentifier: 'app.tao.ios.watchkitapp',
                                parentBundleIdentifier: 'app.tao.ios',
                                entitlements: {
                                    'com.apple.security.application-groups': [
                                        'group.app.tao.ios.watchkitapp',
                                    ],
                                },
                            },
                            {
                                targetName: 'TAOapp Watch Widgets',
                                bundleIdentifier: 'app.tao.ios.watchkitapp.widgets',
                                parentBundleIdentifier: 'app.tao.ios.watchkitapp',
                                entitlements: {
                                    'com.apple.security.application-groups': [
                                        'group.app.tao.ios.watchkitapp',
                                    ],
                                },
                            },
                        ],
                    },
                },
            },
        },
    },
    // Native dependencies such as expo-local-authentication must never be delivered to an
    // older binary through EAS Update. Fingerprinting changes the runtime with native inputs.
    runtimeVersion: {
        policy: 'fingerprint',
    },
    updates:
        EAS_UPDATE_ENABLED === 'true'
            ? { enabled: true, url: `https://u.expo.dev/${EAS_PROJECT_ID}` }
            : { enabled: false },
});
