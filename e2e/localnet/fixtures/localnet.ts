import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import process from 'node:process';
import { promisify } from 'node:util';
import type { TestInfo } from '@playwright/test';
import { createClient, type SubstrateClient } from '@polkadot-api/substrate-client';
import { getWsProvider } from '@polkadot-api/ws-provider';
import {
    isEnabledEnv,
    LOCALNET_CONTAINER_NAME_PREFIX,
    LOCALNET_HTTP_ENDPOINT,
    LOCALNET_IMAGE_NAME,
    LOCALNET_READY_LOG_PATTERN,
    LOCALNET_READY_POLL_MS,
    LOCALNET_READY_TIMEOUT_MS,
    LOCALNET_RPC_CALL_TIMEOUT_MS,
    LOCALNET_RPC_PORT,
    LOCALNET_RUN_ARGS,
    LOCALNET_WS_ENDPOINT,
} from './config';
import { sleep, withTimeout } from './timeout';

const execFileAsync = promisify(execFile);
export const OWNERSHIP_LABEL = 'taoapp.e2e.localnet.owner';
const RPC_METHODS = {
    chain_getBlockHash: 'chain_getBlockHash',
    chain_getFinalizedHead: 'chain_getFinalizedHead',
    chain_getHeader: 'chain_getHeader',
    state_getMetadata: 'state_getMetadata',
    state_getRuntimeVersion: 'state_getRuntimeVersion',
} as const;

export type DockerRunner = (args: string[]) => Promise<string>;

async function defaultDockerRunner(args: string[]): Promise<string> {
    const { stdout } = await execFileAsync('docker', args, { maxBuffer: 8 * 1024 * 1024 });
    return stdout.trim();
}

async function isDockerRunning(docker: DockerRunner): Promise<boolean> {
    try {
        await docker(['info']);
        return true;
    } catch {
        return false;
    }
}

async function requireDockerRunning(docker: DockerRunner): Promise<void> {
    if (await isDockerRunning(docker)) return;
    throw new Error('The Docker daemon is not running. Start Docker Desktop, then rerun yarn e2e:localnet.');
}

async function ensureLocalnetImageAvailable(docker: DockerRunner): Promise<void> {
    if (!isEnabledEnv(process.env.E2E_SKIP_DOCKER_PULL)) {
        await docker(['pull', LOCALNET_IMAGE_NAME]);
    }

    const imageId = await docker(['image', 'inspect', LOCALNET_IMAGE_NAME, '--format', '{{.Id}}']);
    if (!imageId) throw new Error(`Docker image ${LOCALNET_IMAGE_NAME} is not available locally.`);
}

function parsePublishedPort(value: string): number {
    const match = value.trim().match(/:(\d+)$/);
    if (!match) throw new Error(`Could not parse Docker published port: ${value}`);
    return Number(match[1]);
}

function safeTestName(value: string): string {
    return value.replace(/[^a-zA-Z0-9_.-]+/g, '-').slice(0, 48);
}

async function rpc(endpoint: string, method: string, params: unknown[] = []): Promise<unknown> {
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(LOCALNET_RPC_CALL_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`RPC ${method} failed with HTTP ${response.status}`);
    const body = (await response.json()) as { result?: unknown; error?: unknown };
    if (body.error) throw new Error(`RPC ${method} failed: ${JSON.stringify(body.error)}`);
    return body.result;
}

async function wsRpc(client: SubstrateClient, method: string, params: unknown[] = []): Promise<unknown> {
    return withTimeout(client.request(method, params), LOCALNET_RPC_CALL_TIMEOUT_MS, `WS RPC ${method}`);
}

export class LocalnetDocker {
    readonly ownerToken = crypto.randomUUID();
    readonly containerName: string;
    private containerId: string | null = null;
    private rpcPort: number | null = null;

    constructor(
        testName = String(process.pid),
        private readonly docker: DockerRunner = defaultDockerRunner,
        readonly runArgs: string[] = LOCALNET_RUN_ARGS,
    ) {
        this.containerName = `${LOCALNET_CONTAINER_NAME_PREFIX}_${safeTestName(testName)}_${this.ownerToken.slice(0, 8)}`;
    }

    get httpEndpoint(): string {
        if (isEnabledEnv(process.env.E2E_USE_EXISTING_LOCALNET)) return LOCALNET_HTTP_ENDPOINT;
        if (this.rpcPort === null) throw new Error('Localnet has not started.');
        return `http://127.0.0.1:${this.rpcPort}`;
    }

    get wsEndpoint(): string {
        if (isEnabledEnv(process.env.E2E_USE_EXISTING_LOCALNET)) return LOCALNET_WS_ENDPOINT;
        if (this.rpcPort === null) throw new Error('Localnet has not started.');
        return `ws://127.0.0.1:${this.rpcPort}`;
    }

    async start(): Promise<void> {
        if (isEnabledEnv(process.env.E2E_USE_EXISTING_LOCALNET)) {
            await this.waitUntilReady();
            return;
        }
        if (this.containerId) throw new Error('Localnet is already running.');

        await requireDockerRunning(this.docker);
        await ensureLocalnetImageAvailable(this.docker);
        this.containerId = await this.docker([
            'run',
            '--rm',
            '--detach',
            '--name',
            this.containerName,
            '--label',
            `${OWNERSHIP_LABEL}=${this.ownerToken}`,
            '--publish',
            `127.0.0.1::${LOCALNET_RPC_PORT}`,
            LOCALNET_IMAGE_NAME,
            ...this.runArgs,
        ]);
        this.rpcPort = parsePublishedPort(await this.docker(['port', this.containerId, `${LOCALNET_RPC_PORT}/tcp`]));
        await this.waitForImportedFirstBlock();
        await this.waitUntilReady();
    }

    async stop(): Promise<void> {
        const containerId = this.containerId;
        if (!containerId) return;

        const actualOwner = await this.docker([
            'inspect',
            containerId,
            '--format',
            `{{index .Config.Labels "${OWNERSHIP_LABEL}"}}`,
        ]);
        if (actualOwner !== this.ownerToken) {
            throw new Error(`Refusing to stop container ${containerId}: ownership label mismatch.`);
        }
        await this.docker(['stop', containerId]);
        this.containerId = null;
        this.rpcPort = null;
    }

    async attachLogs(testInfo: TestInfo): Promise<void> {
        if (!this.containerId) return;
        const logs = await this.docker(['logs', this.containerId]).catch((error) => String(error));
        await testInfo.attach('localnet-docker.log', { body: logs, contentType: 'text/plain' });
    }

    private async waitForImportedFirstBlock(): Promise<void> {
        if (!this.containerId) throw new Error('Localnet container is not running.');
        const deadline = Date.now() + LOCALNET_READY_TIMEOUT_MS;
        let lastLogs = '';
        while (Date.now() < deadline) {
            lastLogs = await this.docker(['logs', this.containerId]);
            if (lastLogs.includes(LOCALNET_READY_LOG_PATTERN)) return;
            await sleep(LOCALNET_READY_POLL_MS);
        }
        throw new Error(`Localnet did not import the first block. Last logs:\n${lastLogs.slice(-2000)}`);
    }

    private async waitUntilReady(): Promise<void> {
        const deadline = Date.now() + LOCALNET_READY_TIMEOUT_MS;
        let lastError: unknown = null;
        while (Date.now() < deadline) {
            try {
                await rpc(this.httpEndpoint, 'system_health');
                await rpc(this.httpEndpoint, RPC_METHODS.chain_getHeader);
                await rpc(this.httpEndpoint, RPC_METHODS.chain_getFinalizedHead);
                await rpc(this.httpEndpoint, RPC_METHODS.state_getRuntimeVersion);
                await rpc(this.httpEndpoint, RPC_METHODS.state_getMetadata);
                await rpc(this.httpEndpoint, RPC_METHODS.chain_getBlockHash, [0]);

                const client = createClient(getWsProvider(this.wsEndpoint));
                try {
                    await wsRpc(client, RPC_METHODS.chain_getBlockHash, [0]);
                    await wsRpc(client, RPC_METHODS.chain_getHeader);
                    await wsRpc(client, RPC_METHODS.chain_getFinalizedHead);
                    await wsRpc(client, RPC_METHODS.state_getRuntimeVersion);
                    await wsRpc(client, RPC_METHODS.state_getMetadata);
                } finally {
                    client.destroy();
                }
                return;
            } catch (error) {
                lastError = error;
                await sleep(LOCALNET_READY_POLL_MS);
            }
        }
        throw new Error(`Localnet did not become ready: ${String(lastError)}`);
    }
}
