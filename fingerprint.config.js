module.exports = {
    /**
     * What `pod install` downloads into a package is not ours to fingerprint.
     *
     * QuickCrypto's podspec unzips a prebuilt static OpenSSL into its own `ios/`
     * while the pods install. On EAS that happens before the runtime version is
     * calculated; on a local machine it does not happen at all, so the two
     * fingerprints disagree and the build is rejected before it starts. The
     * podspec pins the OpenSSL version and its checksum and is itself
     * fingerprinted, so the pinned podspec already carries the signal — the
     * unpacked bytes add none.
     */
    ignorePaths: [
        'node_modules/react-native-quick-crypto/ios/openssl/**',
        'node_modules/react-native-quick-crypto/ios/libsodium-stable/**',
    ],
    extraSources: [
        {
            type: 'file',
            filePath: 'plugins/withSentryPrivacy.js',
            reasons: ['sentry-native-privacy'],
        },
        { type: 'dir', filePath: 'native/sentry', reasons: ['sentry-native-privacy'] },
        {
            type: 'file',
            filePath: 'plugins/withAppleWatch.js',
            reasons: ['apple-watch-config-plugin'],
        },
        {
            type: 'file',
            filePath: 'plugins/withMinSdk.js',
            reasons: ['android-min-sdk-config-plugin'],
        },
        {
            type: 'file',
            filePath: 'plugins/withAndroidIconAliases.js',
            reasons: ['android-icon-aliases-config-plugin'],
        },
        {
            type: 'dir',
            filePath: 'native/watch',
            reasons: ['apple-watch-swift-assets-plists-and-entitlements'],
        },
        {
            type: 'dir',
            filePath: 'native/ios/TAOWatchConnectivity',
            reasons: ['apple-watch-connectivity-native-bridge'],
        },
    ],
};
