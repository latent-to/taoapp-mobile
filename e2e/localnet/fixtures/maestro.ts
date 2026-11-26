import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { E2E_APP_ID, E2E_FLOWS_DIR, E2E_MAESTRO_BIN, E2E_MAESTRO_FLOW_TIMEOUT_MS } from './config';

const execFileAsync = promisify(execFile);
const OUTPUT_TAIL_CHARS = 4_000;

export interface MaestroRun {
    udid: string;
    flow: string;
    env?: Record<string, string>;
    outputDir: string;
}

function tail(value: unknown): string {
    return String(value ?? '').slice(-OUTPUT_TAIL_CHARS);
}

/** Runs one flow from `flows/` on the given simulator; a failed step fails the call. */
export async function runMaestroFlow({ udid, flow, env = {}, outputDir }: MaestroRun): Promise<void> {
    const envArgs = Object.entries({ APP_ID: E2E_APP_ID, ...env }).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
    const args = [
        '--device',
        udid,
        'test',
        '--no-ansi',
        '--test-output-dir',
        outputDir,
        ...envArgs,
        path.join(E2E_FLOWS_DIR, flow),
    ];
    try {
        await execFileAsync(E2E_MAESTRO_BIN, args, {
            env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: '1', MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true' },
            maxBuffer: 16 * 1024 * 1024,
            timeout: E2E_MAESTRO_FLOW_TIMEOUT_MS,
        });
    } catch (error) {
        const failure = error as { stdout?: unknown; stderr?: unknown; message?: string };
        throw new Error(
            `Maestro flow ${flow} failed on ${udid} (artifacts in ${outputDir}).\n` +
                `${tail(failure.stdout)}\n${tail(failure.stderr) || failure.message}`,
        );
    }
}
