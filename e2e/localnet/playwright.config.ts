import { defineConfig } from '@playwright/test';
import { E2E_PLATFORM } from './fixtures/config';

// One device, driven by Maestro: a flow costs tens of seconds, the first load from Metro minutes.
// On Android Maestro itself waits 500 ms for the window to stay still before every action
// (`waitForWindowUpdate(appId, 500)` in its device server) and types 75 ms per character, whatever a
// flow's settle options say: the multisig through a pure takes 10.8 min on iOS and over 15 on the
// emulator. Allow 20 minutes for emulator runs.
const E2E_TIMEOUT_MS = (E2E_PLATFORM === 'android' ? 20 : 15) * 60_000;

export default defineConfig({
    testDir: './specs',
    fullyParallel: false,
    forbidOnly: Boolean(process.env.CI),
    retries: 0,
    workers: 1,
    timeout: E2E_TIMEOUT_MS,
    expect: { timeout: 20_000 },
    reporter: 'list',
    outputDir: './test-results',
});
