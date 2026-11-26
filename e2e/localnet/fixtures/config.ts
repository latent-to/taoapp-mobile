import path from 'node:path';

export const LOCALNET_IMAGE_NAME = process.env.LOCALNET_IMAGE_NAME ?? 'ghcr.io/raofoundation/subtensor-localnet:main';
export const LOCALNET_RUN_ARGS = process.env.E2E_LOCALNET_RUN_ARGS?.split(/\s+/).filter(Boolean) ?? [];
export const LOCALNET_CONTAINER_NAME_PREFIX = 'TAOAppMobile_e2e_localnet';
export const LOCALNET_WS_ENDPOINT = process.env.E2E_LOCALNET_WS ?? 'ws://127.0.0.1:9944';
export const LOCALNET_HTTP_ENDPOINT = process.env.E2E_LOCALNET_HTTP ?? 'http://127.0.0.1:9944';
export const LOCALNET_RPC_PORT = 9944;
export const LOCALNET_FIXTURE_TIMEOUT_MS = 10 * 60_000;
export const LOCALNET_READY_TIMEOUT_MS = 120_000;
export const LOCALNET_READY_POLL_MS = 1_000;
export const LOCALNET_READY_LOG_PATTERN = 'Imported #1';
export const LOCALNET_RPC_CALL_TIMEOUT_MS = 30_000;
export const E2E_IMPORT_DERIVE_TIMEOUT_MS = 20_000;
export const E2E_UI_SETTLE_TIMEOUT_MS = 30_000;
export const E2E_ALICE_ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

export type E2ePlatform = 'ios' | 'android';

function platformOf(value: string | undefined): E2ePlatform {
    if (value === undefined || value === 'ios') return 'ios';
    if (value === 'android') return 'android';
    throw new Error(`E2E_PLATFORM is ${value}: it is ios or android.`);
}

/** The one platform setting: which device below the flows drive. */
export const E2E_PLATFORM = platformOf(process.env.E2E_PLATFORM);
/** The simulator the flows drive on iOS. Required there: `clearState` wipes the app on it at every test. */
export const E2E_SIMULATOR_UDID = process.env.E2E_SIMULATOR_UDID;
/** The emulator the flows drive on Android (`emulator-5590`). Required there, for the same reason. */
export const E2E_EMULATOR_SERIAL = process.env.E2E_EMULATOR_SERIAL;
/** `adb` from the Android SDK the emulator runs on. */
export const E2E_ADB_BIN =
    process.env.E2E_ADB_BIN ??
    (process.env.ANDROID_HOME ? path.join(process.env.ANDROID_HOME, 'platform-tools', 'adb') : 'adb');
/** The bundle id on iOS and the package on Android, as `app.config.js` names them. */
export const E2E_APP_ID = process.env.E2E_APP_ID ?? (E2E_PLATFORM === 'android' ? 'com.taoapp.mobile' : 'app.tao.ios');
/** The scheme `app.config.js` registers; the dev client answers its `expo-development-client` link. */
export const E2E_APP_SCHEME = process.env.E2E_APP_SCHEME ?? 'taoapp';
export const E2E_METRO_URL = process.env.E2E_METRO_URL ?? 'http://localhost:8081';
export const E2E_MAESTRO_BIN = process.env.E2E_MAESTRO_BIN ?? 'maestro';
/** The App Lock PIN the harness sets and unlocks with. It guards only a test simulator. */
export const E2E_APP_LOCK_PIN = '258036';
/** The first load from Metro bundles the whole app. */
export const E2E_APP_LOAD_TIMEOUT_MS = 180_000;
/** How long a flow waits for an alert iOS may or may not raise. */
export const E2E_SYSTEM_ALERT_WAIT_MS = 5_000;
export const E2E_MAESTRO_FLOW_TIMEOUT_MS = 5 * 60_000;
export const E2E_FLOWS_DIR = path.resolve(__dirname, '..', 'flows');

export function isEnabledEnv(value: string | undefined): boolean {
    return value === '1' || value === 'true';
}

export const E2E_BOB_ADDRESS = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
export const E2E_CHARLIE_ADDRESS = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
