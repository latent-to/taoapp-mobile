import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { E2E_ADB_BIN, E2E_APP_ID, E2E_EMULATOR_SERIAL, E2E_PLATFORM, E2E_SIMULATOR_UDID } from './config';
import { readEmulatorClipboard, writeEmulatorClipboard } from './emulator-clipboard';

const execFileAsync = promisify(execFile);
const EXEC_BUFFER = 8 * 1024 * 1024;

/** The simulator or emulator under the flows: everything the harness does to it besides Maestro. */
export interface PhoneDevice {
    /** What Maestro calls the device: a simulator's UDID, an emulator's serial. */
    readonly id: string;
    /** Refuses a device that is not running or holds no development build of this app. */
    requireReady(): Promise<void>;
    /** The settings every test relies on, set before each. */
    prepare(): Promise<void>;
    /** Makes the Mac's loopback URLs (Metro, the node) answer at the same address on the device. */
    reach(urls: readonly string[]): Promise<void>;
    /** Stops the app, and clears what the next `clearState` would leave behind. */
    resetApp(): Promise<void>;
    terminateApp(): Promise<void>;
    screenshot(file: string): Promise<void>;
    readClipboard(): Promise<string>;
    writeClipboard(value: string): Promise<void>;
    /** Undoes `reach`. */
    release(): Promise<void>;
}

async function run(bin: string, args: string[], input?: string): Promise<string> {
    if (input === undefined) {
        const { stdout } = await execFileAsync(bin, args, { maxBuffer: EXEC_BUFFER });
        return stdout.trim();
    }
    return new Promise((resolve, reject) => {
        const child = execFile(bin, args, { maxBuffer: EXEC_BUFFER }, (error, stdout) => {
            if (error) reject(error);
            else resolve(String(stdout).trim());
        });
        child.stdin?.end(input);
    });
}

const DEV_LAUNCHER_BUNDLE = 'EXDevLauncher.bundle';

class IosSimulator implements PhoneDevice {
    constructor(readonly id: string) {}

    private simctl(args: string[], input?: string): Promise<string> {
        return run('xcrun', ['simctl', ...args], input);
    }

    async requireReady(): Promise<void> {
        const listed = JSON.parse(await this.simctl(['list', 'devices', 'booted', '--json'])) as {
            devices: Record<string, Array<{ udid: string }>>;
        };
        const booted = Object.values(listed.devices).some((devices) =>
            devices.some((device) => device.udid === this.id),
        );
        if (!booted) throw new Error(`E2E_SIMULATOR_UDID ${this.id} is not a booted simulator. Boot it and rerun.`);
        let appPath: string;
        try {
            appPath = await this.simctl(['get_app_container', this.id, E2E_APP_ID, 'app']);
        } catch {
            throw new Error(
                `${E2E_APP_ID} is not installed on ${this.id}. Install a development build of this worktree.`,
            );
        }
        if (!fs.existsSync(path.join(appPath, DEV_LAUNCHER_BUNDLE))) {
            throw new Error(
                `${E2E_APP_ID} on ${this.id} has no ${DEV_LAUNCHER_BUNDLE}: it is not a development build and cannot ` +
                    `load Metro. Install a development build of this worktree.`,
            );
        }
    }

    async prepare(): Promise<void> {
        // A fresh simulator teaches swipe typing over the keyboard the first time one opens, and
        // nothing a flow taps can put that away. Marking it shown leaves the keyboard plain.
        await this.simctl([
            'spawn',
            this.id,
            'defaults',
            'write',
            'com.apple.keyboard.preferences',
            'DidShowContinuousPathIntroduction',
            '-bool',
            'true',
        ]);
        // Reduce Motion stills the app's endless animations (Welcome's sphere, pulses): Maestro
        // waits after every step until the screen stops changing, and they never would.
        await this.simctl([
            'spawn',
            this.id,
            'defaults',
            'write',
            'com.apple.Accessibility',
            'ReduceMotionEnabled',
            '-bool',
            'true',
        ]);
    }

    /** The simulator shares the Mac's network: its 127.0.0.1 is the Mac's. */
    async reach(): Promise<void> {}

    /**
     * React Native keeps its element inspector on across launches (`RCTDevMenu.showInspector` in the
     * app's preferences), and `clearState` leaves it: once a tap landed on its row in the developer
     * menu, it swallows every tap of every later test. Each test starts with it off.
     */
    async resetApp(): Promise<void> {
        await this.terminateApp();
        const data = await this.simctl(['get_app_container', this.id, E2E_APP_ID, 'data']).catch(() => '');
        if (!data) return;
        const preferences = path.join(data, 'Library', 'Preferences', E2E_APP_ID);
        await this.simctl(['spawn', this.id, 'defaults', 'delete', preferences, 'RCTDevMenu']).catch(() => undefined);
    }

    async terminateApp(): Promise<void> {
        await this.simctl(['terminate', this.id, E2E_APP_ID]).catch(() => undefined);
    }

    async screenshot(file: string): Promise<void> {
        await this.simctl(['io', this.id, 'screenshot', file]);
    }

    readClipboard(): Promise<string> {
        return this.simctl(['pbpaste', this.id]);
    }

    async writeClipboard(value: string): Promise<void> {
        await this.simctl(['pbcopy', this.id], value);
    }

    async release(): Promise<void> {}
}

/** The flags a debug build carries; the debug variant is the one with expo-dev-launcher, whose
 *  activities only its debug manifest declares. A release build embeds its own bundle. */
const DEBUGGABLE = /\bflags=\[[^\]]*\bDEBUGGABLE\b/;

class AndroidEmulator implements PhoneDevice {
    private readonly reversed = new Set<number>();

    constructor(readonly id: string) {}

    private adb(args: string[]): Promise<string> {
        return run(E2E_ADB_BIN, ['-s', this.id, ...args]);
    }

    async requireReady(): Promise<void> {
        const booted = await this.adb(['shell', 'getprop', 'sys.boot_completed']).catch(() => '');
        if (booted !== '1')
            throw new Error(`E2E_EMULATOR_SERIAL ${this.id} is not a booted emulator. Boot it and rerun.`);
        const installed = await this.adb(['shell', 'pm', 'path', E2E_APP_ID]).catch(() => '');
        if (!installed.startsWith('package:')) {
            throw new Error(
                `${E2E_APP_ID} is not installed on ${this.id}. Install a development build of this worktree.`,
            );
        }
        if (!DEBUGGABLE.test(await this.adb(['shell', 'dumpsys', 'package', E2E_APP_ID]))) {
            throw new Error(
                `${E2E_APP_ID} on ${this.id} is not a debug build: it has no dev launcher and cannot load Metro. ` +
                    `Install a development build of this worktree (assembleDebug).`,
            );
        }
        // Fails here, before any step, when the emulator was started without its clipboard bridge.
        await readEmulatorClipboard(this.id);
    }

    async prepare(): Promise<void> {
        // Reduce Motion, as iOS's above: React Native and Reanimated read it on Android from the
        // transition scale. The other two still what the system itself animates.
        for (const scale of ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']) {
            await this.adb(['shell', 'settings', 'put', 'global', scale, '0']);
        }
    }

    /** The emulator's 127.0.0.1 is the emulator itself; each port the app dials is reversed to the Mac's. */
    async reach(urls: readonly string[]): Promise<void> {
        // A reverse someone set before the run stays theirs: only what is added here is undone.
        const before = await this.adb(['reverse', '--list']);
        for (const url of urls) {
            const { hostname, port, protocol } = new URL(url);
            if (!['127.0.0.1', 'localhost'].includes(hostname)) continue;
            const number = Number(port || (protocol === 'https:' || protocol === 'wss:' ? 443 : 80));
            if (before.includes(`tcp:${number} tcp:${number}`)) continue;
            await this.adb(['reverse', `tcp:${number}`, `tcp:${number}`]);
            this.reversed.add(number);
        }
    }

    /** `clearState` is `pm clear` here: it takes the developer menu's preferences with the rest. */
    async resetApp(): Promise<void> {
        await this.terminateApp();
    }

    async terminateApp(): Promise<void> {
        await this.adb(['shell', 'am', 'force-stop', E2E_APP_ID]).catch(() => undefined);
    }

    async screenshot(file: string): Promise<void> {
        const { stdout } = await execFileAsync(E2E_ADB_BIN, ['-s', this.id, 'exec-out', 'screencap', '-p'], {
            encoding: 'buffer',
            maxBuffer: 64 * 1024 * 1024,
        });
        fs.writeFileSync(file, stdout);
    }

    readClipboard(): Promise<string> {
        return readEmulatorClipboard(this.id);
    }

    writeClipboard(value: string): Promise<void> {
        return writeEmulatorClipboard(this.id, value);
    }

    async release(): Promise<void> {
        for (const port of this.reversed) await this.adb(['reverse', '--remove', `tcp:${port}`]).catch(() => undefined);
        this.reversed.clear();
    }
}

/** The device `E2E_PLATFORM` names. Its id has no default: every test wipes the app on it. */
export function phoneDevice(): PhoneDevice {
    if (E2E_PLATFORM === 'android') {
        if (!E2E_EMULATOR_SERIAL) {
            throw new Error('Set E2E_EMULATOR_SERIAL to the emulator to drive. Every test wipes the app on it.');
        }
        return new AndroidEmulator(E2E_EMULATOR_SERIAL);
    }
    if (!E2E_SIMULATOR_UDID) {
        throw new Error('Set E2E_SIMULATOR_UDID to the simulator to drive. Every test wipes the app on it.');
    }
    return new IosSimulator(E2E_SIMULATOR_UDID);
}
