/**
 * API Type Definitions
 *
 * Core types for TAO API responses and requests.
 * Mirrors the frontend type definitions for consistency.
 */

// ----------------
// CORE TYPES
// ----------------

export interface ChartDataPoint {
    timestamp: string;
    value: number;
    [key: string]: string | number | boolean | null | undefined;
}

export interface PaginatedResponse<T> {
    data: T[];
    page: number;
    page_size: number;
    total_pages: number;
    total_count: number;
}

// ----------------
// TAO METRICS
// ----------------

export interface TaoMetrics {
    timestamp: string;
    price: number;
    market_cap: number;
    max_supply: number;
    circulating_supply: number;
    total_supply: number;
    volume_24h: number;
    volume_change_24h: number;
    percent_change_24h: number;
    fdv: number;
    max_block_number: number;
}

export interface HistoricalTaoUsdPrice {
    time_window_unix_ms: number;
    low: number;
    high: number;
    open: number;
    close: number;
    volume: number;
}

export interface FearGreedIndex {
    timestamp: string;
    sum_of_prices: number;
    market_momentum: number;
    volatility: number;
    buying_pressure: number;
    capital_flow: number;
    market_strength: number;
    rsi: number;
    fear_greed_index: number;
    sentiment: string;
}

export interface HistoricalPriceDataPoint {
    timestamp: string;
    price: number;
}

export interface HistoricalPriceResponse {
    data: HistoricalPriceDataPoint[];
    total: number;
    page: number;
    page_size: number;
    next_page: number | null;
}

export interface MacroAnalyticsDataPoint {
    timestamp: string;
    sum_price: number;
    average_price: number;
    cumsum_tao_emission: number;
    sum_tao_in: number;
    pct_relative: number;
    total_trading_volume_tao: number;
    root_tao: number;
    sum_tao_in_pct: number;
    root_tao_pct: number;
    other_pct: number;
}

export interface MacroAnalyticsResponse {
    data: MacroAnalyticsDataPoint[];
    total: number;
    page: number;
    page_size: number;
    next_page: number | null;
}

/** The validator baskets taken together at one hour: what they hold, in TAO. */
export interface BasketStatsPoint {
    timestamp: string;
    total_nav_tao: number;
    total_deposited_tao: number;
    total_redeemed_tao: number;
    total_root_tao: number;
    num_funds: number;
}

// ----------------
// SUBNET TYPES
// ----------------

export interface SubnetScreenerItem {
    netuid: number;
    subnet_name: string;
    price: number;
    alpha_in: number;
    alpha_out: number;
    tao_in: number;
    alpha_circ: number;
    market_cap_tao: number;
    fdv_tao: number;
    emission_pct: number;
    alpha_emitted_pct: number;
    buy_volume_tao_1d: number;
    sell_volume_tao_1d: number;
    total_volume_tao_1d: number;
    price_1h_pct_change: number;
    price_1d_pct_change: number;
    price_7d_pct_change: number;
    price_1m_pct_change: number;
    buy_volume_pct_change: number;
    sell_volume_pct_change: number;
    total_volume_pct_change: number;
    root_prop: number;
    alpha_prop: number;
    net_volume_tao_1h: number;
    net_volume_tao_24h: number;
    net_volume_tao_7d: number;
    realized_pnl_tao: number;
    unrealized_pnl_tao: number;
    ath_60d: number;
    atl_60d: number;
    gini_coeff_top_100: number;
    hhi: number;
    github_repo: string;
    subnet_contact: string;
    subnet_url: string;
    subnet_website: string;
    discord: string;
    additional: string;
    owner_coldkey: string;
    owner_hotkey: string;
    symbol: string;
}

export interface SubnetAboutTeamMember {
    name: string;
    description: string;
    twitter?: string;
    linkedin?: string;
}

export interface SubnetAboutReadMore {
    title: string;
    subtitle: string;
    url: string;
}

export interface SubnetAboutBenchmark {
    benchmark_description: string;
    benchmark_url?: string;
    benchmark_button_text?: string;
    benchmark_subtext?: string;
}

export interface SubnetAboutData {
    netuid: number;
    title: string;
    subtitle: string;
    problem: string;
    solution: string;
    validators: string;
    miners: string;
    future: string[];
    benchmark?: SubnetAboutBenchmark;
    team: SubnetAboutTeamMember[];
    read_more: SubnetAboutReadMore[];
}

export interface SubnetAboutSummary {
    netuid: number;
    title: string;
    subtitle: string;
}

export interface SubnetHolders {
    coldkey: string;
    total_alpha_stake: number;
    pct: number;
    total_tao_stake: number;
    total_usd_stake: number;
    identity: string;
    realized_pnl_tao: number;
    unrealized_pnl_tao: number;
    net_volume_tao_1h: number;
    net_volume_tao_24h: number;
    net_volume_tao_7d: number;
    net_volume_tao_1m: number;
    net_volume_tao_3m: number;
}

export interface SubnetTransaction {
    timestamp: string;
    netuid: number;
    price: number;
    event_id: string;
    coldkey: string;
    hotkey: string;
    amount_in: number;
    amount_out: number;
    extrinsics: string;
}

export interface SubnetTransactionsResponse {
    data: SubnetTransaction[];
    total: number;
    page: number;
    page_size: number;
    next_page: number | null;
}

export interface UserTransfer {
    timestamp: string;
    block: number;
    extrinsic_idx: number;
    transfer_from: string;
    transfer_to: string;
    amount: number;
}

export interface UserTransfersResponse {
    data: UserTransfer[];
    total: number;
    page: number;
    page_size: number;
    next_page: number | null;
}

// ----------------
// PORTFOLIO TYPES
// ----------------

export interface StakeInfo {
    netuid: number;
    subnet_name: string;
    stake: number;
    stake_usd: number;
    percentage: number;
}

export interface HistoricalStakeInfo {
    timestamp: string;
    netuid: number;
    stake: number;
    value_tao: number;
    value_usd: number;
}

// ----------------
// PRICE SUSTAINABILITY
// ----------------

/** tao_needed = TAO required to sustain the subnet's price (see web PriceSustainabilityChart). */
export interface PriceSustainabilityItem {
    netuid: number;
    tao_needed: number;
    [key: string]: string | number | boolean | null | undefined;
}

export interface PriceSustainabilityResponse {
    data: PriceSustainabilityItem[];
}

// ----------------
// ALERTS
// ----------------

// Mobile Alerts Types
export type MobileAlertMetric =
    'price' | 'total_volume_pct_change' | 'price_1h_pct_change' | 'price_1d_pct_change';

export type MobileAlertCondition = 'above' | 'below';
export interface MobileAlert {
    id: string;
    device_id: string;
    netuid: number;
    metric: MobileAlertMetric;
    condition: MobileAlertCondition;
    target_value: number;
    is_enabled: boolean;
}

export type MobilePlatform = 'ios' | 'android';

export interface RegisterDeviceRequest {
    device_id: string;
    expo_push_token: string;
    platform: MobilePlatform;
    app_version?: string;
}

export interface RegisterDeviceResponse {
    success: boolean;
    message: string;
}

export interface CreateMobileAlertRequest {
    id: string;
    device_id: string;
    netuid: number;
    metric: MobileAlertMetric;
    condition: MobileAlertCondition;
    target_value: number;
}

export interface UpdateMobileAlertRequest {
    is_enabled?: boolean;
    target_value?: number;
    condition?: MobileAlertCondition;
}

export interface MobileAlertResponse {
    success: boolean;
    message: string;
    alert?: MobileAlert;
}

export interface MobileAlertsListResponse {
    success: boolean;
    alerts: MobileAlert[];
}

// ----------------
// TWAP ORDERS
// ----------------

// ----------------
// BLOCKCHAIN TYPES
// ----------------

/**
 * One UID of a subnet's metagraph, as `/analytics/subnets/metagraph/{netuid}` returns it.
 *
 * Only the fields this app reads are named; the rest of the row arrives through the index
 * signature. On Root (netuid 0) `alpha_stake` is the hotkey's TAO stake — the chain's own
 * `TotalHotkeyAlpha(hotkey, 0)` — while `tao_stake` carries it already multiplied by the
 * TAO weight, which is a consensus figure and not what a staker holds.
 */
export interface MetagraphItem {
    block_number: number;
    netuid: number;
    uid: number;
    hotkey: string;
    alpha_stake: number;
    [key: string]: string | number | boolean | null | undefined;
}

export interface ValidatorIdentity {
    hotkey: string;
    name: string;
    /** The logo the validator set on chain. '' when it set none; the backend keeps only https URLs. */
    image?: string;
    description?: string;
    website?: string;
    [key: string]: string | number | boolean | null | undefined;
}

export interface Extrinsic {
    block_number: number;
    extrinsic_idx: number;
    timestamp: string;
    method: string;
    section: string;
    args: Record<string, unknown>;
    success: boolean;
    signer?: string;
    [key: string]: unknown;
}

// ----------------
// NETWORK GRAPH
// ----------------

/**
 * One APY observation of one validator, as `/api/v1/apy/alpha` returns it.
 *
 * `alpha_apy` is a percentage (6.9 means 6.9%) and is null when it could not be
 * calculated — a real 0% is 0. On Root (netuid 0) "alpha" is TAO: `nominated_stake` is the
 * validator's root stake and `alpha_dividends_per_hotkey` the TAO it pays its stakers per
 * day. `vtrust` is a constant 0 there, so no screen may show it for Root.
 */
export interface ValidatorApyObservation {
    timestamp: string;
    netuid: number;
    hotkey: string;
    validator_name: string;
    alpha_apy: number | null;
    vtrust: number;
    alpha_dividends_per_hotkey: number;
    alpha_stake: number;
    nominated_stake: number;
    [key: string]: string | number | boolean | null | undefined;
}

export interface ValidatorApyObservationResponse {
    data: ValidatorApyObservation[];
    total: number;
    page: number;
    page_size: number;
    next_page: number | null;
}

export interface EstimatedRootApyPoint {
    timestamp: string;
    root_emission: number;
    est_apy: number;
}

/** Response of /api/beta/estimated-root-apy (its pagination shape differs from PaginatedResponse). */
export interface EstimatedRootApyResponse {
    data: EstimatedRootApyPoint[];
    total: number;
    page: number;
    page_size: number;
    next_page: number | null;
}

// ----------------
// API ERROR
// ----------------

export interface ApiError {
    message: string;
    code?: string;
    status?: number;
}

// ----------------
// MCP (Model Context Protocol) TYPES
// ----------------

/**
 * MCP Session data from API (for session history)
 */
export interface MCPSession {
    session_id: string;
    wallet_address: string;
    session_title: string;
    created_at: string;
    updated_at: string;
}

/**
 * MCP Message data from API (for session history)
 * Note: This is different from MCPMessage which is used for the chat interface
 */
export interface MCPMessageAPI {
    message_id: string;
    session_id: string;
    role: 'user' | 'assistant';
    content: string;
    timestamp: string;
    model_used: string;
    tools_used: string[] | null;
    params_used: JSON[] | null;
}

/**
 * MCP Session creation response from API
 */
export interface MCPSessionCreateResponse {
    session_id: string;
    wallet_address: string;
    session_title: string;
    created_at: string;
    updated_at: string;
}

/**
 * MCP Message creation response from API
 */
export interface MCPMessageCreateResponse {
    message_id: string;
    role: 'user' | 'assistant';
    content: string;
    timestamp: string;
    sequence_number: number;
    model_used?: string;
    tools_used?: string[];
    user_feedback?: string;
}

/**
 * MCP Messages list response from API
 */
export interface MCPMessagesResponse {
    messages: MCPMessageAPI[];
    session_memory?: SessionMemoryAPI;
}

export interface SessionMemoryEntities {
    coldkeys?: string[];
    netuids?: number[];
}

export interface SessionMemorySummary {
    user_intent?: string;
    turn_summaries?: string[]; // One sentence per turn summarizing what happened
}

export interface SessionMemoryAPI {
    entities?: SessionMemoryEntities;
    summary?: SessionMemorySummary;
    turn_count?: number;
    last_summary_turn?: number;
}

/**
 * MCP Sessions list response from API
 */
export interface MCPSessionsResponse {
    sessions: MCPSession[];
    total_count: number;
}

// ----------------
// MCP CHAT TYPES
// ----------------

/**
 * MCP Message used in chat interface
 */
export interface MCPMessage {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    timestamp: Date;
    isStreaming?: boolean;
    isComplete?: boolean;
    metadata?: {
        toolsUsed?: string[];
        paramsUsed?: JSON[];
        modelUsed?: string;
        processingTime?: number;
        error?: string;
        transaction_data?: any;
        transactionHash?: string;
        transactionStatus?: 'pending' | 'success' | 'failed';
        /** Snapshot from MCP stream `session_memory` for the next request’s `initial_context`. */
        sessionMemory?: SessionMemoryAPI;
    };
}

/**
 * MCP Chat Request
 */
export interface MCPChatRequest {
    query: string;
    user_id?: string;
    session_id?: string;
    auth_token?: string;
    initial_context?: {
        messages?: { role: string; content: string }[];
        session_memory?: SessionMemoryAPI;
    };
    /** Which surface is asking; shapes only how the server words the answer. */
    client_context?: 'mobile' | 'extension' | 'web' | 'api';
}

/**
 * MCP Chat Response
 */
export interface MCPChatResponse {
    response: string;
    conversation_id: string;
    tools_used?: string[];
    params_used?: object[];
    model_used?: string;
    processing_time_ms?: number;
    error?: string;
    transaction_data?: any;
}

// ----------------
// MCP TOOL TYPES
// ----------------

// ----------------
// MCP HEALTH TYPES
// ----------------

// ----------------
// MCP ERROR TYPES
// ----------------

export interface MCPError {
    code: string;
    message: string;
    details?: Record<string, any>;
}

export interface MCPApiResponse<T = any> {
    success: boolean;
    data?: T;
    error?: MCPError;
}

// ----------------
// SPARKLINE TYPES
// ----------------

export interface SparklineDataPoint {
    timestamp: number;
    price: number;
}

export interface SubnetSparkline {
    netuid: number;
    data: SparklineDataPoint[];
}

export interface SubnetSparklinesResponse {
    sparklines: SubnetSparkline[];
}

/** SubtensorModule pallet error row (matches raw.subtensor_errors). */
export interface SubtensorErrorEntry {
    index: number;
    error: string;
    description: string;
}
