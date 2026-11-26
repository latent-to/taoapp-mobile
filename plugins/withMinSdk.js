/**
 * The oldest Android the app installs on: Android 12 (API 31).
 *
 * App Lock, the seed phrase reveal and the backup export ask for "strong biometrics or
 * the device PIN". Android 9 and 10 reject that pair and the app crashes, so the floor
 * sits above them. Expo's Gradle plugin reads the value from `android.minSdkVersion`.
 */
const { withGradleProperties } = require('@expo/config-plugins');

const MIN_SDK_VERSION = '31';

module.exports = function withMinSdk(config) {
    return withGradleProperties(config, cfg => {
        cfg.modResults = cfg.modResults.filter(
            item => !(item.type === 'property' && item.key === 'android.minSdkVersion')
        );
        cfg.modResults.push({
            type: 'property',
            key: 'android.minSdkVersion',
            value: MIN_SDK_VERSION,
        });
        return cfg;
    });
};
