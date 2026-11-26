import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import {
    E2E_APP_ID,
    E2E_FLOWS_DIR,
    E2E_MAESTRO_BIN,
    E2E_MAESTRO_FLOW_TIMEOUT_MS,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from './config';
import type { MaestroRun } from './maestro';

interface McpTool {
    name: string;
    inputSchema?: unknown;
}

interface RpcReply {
    id?: number;
    result?: unknown;
    error?: unknown;
}

interface ToolResult {
    isError?: boolean;
    content?: Array<{ type: string; text?: string; data?: string }>;
}

interface PendingRequest {
    resolve(value: unknown): void;
    reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
}

/**
 * One official Maestro MCP process/device session for one test. Node keeps the chain
 * assertions between calls; only the transport changes from CLI test to MCP run.
 */
export class MaestroMcpSession {
    private child: ChildProcessWithoutNullStreams | null = null;
    private starting: Promise<void> | null = null;
    private stopped: Promise<void> | null = null;
    private closed = false;
    private failed = false;
    private nextId = 0;
    private readonly pending = new Map<number, PendingRequest>();
    private serverInfo: unknown;
    private tools: McpTool[] = [];

    constructor(private readonly outputDir: string) {}

    private artifact(name: string, value: unknown): void {
        fs.mkdirSync(this.outputDir, { recursive: true });
        fs.appendFileSync(path.join(this.outputDir, name), JSON.stringify(value) + '\n');
    }

    private abortRequests(): void {
        this.failed = true;
        for (const request of this.pending.values()) {
            clearTimeout(request.timer);
            request.reject(new Error('Maestro MCP transport stopped; see local artifacts.'));
        }
        this.pending.clear();
    }

    private request(method: string, params?: unknown, timeout = E2E_MAESTRO_FLOW_TIMEOUT_MS): Promise<unknown> {
        if (!this.child || this.failed || this.closed)
            return Promise.reject(new Error('Maestro MCP session is unavailable.'));
        const id = ++this.nextId;
        const packet = { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) };
        this.artifact('protocol.jsonl', { direction: 'request', packet });
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                this.abortRequests();
                this.child?.kill();
                reject(new Error('Maestro MCP request timed out; see local artifacts.'));
            }, timeout);
            this.pending.set(id, { resolve, reject, timer });
            this.child!.stdin.write(JSON.stringify(packet) + '\n', (error) => {
                if (!error) return;
                this.abortRequests();
                this.child?.kill();
            });
        });
    }

    private async start(): Promise<void> {
        if (this.closed || this.failed) throw new Error('Maestro MCP session cannot restart.');
        this.artifact('lifecycle.jsonl', { event: 'starting', at: new Date().toISOString() });
        const child = spawn(
            E2E_MAESTRO_BIN,
            ['mcp', '--no-viewer', '--working-dir', path.resolve(E2E_FLOWS_DIR, '../../..')],
            {
                env: {
                    ...process.env,
                    MAESTRO_CLI_NO_ANALYTICS: '1',
                    MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true',
                },
                stdio: ['pipe', 'pipe', 'pipe'],
            },
        );
        this.child = child;
        this.artifact('lifecycle.jsonl', { event: 'spawned', pid: child.pid });
        this.stopped = new Promise((resolve) => {
            child.once('close', (code, signal) => {
                this.artifact('lifecycle.jsonl', { event: 'closed', code, signal });
                this.abortRequests();
                resolve();
            });
        });
        child.once('error', () => this.abortRequests());
        child.stdin.on('error', () => this.abortRequests());
        child.stderr.on('data', (data: Buffer) => {
            fs.appendFileSync(path.join(this.outputDir, 'stderr.log'), data);
        });
        const lines = createInterface({ input: child.stdout });
        lines.on('line', (line) => {
            let reply: RpcReply;
            try {
                reply = JSON.parse(line) as RpcReply;
            } catch {
                this.artifact('non-protocol-output.jsonl', { line });
                return;
            }
            this.artifact('protocol.jsonl', { direction: 'response', packet: reply });
            if (reply.id === undefined) return;
            const pending = this.pending.get(reply.id);
            if (!pending) return;
            clearTimeout(pending.timer);
            this.pending.delete(reply.id);
            if (reply.error !== undefined)
                pending.reject(new Error('Maestro MCP request failed; see local artifacts.'));
            else pending.resolve(reply.result);
        });
        const initialized = (await this.request('initialize', {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'tao-mobile-localnet-e2e', version: '1' },
        })) as { serverInfo?: unknown };
        this.serverInfo = initialized.serverInfo;
        const notification = { jsonrpc: '2.0', method: 'notifications/initialized' };
        this.artifact('protocol.jsonl', { direction: 'request', packet: notification });
        child.stdin.write(JSON.stringify(notification) + '\n');
        const listed = (await this.request('tools/list')) as { tools?: McpTool[] };
        this.tools = listed.tools ?? [];
        if (!this.tools.some((tool) => tool.name === 'run')) throw new Error('Installed Maestro MCP has no run tool.');
        this.artifact('lifecycle.jsonl', {
            event: 'ready',
            serverInfo: this.serverInfo,
            tools: this.tools.map((tool) => tool.name),
        });
    }

    /** Read-only initialize/tools-list probe; it never creates a device session or runs UI. */
    async capabilities(): Promise<{ serverInfo: unknown; tools: McpTool[] }> {
        this.starting ??= this.start();
        await this.starting;
        return { serverInfo: this.serverInfo, tools: this.tools };
    }

    private async failureArtifacts(udid: string, outputDir: string): Promise<void> {
        if (this.failed || this.closed) return;
        for (const name of ['inspect_screen', 'take_screenshot']) {
            if (!this.tools.some((tool) => tool.name === name)) continue;
            try {
                const result = (await this.request(
                    'tools/call',
                    { name, arguments: { device_id: udid } },
                    E2E_UI_SETTLE_TIMEOUT_MS,
                )) as ToolResult;
                fs.writeFileSync(path.join(outputDir, name + '.json'), JSON.stringify(result));
                for (const block of result.content ?? []) {
                    if (block.type === 'image' && block.data) {
                        fs.writeFileSync(path.join(outputDir, 'failure.png'), Buffer.from(block.data, 'base64'));
                    }
                }
            } catch {
                // A broken transport is not restarted to collect diagnostics.
                break;
            }
        }
    }

    async runFlow({ udid, flow, env = {}, outputDir }: MaestroRun): Promise<void> {
        fs.mkdirSync(outputDir, { recursive: true });
        try {
            await this.capabilities();
            const args = {
                device_id: udid,
                files: [path.join(E2E_FLOWS_DIR, flow)],
                env: { APP_ID: E2E_APP_ID, ...env },
            };
            // Requests/responses may hold synthetic quiz words. They remain only in ignored
            // local artifacts, never process arguments or the outer Playwright error.
            fs.writeFileSync(path.join(outputDir, 'request.json'), JSON.stringify(args));
            const result = (await this.request('tools/call', { name: 'run', arguments: args })) as ToolResult;
            fs.writeFileSync(path.join(outputDir, 'response.json'), JSON.stringify(result));
            if (result.isError) throw new Error('Maestro flow refused.');
        } catch {
            await this.failureArtifacts(udid, outputDir);
            await this.close();
            throw new Error(`Maestro MCP flow ${flow} failed (local artifacts in ${outputDir}).`);
        }
    }

    async close(): Promise<void> {
        if (this.closed) return;
        this.closed = true;
        this.abortRequests();
        const child = this.child;
        if (!child || !this.stopped) return;
        child.stdin.end();
        const timer = setTimeout(() => child.kill('SIGKILL'), E2E_UI_SETTLE_TIMEOUT_MS);
        try {
            await this.stopped;
        } finally {
            clearTimeout(timer);
        }
    }
}
