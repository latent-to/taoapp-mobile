/**
 * MCP Client-side Service (Mobile)
 *
 * This file provides client-side MCP functionality, particularly for streaming.
 * It should be used from client components for real-time streaming features.
 */

import { MCPChatRequest, MCPMessage, MCPApiResponse, SessionMemoryAPI } from '@/src/types';
import { generateMessageId } from './mcp-utils';
import { API_CONFIG } from '@/src/config/api.config';
import { captureError } from './sentry-utils';
import { assertActiveNetworkCapability } from './network-boundaries';

/** Maps MCP stream `session_memory` payload into `initial_context.session_memory` shape for the next call. */
function mapSessionMemoryForNextRequest(raw: unknown): SessionMemoryAPI | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const sm = raw as Record<string, unknown>;
    const entities = sm.entities;
    const summary = sm.summary;
    const turnCount = sm.turnCount ?? sm.turn_count;
    const lastSummaryTurn = sm.lastSummaryTurn ?? sm.last_summary_turn;
    if (!entities && !summary && turnCount == null && lastSummaryTurn == null) {
        return undefined;
    }
    return {
        ...(typeof entities === 'object' && entities !== null
            ? { entities: entities as SessionMemoryAPI['entities'] }
            : {}),
        ...(summary && typeof summary === 'object'
            ? { summary: summary as SessionMemoryAPI['summary'] }
            : {}),
        ...(typeof turnCount === 'number' ? { turn_count: turnCount } : {}),
        ...(typeof lastSummaryTurn === 'number' ? { last_summary_turn: lastSummaryTurn } : {}),
    };
}

/**
 * Builds MCP server URL with endpoint
 *
 * @private
 * @param {string} endpoint - The MCP endpoint
 * @returns {string} - Complete URL
 */
function buildMCPUrl(endpoint: string): string {
    assertActiveNetworkCapability('mcp');
    return `${API_CONFIG.MCP_SERVER_URL}${endpoint}`;
}

// ----------------
// CLIENT-SIDE STREAMING FUNCTIONS
// ----------------

/** Exported for the stall test. */
export const STREAM_SILENCE_TIMEOUT_MS = 30_000;

/**
 * Streams a chat response from the MCP server with user-friendly progress updates (client-side)
 *
 * @param {MCPChatRequest} request - The chat request with streaming enabled
 * @param {function} onUpdate - Callback function to handle streaming updates
 * @returns {Promise<MCPApiResponse<MCPMessage>>} - Promise resolving to final response
 */
export async function streamChatMessage(
    request: MCPChatRequest,
    onUpdate: (type: string, message: string, data?: any) => void,
    signal?: AbortSignal
): Promise<MCPApiResponse<MCPMessage>> {
    const streamUrl = buildMCPUrl('/api/query/user-stream');
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();

        xhr.open('POST', streamUrl);
        xhr.setRequestHeader('Content-Type', 'application/json');

        let lastReadIndex = 0;
        let accumulatedContent = '';
        let finalResult: any = null;

        let buffer = '';

        // The server keepalives every few seconds, so half a minute of silence is a
        // dead link: a phone radio can drop without closing the socket, and this XHR
        // would otherwise wait forever.
        let silenceTimer: ReturnType<typeof setTimeout> | undefined;
        const settled = () => {
            if (silenceTimer) clearTimeout(silenceTimer);
            signal?.removeEventListener('abort', onAbort);
        };
        const fail = (err: Error) => {
            settled();
            xhr.abort();
            reject(err);
        };
        const onAbort = () => fail(new Error('Savant request cancelled'));
        const armSilenceTimer = () => {
            if (silenceTimer) clearTimeout(silenceTimer);
            silenceTimer = setTimeout(() => {
                captureError(new Error('Savant stream went quiet'), 'mcp', 'savant_stream', {
                    received: xhr.responseText.length,
                });
                fail(new Error('Savant stream went quiet'));
            }, STREAM_SILENCE_TIMEOUT_MS);
        };
        if (signal?.aborted) {
            reject(new Error('Savant request cancelled'));
            return;
        }
        signal?.addEventListener('abort', onAbort);
        armSilenceTimer();

        xhr.onprogress = () => {
            armSilenceTimer();
            const newData = xhr.responseText.substring(lastReadIndex);
            lastReadIndex = xhr.responseText.length;

            buffer += newData;

            const lastNewlineIndex = buffer.lastIndexOf('\n');

            if (lastNewlineIndex !== -1) {
                // Extract complete lines
                const completeData = buffer.substring(0, lastNewlineIndex);
                // Keep the remainder (incomplete line) in the buffer for next time
                buffer = buffer.substring(lastNewlineIndex + 1);

                const lines = completeData.split('\n');

                for (const line of lines) {
                    if (line.startsWith('data: ')) {
                        try {
                            const data = JSON.parse(line.slice(6));

                            if (data.type === 'result') {
                                finalResult = data.data;
                            } else if (data.type === 'token') {
                                accumulatedContent += data.content || '';
                                onUpdate('token', accumulatedContent, data);
                            } else if (data.type !== 'keepalive') {
                                onUpdate(data.type, data.message || data.content || '', data.data);
                            }
                        } catch (e) {
                            console.warn('Parse error on complete line:', line);
                        }
                    }
                }
            }
        };

        xhr.onload = () => {
            settled();
            if (xhr.status >= 200 && xhr.status < 300) {
                const finalContent = finalResult?.response || accumulatedContent || 'No response';
                const nextSessionMemory = finalResult
                    ? mapSessionMemoryForNextRequest(finalResult.session_memory)
                    : undefined;

                resolve({
                    success: true,
                    data: {
                        id: generateMessageId(),
                        role: 'assistant',
                        content: finalContent,
                        timestamp: new Date(),
                        metadata: finalResult
                            ? {
                                  toolsUsed: finalResult.tools_used,
                                  paramsUsed: finalResult.params_used,
                                  modelUsed: finalResult.model_used,
                                  transaction_data: finalResult.transaction_data,
                                  ...(nextSessionMemory
                                      ? { sessionMemory: nextSessionMemory }
                                      : {}),
                              }
                            : undefined,
                    },
                });
            } else {
                const err = new Error(`MCP Server Error: ${xhr.status}`);
                captureError(err, 'mcp', 'savant_stream', {
                    status: xhr.status,
                    response_length: xhr.responseText.length,
                });
                reject(new Error(`MCP Server Error: ${xhr.status} ${xhr.responseText}`));
            }
        };

        xhr.onerror = () => {
            settled();
            const err = new Error('Network request failed');
            captureError(err, 'mcp', 'savant_stream');
            reject(err);
        };
        xhr.send(JSON.stringify(request));
    });
}
