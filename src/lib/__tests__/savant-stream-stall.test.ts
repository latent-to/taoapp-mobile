/**
 * A Savant stream that goes silent must fail, not spin forever: the server
 * keepalives every few seconds, so STREAM_SILENCE_TIMEOUT_MS without a byte is a
 * dead link (a phone radio drops without closing the socket). Keepalives reset
 * the watchdog; an abort from the owning screen cancels the stream outright.
 */
jest.mock('../subtensor-client-owner', () => ({
    getActiveSubtensorClientBoundaryState: () => ({
        networkId: 'finney',
        profile: jest.requireActual('@/src/config/tao-network').TAO_NETWORK_PROFILES.finney,
        generation: 1,
        verifiedGenesisHash: jest.requireActual('@/src/config/tao-network').TAO_NETWORK_PROFILES
            .finney.expectedGenesisHash,
    }),
}));
jest.mock('@/src/config/env', () => ({
    ENV: { WALLETCONNECT_PROJECT_ID: 'test-project-id' },
}));
jest.mock('@/src/config/api.config', () => ({
    API_CONFIG: {
        BASE_URL: 'https://api.example.test',
        MCP_SERVER_URL: 'https://mcp.example.test',
        TIMEOUT: 1000,
        API_KEY: 'k',
        MAX_RETRIES: 0,
        RETRY_DELAY: 0,
    },
    validateApiConfig: jest.fn(),
    getEndpointUrl: (path: string) => path,
}));
jest.mock('../sentry-utils', () => ({
    captureError: jest.fn(),
}));

import { streamChatMessage, STREAM_SILENCE_TIMEOUT_MS } from '../mcp-client';
import type { MCPChatRequest } from '@/src/types/api';

class FakeXHR {
    static last: FakeXHR;
    status = 200;
    responseText = '';
    onprogress: () => void = () => {};
    onload: () => void = () => {};
    onerror: () => void = () => {};
    aborted = false;
    constructor() {
        FakeXHR.last = this;
    }
    open() {}
    setRequestHeader() {}
    send() {}
    abort() {
        this.aborted = true;
    }
}

const REQUEST = { query: 'q', user_id: 'u' } as MCPChatRequest;

describe('the Savant stream watchdog', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        (global as { XMLHttpRequest?: unknown }).XMLHttpRequest =
            FakeXHR as unknown as typeof XMLHttpRequest;
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it('fails a stream that goes completely silent, and aborts the request', async () => {
        const settled = streamChatMessage(REQUEST, () => {}).catch((e: Error) => e);
        jest.advanceTimersByTime(STREAM_SILENCE_TIMEOUT_MS);
        const err = await settled;
        expect(String((err as Error).message)).toContain('quiet');
        expect(FakeXHR.last.aborted).toBe(true);
    });

    it('a keepalive resets the watchdog; silence after it still fails', async () => {
        let rejected = false;
        const settled = streamChatMessage(REQUEST, () => {}).catch((e: Error) => {
            rejected = true;
            return e;
        });

        jest.advanceTimersByTime(STREAM_SILENCE_TIMEOUT_MS - 1000);
        FakeXHR.last.responseText = 'data: {"type":"keepalive"}\n';
        FakeXHR.last.onprogress();

        jest.advanceTimersByTime(STREAM_SILENCE_TIMEOUT_MS - 1000);
        await Promise.resolve();
        expect(rejected).toBe(false);

        jest.advanceTimersByTime(2000);
        const err = await settled;
        expect(String((err as Error).message)).toContain('quiet');
    });

    it('an abort from the owner cancels the stream', async () => {
        const controller = new AbortController();
        const settled = streamChatMessage(REQUEST, () => {}, controller.signal).catch(
            (e: Error) => e
        );
        controller.abort();
        const err = await settled;
        expect(String((err as Error).message)).toContain('cancelled');
        expect(FakeXHR.last.aborted).toBe(true);
    });
});
