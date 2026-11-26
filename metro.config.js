const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.resolver.blockList = [
    ...config.resolver.blockList,
    /[\\/]e2e[\\/]localnet[\\/]test-results(?:[\\/]|$)/,
];

// Hermes has no WebAssembly, so the polkadot crypto bridge could only ever load its
// 1.6 MB asm.js build — synchronously, before the first frame. Every primitive the app
// uses has a pure-JS @noble/@scure path that runs whenever the bridge is down (jest has
// always exercised exactly those paths), so the bridge is pinned to its empty build:
// no init cost at launch or first signing, and the asm.js payload leaves the bundle.
const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (moduleName === '@polkadot/wasm-crypto-init') {
        return context.resolveRequest(context, '@polkadot/wasm-crypto-init/none', platform);
    }
    // util-crypto's import-time side effect wakes the bridge; with the empty build that
    // only prints its FATAL line on every launch, so the auto-init module is cut.
    if (
        moduleName.includes('bundleInit') &&
        context.originModulePath.includes('@polkadot/util-crypto')
    ) {
        return { type: 'empty' };
    }
    return defaultResolveRequest
        ? defaultResolveRequest(context, moduleName, platform)
        : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
