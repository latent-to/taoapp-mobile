import path from 'path';

const mockMods: Record<string, (mod: any) => any> = {};
jest.mock('@expo/config-plugins', () => ({
    withAppDelegate: (config: any, callback: any) => {
        mockMods.ios = callback;
        return config;
    },
    withMainApplication: (config: any, callback: any) => {
        mockMods.android = callback;
        return config;
    },
    withAndroidManifest: (config: any, callback: any) => {
        mockMods.manifest = callback;
        return config;
    },
}));
const plugin = require('../../../plugins/withSentryPrivacy');
const root = path.resolve(__dirname, '../../..');

beforeEach(() =>
    plugin({ extra: { sentryDsn: 'https://public@example.invalid/1', appEnv: 'preview' } })
);
it.each([
    [
        'ios',
        'swift',
        'class AppDelegate {\n func application() -> Bool {\n    let delegate = ReactNativeDelegate()\n }\n}\n',
    ],
    [
        'android',
        'kt',
        'package app.test\nclass MainApplication {\n override fun onCreate() {\n    super.onCreate()\n    loadReactNative(this)\n }\n}\n',
    ],
])(
    'installs %s filtering exactly once before React and survives repeated prebuild',
    (platform, language, contents) => {
        const mod = { modResults: { language, contents }, modRequest: { projectRoot: root } };
        const first = mockMods[platform](mod).modResults.contents;
        const second = mockMods[platform](mod).modResults.contents;
        expect(second).toBe(first);
        expect(first.match(/TAOSentryPrivacy.start\(/g)).toHaveLength(1);
        expect(first.indexOf('TAOSentryPrivacy.start(')).toBeLessThan(
            first.indexOf(platform === 'ios' ? 'let delegate' : 'loadReactNative')
        );
        expect(first).toContain('https://public@example.invalid/1');
    }
);
it('fails the build if Expo changes the startup anchor instead of shipping without filtering', () => {
    expect(() =>
        mockMods.ios({
            modResults: { language: 'swift', contents: 'changed template' },
            modRequest: { projectRoot: root },
        })
    ).toThrow('anchor missing');
});
it('prevents automatic Android initialization from racing the privacy callbacks', () => {
    const mod = {
        modResults: {
            manifest: {
                application: [
                    {
                        'meta-data': [
                            {
                                $: {
                                    'android:name': 'io.sentry.auto-init',
                                    'android:value': 'true',
                                },
                            },
                        ],
                    },
                ],
            },
        },
    };
    mockMods.manifest(mod);
    mockMods.manifest(mod);
    expect(mod.modResults.manifest.application[0]['meta-data']).toEqual([
        { $: { 'android:name': 'io.sentry.auto-init', 'android:value': 'false' } },
    ]);
});
// The manual JS side — Sentry started with `autoInitializeNativeSdk: false` — is drawn
// through the real App in app-root.test.ts.
it('ships the native wiring in the app config and fingerprints it', () => {
    const appConfig = require('../../../app.config.js')({ config: {} });
    expect(appConfig.plugins).toContain('./plugins/withSentryPrivacy');
    const paths = require('../../../fingerprint.config').extraSources.map(
        (item: any) => item.filePath
    );
    expect(paths).toEqual(
        expect.arrayContaining(['plugins/withSentryPrivacy.js', 'native/sentry'])
    );
});
