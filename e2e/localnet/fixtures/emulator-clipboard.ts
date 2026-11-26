import fs from 'node:fs';
import http2 from 'node:http2';
import os from 'node:os';
import path from 'node:path';
import { E2E_UI_SETTLE_TIMEOUT_MS } from './config';

/**
 * The Android emulator's own clipboard, read and written from the Mac through its gRPC bridge
 * (`EmulatorController.getClipboard` / `setClipboard`), as `simctl pbpaste` / `pbcopy` do for the
 * simulator. `adb` has no clipboard command, and Android lets only the focused app or the keyboard
 * read the clipboard. The emulator's guest clipboard service mirrors every clip to this bridge.
 *
 * The emulator must run with `-grpc <port> -grpc-use-token`: the bridge then listens on 127.0.0.1
 * only and answers only the console token. Both are read from the file the emulator writes for
 * Android Studio to find it; the token is never printed.
 */

const SERVICE = '/android.emulation.control.EmulatorController';
/** Where the emulator announces each running instance on macOS (Android Studio reads it too). */
const DISCOVERY_DIR = path.join(os.homedir(), 'Library', 'Caches', 'TemporaryItems', 'avd', 'running');
/** `ClipData { string text = 1; }`: field 1, length-delimited. */
const CLIP_TEXT_TAG = 0x0a;

interface Bridge {
    port: number;
    token: string;
}

function isAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

/** The bridge of the running emulator whose console is `emulator-<consolePort>`. */
function discoverBridge(serial: string): Bridge {
    const consolePort = serial.match(/^emulator-(\d+)$/)?.[1];
    if (!consolePort) throw new Error(`${serial} is not an emulator: only an emulator's clipboard can be read.`);
    const files = fs.existsSync(DISCOVERY_DIR) ? fs.readdirSync(DISCOVERY_DIR) : [];
    for (const file of files) {
        const pid = Number(file.match(/^pid_(\d+)\.ini$/)?.[1]);
        if (!pid || !isAlive(pid)) continue;
        const fields = new Map(
            fs
                .readFileSync(path.join(DISCOVERY_DIR, file), 'utf8')
                .split('\n')
                .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()] as const),
        );
        if (fields.get('port.serial') !== consolePort) continue;
        const port = Number(fields.get('grpc.port'));
        const token = fields.get('grpc.token');
        // A file for this console without a bridge (a stale one whose pid now names another
        // process, or one still being written) is not the answer; the next file may be.
        if (port && token) return { port, token };
    }
    throw new Error(
        `${serial} has no gRPC bridge with a token. Start it with -grpc <port> -grpc-use-token ` +
            `(e2e/localnet/README.md): its clipboard is read through that bridge.`,
    );
}

function varint(value: number): Buffer {
    const bytes: number[] = [];
    do {
        let byte = value & 0x7f;
        value >>>= 7;
        if (value) byte |= 0x80;
        bytes.push(byte);
    } while (value);
    return Buffer.from(bytes);
}

function encodeClip(text: string): Buffer {
    const utf8 = Buffer.from(text, 'utf8');
    return Buffer.concat([Buffer.from([CLIP_TEXT_TAG]), varint(utf8.length), utf8]);
}

/** The `text` of a `ClipData`; an empty message is the empty clip. */
function decodeClip(message: Buffer): string {
    let text = '';
    let at = 0;
    while (at < message.length) {
        const tag = message[at++];
        if ((tag & 0x07) !== 2) throw new Error(`Unexpected clipboard field ${tag} from the emulator.`);
        let length = 0;
        for (let shift = 0; ; shift += 7) {
            const byte = message[at++];
            length |= (byte & 0x7f) << shift;
            if (!(byte & 0x80)) break;
        }
        if (tag === CLIP_TEXT_TAG) text = message.subarray(at, at + length).toString('utf8');
        at += length;
    }
    return text;
}

/** One unary call: a length-prefixed message out, one back, `grpc-status` 0 in the trailers. */
function unary(bridge: Bridge, method: string, message: Buffer): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const client = http2.connect(`http://127.0.0.1:${bridge.port}`);
        const fail = (error: Error) => {
            client.close();
            reject(error);
        };
        client.on('error', fail);
        const request = client.request({
            ':method': 'POST',
            ':path': `${SERVICE}/${method}`,
            'content-type': 'application/grpc',
            te: 'trailers',
            authorization: `Bearer ${bridge.token}`,
        });
        request.setTimeout(E2E_UI_SETTLE_TIMEOUT_MS, () => fail(new Error(`Emulator ${method} timed out.`)));
        const chunks: Buffer[] = [];
        let status: string | undefined;
        request.on('response', (headers) => {
            // A refusal comes back as headers only.
            if (headers['grpc-status'] !== undefined) status = String(headers['grpc-status']);
        });
        request.on('trailers', (trailers) => {
            status = String(trailers['grpc-status']);
        });
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('error', fail);
        request.on('end', () => {
            client.close();
            if (status !== '0') return reject(new Error(`Emulator ${method} answered gRPC status ${status}.`));
            const body = Buffer.concat(chunks);
            resolve(body.length >= 5 ? body.subarray(5, 5 + body.readUInt32BE(1)) : Buffer.alloc(0));
        });
        const framed = Buffer.alloc(5 + message.length);
        framed.writeUInt32BE(message.length, 1);
        message.copy(framed, 5);
        request.end(framed);
    });
}

export async function readEmulatorClipboard(serial: string): Promise<string> {
    return decodeClip(await unary(discoverBridge(serial), 'getClipboard', Buffer.alloc(0)));
}

export async function writeEmulatorClipboard(serial: string, text: string): Promise<void> {
    await unary(discoverBridge(serial), 'setClipboard', encodeClip(text));
}
