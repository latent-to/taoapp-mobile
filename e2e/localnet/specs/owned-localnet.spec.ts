import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { test, expect } from '../fixtures/test';
import { LOCALNET_CONTAINER_NAME_PREFIX, LOCALNET_IMAGE_NAME } from '../fixtures/config';
import { OWNERSHIP_LABEL } from '../fixtures/localnet';

const execFileAsync = promisify(execFile);

async function docker(args: string[]): Promise<string> {
    const { stdout } = await execFileAsync('docker', args);
    return stdout.trim();
}

// Another run's container looks like ours in every way but its owner: same image, same name
// prefix, same label. It runs, so a stop that reached it would show, and it would not just vanish.
test('stops only its own localnet, not another run that looks the same @testbed', async ({ localnet }) => {
    const otherOwner = crypto.randomUUID();
    const sentinel = await docker([
        'run',
        '--detach',
        '--name',
        `${LOCALNET_CONTAINER_NAME_PREFIX}_sentinel_${otherOwner.slice(0, 8)}`,
        '--label',
        `${OWNERSHIP_LABEL}=${otherOwner}`,
        '--entrypoint',
        'sleep',
        LOCALNET_IMAGE_NAME,
        '600',
    ]);
    try {
        await localnet.stop();
        expect(await docker(['inspect', sentinel, '--format', '{{.State.Running}}'])).toBe('true');
        expect(await docker(['ps', '--quiet', '--filter', `label=${OWNERSHIP_LABEL}=${localnet.ownerToken}`])).toBe('');
    } finally {
        await docker(['rm', '--force', sentinel]);
    }
});
