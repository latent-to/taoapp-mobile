/**
 * TAO API Service
 *
 * High-level API service for TAO Network data.
 * Mirrors the frontend's tao-api-service.ts for consistency.
 *
 * This file provides:
 * 1. Type-safe API functions
 * 2. Data fetching with processing
 * 3. Error handling
 * 4. Caching where appropriate
 *
 * Structure:
 * - Current Metrics
 * - Subnet APIs
 * - Analytics APIs
 * - Portfolio APIs
 * - TWAP Orders
 * - Blockchain APIs
 */

import { get, post, put, del } from './api-client';
import { getEndpointUrl, API_CONFIG } from '@/src/config/api.config';
import type {
    TaoMetrics,
    SubnetScreenerItem,
    SubnetAboutData,
    SubnetAboutSummary,
    SubnetHolders,
    ChartDataPoint,
    PriceSustainabilityItem,
    PriceSustainabilityResponse,
    HistoricalStakeInfo,
    MetagraphItem,
    ValidatorIdentity,
    ValidatorApyObservation,
    ValidatorApyObservationResponse,
    EstimatedRootApyPoint,
    EstimatedRootApyResponse,
    HistoricalTaoUsdPrice,
    MCPChatRequest,
    MCPChatResponse,
    MCPApiResponse,
    MCPMessage,
    MCPSession,
    MCPSessionCreateResponse,
    MCPMessageCreateResponse,
    MCPMessagesResponse,
    MCPSessionsResponse,
    FearGreedIndex,
    HistoricalPriceResponse,
    MacroAnalyticsResponse,
    BasketStatsPoint,
    SubnetTransaction,
    SubnetTransactionsResponse,
    SubnetSparkline,
    SubnetSparklinesResponse,
    RegisterDeviceRequest,
    RegisterDeviceResponse,
    CreateMobileAlertRequest,
    UpdateMobileAlertRequest,
    MobileAlertResponse,
    MobileAlertsListResponse,
    SessionMemoryAPI,
    UserTransfersResponse,
    SubtensorErrorEntry,
} from '@/src/types';
import { generateMessageId } from './mcp-utils';
import { getAddressFromToken, getAuthTokenForAddress } from './auth-storage';
import { validateCurrentTaoMetrics } from './watch-price-source';
import { validateSubnetScreenerForPortfolio } from './watch-screener-source';

export { validateCurrentTaoMetrics } from './watch-price-source';
export type { StrictTaoUsdObservation } from './watch-price-source';
import {
    assertActiveNetworkCapability,
    NetworkCapabilityUnavailableError,
} from './network-boundaries';

export function resolveTaoApiEndpointIdentity(): string {
    return API_CONFIG.BASE_URL;
}

// ----------------
// CURRENT METRICS
// ----------------

/** Strict provider path: transport and authoritative price fields must both be valid. */
export async function fetchCurrentTaoMetricsStrict(): Promise<TaoMetrics> {
    // Gated on the price capability, not the backend: Testnet has no backend API but
    // shows the same TAO price as Finney.
    const metrics = await get<TaoMetrics>('/api/beta/current', undefined, {
        networkCapability: 'taoUsd',
    });
    validateCurrentTaoMetrics(metrics);
    return metrics;
}

// ----------------
// SUBNET APIs
// ----------------

/**
 * Fetches subnet screener data
 */
export async function fetchSubnetScreener(): Promise<SubnetScreenerItem[]> {
    try {
        return await get<SubnetScreenerItem[]>('/api/beta/subnet_screener');
    } catch (error) {
        console.error('[TaoAPI] Error fetching subnet screener:', error);
        throw error;
    }
}

/** Strict portfolio-authoritative path; malformed valuation inputs reject the refresh. */
export async function fetchSubnetScreenerStrict(): Promise<SubnetScreenerItem[]> {
    return validateSubnetScreenerForPortfolio(await get<unknown>('/api/beta/subnet_screener'));
}

/**
 * Fetches subnet about information
 */
export async function fetchSubnetAbout(netuid: number): Promise<SubnetAboutData> {
    try {
        return await get<SubnetAboutData>('/api/beta/subnets/about', { netuid });
    } catch (error) {
        console.error('[TaoAPI] Error fetching subnet about:', error);
        throw error;
    }
}

/**
 * Fetches subnet about summaries for all subnets
 * Returns lightweight summaries (netuid, title, subtitle) useful for tooltips and previews
 */
export async function fetchSubnetAboutSummaries(): Promise<SubnetAboutSummary[]> {
    try {
        return await get<SubnetAboutSummary[]>('/api/beta/subnets/about/summaries');
    } catch (error) {
        console.error('[TaoAPI] Error fetching subnet about summaries:', error);
        throw error;
    }
}

/**
 * Fetches subnet holders for a specific subnet
 */
export async function fetchSubnetHolders(params: { netuid: number }): Promise<SubnetHolders[]> {
    try {
        return await get<SubnetHolders[]>('/api/beta/analytics/subnets/holders', params);
    } catch (error) {
        console.error('[TaoAPI] Error fetching subnet holders:', error);
        throw error;
    }
}

/**
 * Fetches subnet transactions (single page)
 */
export async function fetchSubnetTransactions(params: {
    netuid: number;
    coldkey?: string;
    start?: string;
    end?: string;
    page_size?: number;
    page?: number;
}): Promise<SubnetTransaction[]> {
    try {
        const response = await get<SubnetTransactionsResponse>(
            '/api/beta/analytics/subnets/transactions',
            {
                ...params,
                page: params.page || 1,
                page_size: params.page_size || 100,
            }
        );
        return response.data || [];
    } catch (error) {
        console.error('[TaoAPI] Error fetching subnet transactions:', error);
        throw error;
    }
}

/**
 * Fetches OHLC data for a subnet
 */
export async function fetchSubnetOhlc(params: {
    netuid: number;
    start: string;
    end: string;
    interval_minutes: number;
}): Promise<{ data: HistoricalTaoUsdPrice[] }> {
    try {
        return await get('/api/beta/subnets/ohlc', params);
    } catch (error) {
        console.error('[TaoAPI] Error fetching subnet OHLC:', error);
        throw error;
    }
}

/**
 * Fetches 24h price sparkline data for all subnets
 * Returns downsampled price data suitable for small sparkline charts
 */
export async function fetchSubnetSparklines(params?: {
    hours?: number;
    points?: number;
}): Promise<Map<number, SubnetSparkline>> {
    try {
        const response = await get<SubnetSparklinesResponse>('/api/beta/subnets/sparklines', {
            hours: params?.hours || 24,
            points: params?.points || 24,
        });

        // Convert to Map for efficient lookup by netuid
        const sparklinesMap = new Map<number, SubnetSparkline>();
        for (const sparkline of response.sparklines) {
            sparklinesMap.set(sparkline.netuid, sparkline);
        }
        return sparklinesMap;
    } catch (error) {
        console.error('[TaoAPI] Error fetching subnet sparklines:', error);
        throw error;
    }
}

/**
 * Fetches metagraph data for a subnet.
 *
 * The netuid belongs in the path: `getEndpointUrl` only fills `:name` placeholders, so a
 * path without one dropped the subnet and asked for a route that does not exist.
 */
export async function fetchMetagraph(netuid: number, timestamp?: string): Promise<MetagraphItem[]> {
    try {
        const url = getEndpointUrl('/api/beta/analytics/subnets/metagraph/:netuid', {
            netuid,
        });
        return await get<MetagraphItem[]>(url, { timestamp });
    } catch (error) {
        console.error('[TaoAPI] Error fetching metagraph:', error);
        throw error;
    }
}

/**
 * The social summary: each subnet's latest Discord digest that had discussion, any age.
 * Raw: `subnet-social.ts` reads it.
 */
export function fetchSocialSummary(): Promise<unknown> {
    return get<unknown>('/api/v1/analytics/subnets/social/summary');
}

/** A subnet's daily Discord digests, newest day first: today and the 14 days before (UTC). */
export function fetchSocialDigests(netuid: number): Promise<unknown> {
    return get<unknown>(`/api/v1/analytics/subnets/social/${netuid}/digests`);
}

/** A subnet's newest posts on X, from the same 15 days. */
export function fetchSocialPosts(netuid: number, limit = 5): Promise<unknown> {
    return get<unknown>(`/api/v1/analytics/subnets/social/${netuid}/posts`, { limit });
}

// ----------------
// ANALYTICS APIs
// ----------------

/**
 * Fetches overview analytics (macro-level metrics)
 */
export async function fetchOverviewAnalytics(params?: {
    start?: string;
    end?: string;
    page_size?: number;
    interval?: string;
}): Promise<MacroAnalyticsResponse> {
    try {
        return await get<MacroAnalyticsResponse>('/api/beta/analytics/macro/aggregated', params);
    } catch (error) {
        console.error('[TaoAPI] Error fetching overview analytics:', error);
        throw error;
    }
}

/**
 * Fetches the validator baskets' totals from a moment to now, one point an hour. The endpoint
 * compares the bound as ClickHouse DateTime, "YYYY-MM-DD HH:MM:SS" in UTC — never ISO's T and
 * Z, which it passes through and fails to compare.
 */
export async function fetchBasketStats(fromIso: string): Promise<BasketStatsPoint[]> {
    try {
        return await get<BasketStatsPoint[]>('/api/beta/analytics/macro/basket_stats', {
            start: fromIso.slice(0, 19).replace('T', ' '),
        });
    } catch (error) {
        console.error('[TaoAPI] Error fetching basket stats:', error);
        throw error;
    }
}

/**
 * Fetches fear and greed index data
 */
export async function fetchFearGreedIndex(params?: {
    start?: string;
    end?: string;
}): Promise<ChartDataPoint[]> {
    try {
        return await get<ChartDataPoint[]>('/api/beta/analytics/macro/fear_greed', params);
    } catch (error) {
        console.error('[TaoAPI] Error fetching fear & greed index:', error);
        throw error;
    }
}

/**
 * Fetches current fear and greed index
 */
export async function fetchCurrentFearGreedIndex(): Promise<FearGreedIndex> {
    try {
        return await get<FearGreedIndex>('/api/beta/analytics/macro/fear_greed/current');
    } catch (error) {
        console.error('[TaoAPI] Error fetching current fear & greed index:', error);
        throw error;
    }
}

// ----------------
// APY APIs
// ----------------

// ----------------
// PRICE SUSTAINABILITY
// ----------------

/**
 * Fetches price sustainability data
 */
export async function fetchPriceSustainability(params?: {
    netuid?: number;
}): Promise<PriceSustainabilityItem[]> {
    try {
        const response = await get<PriceSustainabilityResponse>(
            '/api/beta/price-sustainability',
            params
        );
        return response.data;
    } catch (error) {
        console.error('[TaoAPI] Error fetching price sustainability:', error);
        throw error;
    }
}

// ----------------
// PORTFOLIO APIs
// ----------------

export async function fetchColdkeyTransactionsPage(params: {
    coldkey: string;
    start?: string;
    end?: string;
    netuid?: number;
    page?: number;
    page_size?: number;
}): Promise<SubnetTransactionsResponse> {
    return await get<SubnetTransactionsResponse>('/api/beta/portfolio/transactions', {
        ...params,
        page: params.page ?? 1,
        page_size: params.page_size ?? 20,
    });
}

export async function fetchColdkeyTransfersPage(params: {
    coldkey: string;
    direction?: 'in' | 'out' | 'all';
    start?: string;
    end?: string;
    page?: number;
    page_size?: number;
}): Promise<UserTransfersResponse> {
    return await get<UserTransfersResponse>('/api/beta/portfolio/transfers', {
        ...params,
        page: params.page ?? 1,
        page_size: params.page_size ?? 20,
    });
}

/**
 * Fetches historical stake data
 */
export async function fetchColdkeyHistoricalStake(params: {
    coldkey: string;
    start: string;
    end: string;
}): Promise<HistoricalStakeInfo[]> {
    try {
        return await get<HistoricalStakeInfo[]>('/api/beta/portfolio/historical-stake', params);
    } catch (error) {
        console.error('[TaoAPI] Error fetching historical stake:', error);
        throw error;
    }
}

// ----------------
// HISTORICAL PRICE
// ----------------

/**
 * Fetches historical TAO/USD price data
 */
export async function fetchHistoricalTaoPrice(params: {
    start: string;
    frequency_min?: number;
    end?: string;
    page?: number;
    page_size?: number;
}): Promise<HistoricalPriceResponse> {
    try {
        return await get<HistoricalPriceResponse>('/api/beta/historical-price', {
            start: params.start,
            frequency_min: params.frequency_min,
            end: params.end,
            page: params.page || 1,
            page_size: params.page_size || 1000,
        });
    } catch (error) {
        console.error('[TaoAPI] Error fetching historical TAO price:', error);
        throw error;
    }
}

// ----------------
// ALERTS
// ----------------

// ----------------
// MOBILE ALERTS
// ----------------

/**
 * Registers a mobile device with Expo push token
 */
export async function registerMobileDevice(
    data: RegisterDeviceRequest
): Promise<RegisterDeviceResponse> {
    try {
        return await post<RegisterDeviceResponse>('/api/mobile/devices', data);
    } catch (error) {
        console.error('[TaoAPI] Error registering mobile device:', error);
        return {
            success: false,
            message: error instanceof Error ? error.message : 'Failed to register device',
        };
    }
}

/**
 * Creates a new mobile price alert
 */
export async function createMobileAlert(
    data: CreateMobileAlertRequest
): Promise<MobileAlertResponse> {
    try {
        return await post<MobileAlertResponse>('/api/mobile/alerts', data);
    } catch (error) {
        console.error('[TaoAPI] Error creating mobile alert:', error);
        return {
            success: false,
            message: error instanceof Error ? error.message : 'Failed to create alert',
        };
    }
}

/**
 * Lists all alerts for a device
 */
export async function listMobileAlerts(deviceId: string): Promise<MobileAlertsListResponse> {
    try {
        return await get<MobileAlertsListResponse>('/api/mobile/alerts', {
            device_id: deviceId,
        });
    } catch (error) {
        console.error('[TaoAPI] Error listing mobile alerts:', error);
        return {
            success: false,
            alerts: [],
        };
    }
}

/**
 * Updates an existing mobile alert
 */
export async function updateMobileAlert(
    alertId: string,
    deviceId: string,
    data: UpdateMobileAlertRequest
): Promise<MobileAlertResponse> {
    try {
        const url = `/api/mobile/alerts/${alertId}?device_id=${encodeURIComponent(deviceId)}`;
        return await put<MobileAlertResponse>(url, data);
    } catch (error) {
        console.error('[TaoAPI] Error updating mobile alert:', error);
        return {
            success: false,
            message: error instanceof Error ? error.message : 'Failed to update alert',
        };
    }
}

/**
 * Deletes a mobile alert
 */
export async function deleteMobileAlert(
    alertId: string,
    deviceId: string
): Promise<MobileAlertResponse> {
    try {
        return await del<MobileAlertResponse>(`/api/mobile/alerts/${alertId}`, {
            device_id: deviceId,
        });
    } catch (error) {
        console.error('[TaoAPI] Error deleting mobile alert:', error);
        return {
            success: false,
            message: error instanceof Error ? error.message : 'Failed to delete alert',
        };
    }
}

// ----------------
// FEEDBACK
// ----------------

/**
 * Submits feedback for an assistant response
 */
export async function submitFeedback(feedbackData: {
    timestamp: string;
    walletAddress: string;
    userQuery: string;
    response: string;
    toolsUsed: string[] | null;
    paramsUsed: object[] | null;
    modelUsed: string;
    feedback: string;
}): Promise<{ success: boolean; message: string }> {
    try {
        const data = await put<{ success: boolean; message: string }>(
            '/api/beta/mcp/feedback',
            feedbackData,
            await mcpAuth(feedbackData.walletAddress)
        );
        return {
            success: true,
            message: data.message || 'Feedback submitted successfully',
        };
    } catch (error) {
        console.error('[TaoAPI] Error submitting feedback:', error);
        return {
            success: false,
            message: error instanceof Error ? error.message : 'Failed to submit feedback',
        };
    }
}

// ----------------
// TWAP ORDERS
// ----------------

// ----------------
// TRANSACTION ERRORS
// ----------------

// ----------------
// BLOCKCHAIN APIs
// ----------------

/**
 * Fetches validator identities
 */
export async function fetchValidatorIdentities(): Promise<ValidatorIdentity[]> {
    try {
        return await get<ValidatorIdentity[]>('/api/beta/validator_identities');
    } catch (error) {
        console.error('[TaoAPI] Error fetching validator identities:', error);
        throw error;
    }
}

/**
 * The latest APY observation of every validator of one subnet (netuid 0 is Root).
 *
 * `latest=true` deduplicates per hotkey on the server, before the count and the page, so
 * one page holds the whole subnet: the widest subnet observed had 73 validators against a
 * limit of 1000. Each row carries the time it was observed at, which is what tells a
 * current reading from one the validator stopped earning days ago.
 */
export async function fetchLatestValidatorApy(netuid: number): Promise<ValidatorApyObservation[]> {
    try {
        const response = await get<ValidatorApyObservationResponse>('/api/v1/apy/alpha', {
            netuid,
            latest: true,
            page_size: 1000,
        });
        return response.data;
    } catch (error) {
        console.error('[TaoAPI] Error fetching validator APY:', error);
        throw error;
    }
}

/**
 * Fetches estimated Root APY data points (extrapolated from the past hour).
 * Uses /apy/root: the newer /estimated-root-apy route 404s on production.
 */
export async function fetchEstimatedRootApy(params?: {
    page_size?: number;
}): Promise<EstimatedRootApyPoint[]> {
    try {
        const response = await get<EstimatedRootApyResponse>('/api/beta/apy/root', params);
        return response.data;
    } catch (error) {
        console.error('[TaoAPI] Error fetching estimated root APY:', error);
        throw error;
    }
}

/**
 * SubtensorModule pallet errors (enum order). Cached for a long TTL on the API.
 */
export async function fetchSubtensorErrors(): Promise<SubtensorErrorEntry[]> {
    try {
        return await get<SubtensorErrorEntry[]>('/api/beta/chain/subtensor-errors');
    } catch (error) {
        console.error('[TaoAPI] Error fetching subtensor errors:', error);
        return [];
    }
}

// ----------------
// NETWORK GRAPH
// ----------------

// ----------------
// MCP (Model Context Protocol) APIs
// ----------------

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

/**
 * Handles MCP API errors with proper formatting
 *
 * @private
 * @param {Error} error - The error to handle
 * @param {string} operation - The operation that failed
 * @returns {MCPApiResponse} - Formatted error response
 */
function handleMCPError(error: unknown, operation: string): MCPApiResponse {
    if (error instanceof NetworkCapabilityUnavailableError) throw error;
    console.error(`[MCP Service] Error in ${operation}:`, error);

    return {
        success: false,
        error: {
            code: 'MCP_ERROR',
            message: error instanceof Error ? error.message : `Unknown error in ${operation}`,
            details: { operation },
        },
    };
}

/**
 * Sends a chat message to the MCP server
 *
 * @param {MCPChatRequest} request - The chat request
 * @returns {Promise<MCPApiResponse<MCPChatResponse>>} - Promise resolving to chat response
 */
// A full non-streamed answer can take a while, but never unbounded: the axios cap
// does not cover this bare fetch.
const MCP_QUERY_TIMEOUT_MS = 90_000;

export async function sendMCPMessage(
    request: MCPChatRequest
): Promise<MCPApiResponse<MCPChatResponse>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MCP_QUERY_TIMEOUT_MS);
    try {
        const response = await fetch(buildMCPUrl('/api/query'), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(request),
            signal: controller.signal,
        });

        if (!response.ok) {
            throw new Error(`MCP server error: ${response.status} ${response.statusText}`);
        }

        const data = await response.json();

        return {
            success: true,
            data: {
                response: data.response || 'No response received',
                conversation_id: request.user_id || 'default',
                tools_used: data.tools_used || [],
                params_used: data.params_used || [],
                model_used: data.model_used || 'unknown',
                transaction_data: data.transaction_data || null,
            },
        };
    } catch (error) {
        return handleMCPError(error, 'sendMCPMessage');
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Sends a chat message and returns a formatted response (sync /api/query fallback)
 *
 * @param {string} userId - The user ID
 * @param {string} message - The message content
 * @param {Partial<MCPChatRequest>} [opts] - Optional session_id, auth_token, initial_context, client_context
 * @returns {Promise<MCPApiResponse<MCPMessage>>} - Promise resolving to assistant message
 */
export async function sendChatMessage(
    userId: string,
    message: string,
    opts?: Partial<MCPChatRequest>
): Promise<MCPApiResponse<MCPMessage>> {
    try {
        const request: MCPChatRequest = {
            query: message,
            user_id: userId,
            ...opts,
        };

        const result = await sendMCPMessage(request);

        if (!result.success || !result.data) {
            return {
                success: false,
                error: result.error || {
                    code: 'MCP_ERROR',
                    message: 'Failed to send message to MCP server',
                },
            };
        }

        const assistantMessage: MCPMessage = {
            id: generateMessageId(),
            role: 'assistant',
            content: result.data.response,
            timestamp: new Date(),
            metadata: {
                toolsUsed: result.data.tools_used ?? undefined,
                paramsUsed:
                    result.data.params_used?.map(param => JSON.parse(JSON.stringify(param))) ??
                    undefined,
                modelUsed: result.data.model_used,
                transaction_data: result.data.transaction_data,
            },
        };

        return {
            success: true,
            data: assistantMessage,
        };
    } catch (error) {
        return handleMCPError(error, 'sendChatMessage');
    }
}

// ----------------
// MCP SESSION MANAGEMENT APIs
// ----------------

/**
 * The Authorization header for one MCP call: the Savant token, and only when it was
 * issued to the very address this call acts for. No token for that address — no
 * request: an MCP call without its own auth would 401 and (by design) sign that
 * token's owner out, so refusing early is the safe failure.
 *
 * `capturedToken` is for writes that outlive the single token slot: a turn's save
 * carries the token captured when the question was asked, so another account signing
 * in mid-answer cannot strand the asker's turn. It is honored only if it was issued
 * to this very address; anything else falls back to the slot.
 */
async function mcpAuth(
    address: string,
    capturedToken?: string | null
): Promise<{ headers: { Authorization: string } }> {
    if (capturedToken && getAddressFromToken(capturedToken) === address) {
        return { headers: { Authorization: `Bearer ${capturedToken}` } };
    }
    const token = await getAuthTokenForAddress(address);
    if (!token) throw new Error('Not signed in to Savant for this account');
    return { headers: { Authorization: `Bearer ${token}` } };
}

/**
 * Fetches MCP chat sessions for the authenticated user
 * Uses JWT authentication - wallet address is extracted from the token by the backend
 *
 * @returns {Promise<MCPSession[]>} - Promise resolving to array of chat sessions
 */
export async function fetchMCPSessions(address: string): Promise<MCPSession[]> {
    try {
        const response = await get<MCPSessionsResponse>(
            '/api/beta/mcp/sessions',
            undefined,
            await mcpAuth(address)
        );
        return response.sessions || [];
    } catch (error) {
        console.error('[TaoAPI] Error fetching MCP sessions:', error);
        throw error;
    }
}

/**
 * Fetches messages for a specific MCP session
 * Uses JWT authentication - wallet address is extracted from the token by the backend
 *
 * @param {Object} params - Parameters for the request
 * @param {string} params.session_id - The session ID to fetch messages for
 * @returns {Promise<MCPMessageAPI[]>} - Promise resolving to array of messages
 */
export async function fetchMCPSessionMessages(params: {
    session_id: string;
    address: string;
}): Promise<MCPMessagesResponse> {
    try {
        return await get<MCPMessagesResponse>(
            `/api/beta/mcp/sessions/${params.session_id}/messages`,
            undefined,
            await mcpAuth(params.address)
        );
    } catch (error) {
        console.error('[TaoAPI] Error fetching MCP session messages:', error);
        throw error;
    }
}

/**
 * Creates a new MCP chat session for an authenticated wallet user
 * Uses JWT authentication - wallet address is extracted from the token by the backend
 *
 * @param {Object} params - Parameters for the request
 * @param {string} params.wallet_address - The wallet address of the authenticated user
 * @param {string} params.user_query - The user query that prompted the session creation
 * @param {Object} [params.session_memory] - Optional session memory to include on creation
 * @returns {Promise<MCPSessionCreateResponse>} - Promise resolving to the created session
 */
export async function createMCPSession(
    params: {
        wallet_address: string;
        user_query: string;
        session_memory?: SessionMemoryAPI;
    },
    capturedToken?: string | null
): Promise<MCPSessionCreateResponse> {
    try {
        return await post<MCPSessionCreateResponse>(
            '/api/beta/mcp/sessions/create',
            {
                wallet_address: params.wallet_address,
                user_query: params.user_query,
                session_memory: params.session_memory,
            },
            await mcpAuth(params.wallet_address, capturedToken)
        );
    } catch (error) {
        console.error('[TaoAPI] Error creating MCP session:', error);
        throw new Error(error instanceof Error ? error.message : 'Failed to create MCP session');
    }
}

/**
 * Saves a message to an MCP session
 * Uses JWT authentication - wallet address is extracted from the token by the backend
 *
 * @param {Object} params - Parameters for the request
 * @param {string} params.session_id - The session ID to save the message to
 * @param {string} params.wallet_address - The wallet address of the authenticated user
 * @param {string} params.content - The message content
 * @param {'user' | 'assistant'} params.role - The role of the message sender
 * @param {string} [params.model_used] - Optional model used for assistant messages
 * @param {string[]} [params.tools_used] - Optional tools used for assistant messages
 * @param {object[]} [params.params_used] - Optional parameters used for assistant messages
 * @returns {Promise<MCPMessageCreateResponse>} - Promise resolving to the saved message
 */
export async function saveMCPSessionMessage(
    params: {
        session_id: string;
        wallet_address: string;
        content: string;
        role: 'user' | 'assistant';
        model_used?: string;
        tools_used?: string[];
        params_used?: object[];
    },
    capturedToken?: string | null
): Promise<MCPMessageCreateResponse> {
    try {
        return await post<MCPMessageCreateResponse>(
            `/api/beta/mcp/sessions/${params.session_id}/message`,
            {
                wallet_address: params.wallet_address,
                content: params.content,
                role: params.role,
                model_used: params.model_used || '',
                tools_used: params.tools_used || [],
                params_used: params.params_used || [],
            },
            await mcpAuth(params.wallet_address, capturedToken)
        );
    } catch (error) {
        console.error('[TaoAPI] Error saving MCP session message:', error);
        throw new Error(
            error instanceof Error ? error.message : 'Failed to save MCP session message'
        );
    }
}

/**
 * Deletes an MCP session and its messages
 * Uses JWT authentication - wallet address is extracted from the token by the backend
 *
 * @param {Object} params - Parameters for the request
 * @param {string} params.session_id - The session ID to delete
 * @returns {Promise<{success: boolean, message: string}>} - Promise resolving to deletion result
 */
export async function deleteMCPSession(params: {
    session_id: string;
    address: string;
}): Promise<{ success: boolean; message: string }> {
    try {
        return await del<{ success: boolean; message: string }>(
            `/api/beta/mcp/sessions/${params.session_id}`,
            undefined,
            await mcpAuth(params.address)
        );
    } catch (error) {
        console.error('[TaoAPI] Error deleting MCP session:', error);
        throw new Error(error instanceof Error ? error.message : 'Failed to delete MCP session');
    }
}

/**
 * Creates a shareable link for an MCP session
 * Uses JWT authentication - wallet address is extracted from the token by the backend
 *
 * @param {Object} params - Parameters for the request
 * @param {string} params.session_id - The session ID to create a share link for
 * @returns {Promise<{share_id: string, share_url: string}>} - Promise resolving to share link details
 */
export async function createShareLink(params: {
    session_id: string;
    address: string;
}): Promise<{ share_id: string; share_url: string }> {
    try {
        return await post<{ share_id: string; share_url: string }>(
            `/api/beta/mcp/sessions/${params.session_id}/share`,
            {},
            await mcpAuth(params.address)
        );
    } catch (error) {
        console.error('[TaoAPI] Error creating share link:', error);
        throw new Error(error instanceof Error ? error.message : 'Failed to create share link');
    }
}
