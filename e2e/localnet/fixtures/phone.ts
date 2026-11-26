import fs from 'node:fs';
import path from 'node:path';
import {
    E2E_APP_LOAD_TIMEOUT_MS,
    E2E_APP_LOCK_PIN,
    E2E_APP_SCHEME,
    E2E_IMPORT_DERIVE_TIMEOUT_MS,
    E2E_METRO_URL,
    E2E_SYSTEM_ALERT_WAIT_MS,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from './config';
import { phoneDevice } from './device';
import { runMaestroFlow } from './maestro';
import { MaestroMcpSession } from './maestro-mcp';

const METRO_RUNNING = 'packager-status:running';

/** The app on the simulator or emulator, opened: what a page object drives. */
export interface PhoneApp {
    readonly udid: string;
    runFlow(flow: string, env?: Record<string, string>): Promise<void>;
    screenshot(options: { path: string }): Promise<void>;
    readClipboard(): Promise<string>;
    writeClipboard(value: string): Promise<void>;
    /** Leaves the current page through the UI; this is not a second app context. */
    close(): Promise<void>;
}

export interface PhoneHarness {
    readonly udid: string;
    openApp(): Promise<PhoneApp>;
    /** The current UI; unlike openApp this does not wipe accounts or restart the custom node. */
    currentApp(): PhoneApp;
    /** Restart without clearState; the caller must reconnect the custom endpoint. */
    reopenApp(): Promise<PhoneApp>;
    close(): Promise<void>;
}

async function requireMetro(): Promise<void> {
    const status = await fetch(`${E2E_METRO_URL}/status`, { signal: AbortSignal.timeout(E2E_UI_SETTLE_TIMEOUT_MS) })
        .then((response) => response.text())
        .catch((error) => String(error));
    if (!status.includes(METRO_RUNNING)) {
        throw new Error(`Metro is not answering at ${E2E_METRO_URL} (${status}). Start it or set E2E_METRO_URL.`);
    }
}

/** The dev client's link to Metro. Its developer menu never opens by itself: no tour on a fresh
 *  install (`disableOnboarding`), no menu at launch (`disableAutoLaunch`) and no floating button
 *  (`disableFab`) — a test's tap would otherwise land on one of its rows. */
export function devClientLink(): string {
    const flags = 'disableOnboarding=1&disableAutoLaunch=1&disableFab=1';
    return `${E2E_APP_SCHEME}://expo-development-client/?url=${encodeURIComponent(E2E_METRO_URL)}&${flags}`;
}

/**
 * The device `E2E_PLATFORM` names, checked and prepared. `reachable` are the Mac's URLs the app
 * dials besides Metro (the node): each answers on the device at the same address.
 */
export async function launchPhone(
    outputDir: string,
    persistentMaestro = false,
    reachable: readonly string[] = [],
): Promise<PhoneHarness> {
    const device = phoneDevice();
    const udid = device.id;
    await device.requireReady();
    await requireMetro();
    await device.prepare();
    await device.reach([E2E_METRO_URL, ...reachable]);

    // A test that opts in keeps one Maestro session; the others still use the CLI runner.
    const session = persistentMaestro ? new MaestroMcpSession(path.join(outputDir, 'mcp-session')) : null;
    const runFlow = session ? session.runFlow.bind(session) : runMaestroFlow;
    let flowCount = 0;
    const app: PhoneApp = {
        udid,
        runFlow: async (flow, env = {}) => {
            flowCount += 1;
            const stepDir = path.join(outputDir, `${String(flowCount).padStart(2, '0')}-${path.parse(flow).name}`);
            try {
                await runFlow({
                    udid,
                    flow,
                    env: {
                        PIN: E2E_APP_LOCK_PIN,
                        UI_SETTLE_TIMEOUT_MS: String(E2E_UI_SETTLE_TIMEOUT_MS),
                        IMPORT_DERIVE_TIMEOUT_MS: String(E2E_IMPORT_DERIVE_TIMEOUT_MS),
                        SYSTEM_ALERT_WAIT_MS: String(E2E_SYSTEM_ALERT_WAIT_MS),
                        ...(session ? { DRIVER_HANDLES_PERMISSIONS: 'true' } : {}),
                        ...env,
                    },
                    outputDir: stepDir,
                });
            } catch (error) {
                // A stopped MCP connection cannot provide its own screenshot; keep native evidence
                // through the device's own screenshot, without another Maestro.
                if (session) await app.screenshot({ path: path.join(stepDir, 'failure.png') }).catch(() => undefined);
                throw error;
            }
        },
        screenshot: async ({ path: file }) => {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            await device.screenshot(file);
        },
        readClipboard: () => device.readClipboard(),
        writeClipboard: (value) => device.writeClipboard(value),
        close: () => app.runFlow('close_page.yaml'),
    };

    return {
        udid,
        currentApp: () => app,
        reopenApp: async () => {
            await app.runFlow('reopen_app.yaml', {
                DEV_CLIENT_URL: devClientLink(),
                APP_LOAD_TIMEOUT_MS: String(E2E_APP_LOAD_TIMEOUT_MS),
            });
            return app;
        },
        openApp: async () => {
            await device.resetApp();
            await app.runFlow('open_app.yaml', {
                DEV_CLIENT_URL: devClientLink(),
                APP_LOAD_TIMEOUT_MS: String(E2E_APP_LOAD_TIMEOUT_MS),
            });
            // A persistent driver answers the system's question by itself; only the CLI needs it asked first.
            if (!session) await app.runFlow('enable_notifications.yaml');
            return app;
        },
        close: async () => {
            try {
                await session?.close();
            } finally {
                await device.terminateApp();
                await device.release();
            }
        },
    };
}
