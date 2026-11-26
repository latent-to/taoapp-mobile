/**
 * This app as the wallet of sites that connect to it over WalletConnect.
 *
 * The service owns the client's wallet-side events and keeps one queue of what sites are
 * asking: a connection to approve, a transaction or a message to sign. The screen
 * (`DappRequestHost`) takes them one at a time, in order, and answers through here.
 *
 * Requests a site cannot have answered on this network — another chain, a network without
 * `dappConnect` — are refused here, without a screen.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getSdkError } from '@walletconnect/utils';
import type SignClient from '@walletconnect/sign-client';
import { sessionsEndedByCustomGenesis } from '@/src/backendless/site-sessions';
import type { TaoNetworkProfile } from '@/src/config/tao-network';
import { assertActiveNetworkCapability, getActiveNetworkScope } from '@/src/lib/network-boundaries';
import {
    getSignClient,
    isWalletRoleSession,
    walletRoleSessions,
    type WalletConnectPeerMetadata,
    type WalletConnectSessionLike,
} from './sign-client';
import {
    METHOD_NOT_FOUND,
    POLKADOT_NAMESPACE,
    SUPPORTED_EVENTS,
    SUPPORTED_METHODS,
    ACCOUNT_NAMES_EVENT,
    ACCOUNT_NAMES_PROPERTY,
    accountNamesJson,
    accountNamesProperty,
    caip10,
    evaluateProposal,
    type PROPOSAL_REFUSAL_ERRORS,
    normalizePeerMetadata,
    pairingTopicOf,
    sessionAddresses,
    type DappRpcError,
} from './dapp-protocol';
import { isSameAccount } from '@/src/lib/address-format';
import {
    answerKey,
    walletRole,
    wireWalletRoleEvents,
    type DappWalletState,
    type JsonRpcAnswer,
} from './wallet-role-runtime';

/** Set while at least one site is connected, so a cold start knows to listen again. */
const CONNECTED_FLAG_KEY = '@taoapp:dapp-wallet-connected-v1';
/** What Verify said about each connected site when it was approved: `{ [topic]: DappVerify }`. */
const SESSION_VERIFY_KEY = '@taoapp:dapp-session-verify-v1';

export interface DappVerify {
    validation: 'VALID' | 'INVALID' | 'UNKNOWN';
    isScam: boolean;
    origin: string | null;
}

export interface DappProposalItem {
    kind: 'proposal';
    id: number;
    peer: WalletConnectPeerMetadata;
    verify: DappVerify;
    /** The pairing the proposal came through, when the SDK says. */
    pairingTopic: string | null;
    requiredNamespaces: Record<string, { chains?: string[]; methods?: string[] }>;
    optionalNamespaces: Record<string, { chains?: string[]; methods?: string[] }>;
}

export interface DappRequestItem {
    kind: 'request';
    id: number;
    topic: string;
    chainId: string;
    method: string;
    params: unknown;
    peer: WalletConnectPeerMetadata;
    verify: DappVerify;
    /** When the site stops waiting for the answer, in seconds since the epoch; null if unsaid. */
    expiryTimestamp: number | null;
}

export type DappQueueItem = DappProposalItem | DappRequestItem;

export interface DappSessionView {
    topic: string;
    peer: WalletConnectPeerMetadata;
    /** What Verify said when the site was connected; UNKNOWN for a session without a record. */
    verify: DappVerify;
    addresses: string[];
    chains: string[];
    /** Seconds since the epoch. */
    expiry: number;
}

function setState(next: Partial<DappWalletState>): void {
    walletRole.state = { ...walletRole.state, ...next };
    for (const listener of walletRole.listeners) listener();
}

export function subscribeDappWallet(listener: () => void): () => void {
    walletRole.listeners.add(listener);
    return () => walletRole.listeners.delete(listener);
}

export function getDappWalletState(): DappWalletState {
    return walletRole.state;
}

/** Whether the site client's sessions have been read: before, none is not zero. */
export function areDappSessionsRead(): boolean {
    return walletRole.sessionsRead;
}

function readVerify(context: unknown): DappVerify {
    const verified = (context as { verified?: Record<string, unknown> } | undefined)?.verified;
    const validation = verified?.validation;
    return {
        validation:
            validation === 'VALID' || validation === 'INVALID' ? validation : ('UNKNOWN' as const),
        isScam: verified?.isScam === true,
        origin: typeof verified?.origin === 'string' ? verified.origin : null,
    };
}

const UNKNOWN_VERIFY: DappVerify = { validation: 'UNKNOWN', isScam: false, origin: null };

/** A stored Verify record, or null when it is not one. */
function readStoredVerify(value: unknown): DappVerify | null {
    if (value === null || typeof value !== 'object') return null;
    const record = value as Record<string, unknown>;
    const { validation, origin } = record;
    if (validation !== 'VALID' && validation !== 'INVALID' && validation !== 'UNKNOWN') return null;
    if (origin !== undefined && origin !== null && typeof origin !== 'string') return null;
    return { validation, isScam: record.isScam === true, origin: origin ?? null };
}

/** The sessions' Verify records, read from storage once. */
async function loadSessionVerify(): Promise<Map<string, DappVerify>> {
    if (walletRole.sessionVerify) return walletRole.sessionVerify;
    const read = new Map<string, DappVerify>();
    try {
        const raw = await AsyncStorage.getItem(SESSION_VERIFY_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const [topic, value] of Object.entries(parsed)) {
                const verify = readStoredVerify(value);
                if (verify) read.set(topic, verify);
            }
        }
    } catch {
        // Unreadable: every site reads as unconfirmed, which is what nothing known means.
    }
    walletRole.sessionVerify ??= read;
    return walletRole.sessionVerify;
}

function persistSessionVerify(): void {
    const records = walletRole.sessionVerify;
    if (!records) return;
    void (
        records.size > 0
            ? AsyncStorage.setItem(SESSION_VERIFY_KEY, JSON.stringify(Object.fromEntries(records)))
            : AsyncStorage.removeItem(SESSION_VERIFY_KEY)
    ).catch(() => undefined);
}

function toSessionView(session: WalletConnectSessionLike): DappSessionView {
    const namespace = session.namespaces?.[POLKADOT_NAMESPACE];
    const chains = namespace?.chains ?? [];
    return {
        topic: session.topic,
        peer: normalizePeerMetadata(session.peer?.metadata),
        verify: walletRole.sessionVerify?.get(session.topic) ?? UNKNOWN_VERIFY,
        chains,
        addresses: chains.flatMap(chain => sessionAddresses(namespace?.accounts, chain)),
        expiry: session.expiry,
    };
}

function setConnectedFlag(connected: boolean): void {
    void (
        connected
            ? AsyncStorage.setItem(CONNECTED_FLAG_KEY, '1')
            : AsyncStorage.removeItem(CONNECTED_FLAG_KEY)
    ).catch(() => undefined);
}

function walletSessionsOf(client: SignClient): WalletConnectSessionLike[] {
    return walletRoleSessions(client.session.getAll() as unknown as WalletConnectSessionLike[]);
}

function refreshSessions(client: SignClient): void {
    const sessions = walletSessionsOf(client);
    // A session that ended — disconnected here, by the site, or expired — takes its record.
    const records = walletRole.sessionVerify;
    if (records) {
        const live = new Set(sessions.map(session => session.topic));
        const ended = [...records.keys()].filter(topic => !live.has(topic));
        for (const topic of ended) records.delete(topic);
        if (ended.length > 0) persistSessionVerify();
    }
    // A session that ended takes its waiting requests: the SDK drops them without a word.
    const live = new Set(sessions.map(session => session.topic));
    const queue = walletRole.state.queue.filter(
        item => item.kind !== 'request' || live.has(item.topic)
    );
    walletRole.sessionsRead = true;
    setState({
        sessions: sessions.map(toSessionView),
        ...(queue.length === walletRole.state.queue.length ? {} : { queue }),
    });
    setConnectedFlag(sessions.length > 0);
}

/**
 * Whether two queue entries are the same item. A proposal id is the client's own; a request
 * id is the site's, unique only within its session, so a request is its session and its id.
 */
function sameItem(
    entry: DappQueueItem,
    kind: DappQueueItem['kind'],
    id: number,
    topic?: string
): boolean {
    if (entry.kind !== kind || entry.id !== id) return false;
    return entry.kind === 'proposal' || entry.topic === topic;
}

function enqueue(item: DappQueueItem): void {
    const { queue } = walletRole.state;
    const topic = item.kind === 'request' ? item.topic : undefined;
    if (queue.some(entry => sameItem(entry, item.kind, item.id, topic))) return;
    setState({ queue: [...queue, item] });
}

/** Takes an answered or vanished proposal off the queue. */
export function dropDappProposal(id: number): void {
    setState({ queue: walletRole.state.queue.filter(entry => !sameItem(entry, 'proposal', id)) });
}

/** Takes an answered or vanished request of one session off the queue. */
function dropDappRequest(topic: string, id: number): void {
    setState({
        queue: walletRole.state.queue.filter(entry => !sameItem(entry, 'request', id, topic)),
    });
}

function findWalletSession(client: SignClient, topic: string): WalletConnectSessionLike | null {
    try {
        const session = client.session.get(topic) as unknown as WalletConnectSessionLike;
        return session && isWalletRoleSession(session) ? session : null;
    } catch {
        return null;
    }
}

/**
 * Where an answer went: to the site; kept, to be sent when the relay is back or the request
 * returns; or nowhere, because the site no longer waits for it (expired, or the session ended).
 */
export type DappDelivery = 'delivered' | 'kept' | 'gone';

/**
 * Whether the site still waits for this request's answer: the SDK still holds it open. False
 * when the wallet has not started — nothing could be answered then.
 */
export async function dappRequestStillWaiting(item: DappRequestItem): Promise<boolean> {
    if (!walletRole.started) return false;
    try {
        return stillWaiting(await walletRole.started, item.topic, item.id);
    } catch {
        return false;
    }
}

/** Whether the SDK still holds the request open: the site is still waiting for its answer. */
function stillWaiting(client: SignClient, topic: string, id: number): boolean {
    if (!findWalletSession(client, topic)) return false;
    try {
        return client
            .getPendingSessionRequests()
            .some(pending => pending.id === id && pending.topic === topic);
    } catch {
        return false;
    }
}

/** Sends an answer; one that cannot be sent now is kept while the site still waits for it. */
async function deliver(
    client: SignClient,
    topic: string,
    response: JsonRpcAnswer
): Promise<DappDelivery> {
    const key = answerKey(topic, response.id);
    try {
        await client.respond({ topic, response } as never);
        walletRole.undelivered.delete(key);
        return 'delivered';
    } catch {
        if (!stillWaiting(client, topic, response.id)) {
            walletRole.undelivered.delete(key);
            return 'gone';
        }
        walletRole.undelivered.set(key, { topic, response });
        return 'kept';
    }
}

/** The relay is back: sends what was kept, and forgets what the sites stopped waiting for. */
function retryKeptAnswers(client: SignClient): void {
    for (const [key, kept] of [...walletRole.undelivered]) {
        if (!stillWaiting(client, kept.topic, kept.response.id)) {
            walletRole.undelivered.delete(key);
            continue;
        }
        void deliver(client, kept.topic, kept.response);
    }
}

/** Refuses a request without a screen: wrong chain, no capability here, or a method we lack. */
function refuseRequest(client: SignClient, topic: string, id: number, error: DappRpcError) {
    return deliver(client, topic, { id, jsonrpc: '2.0', error });
}

function admitRequest(
    client: SignClient,
    event: {
        id: number;
        topic: string;
        params: {
            request: { method: string; params: unknown; expiryTimestamp?: number };
            chainId: string;
        };
        verifyContext?: unknown;
    }
): void {
    const key = answerKey(event.topic, event.id);
    // Answered here and on its way: the SDK still lists it until the answer is sent.
    if (walletRole.answering.has(key)) return;
    // Being signed, or on screen as the network changed: its sheet answers it, whatever the
    // network in view (`readmitDappRequests`).
    if (walletRole.signing.has(key) || walletRole.leftToSheet === key) return;
    const kept = walletRole.undelivered.get(key);
    if (kept) {
        void deliver(client, kept.topic, kept.response);
        return;
    }
    const session = findWalletSession(client, event.topic);
    if (!session) {
        // Not a session where this app is the wallet: answer, so the SDK's queue moves on.
        void refuseRequest(client, event.topic, event.id, {
            code: METHOD_NOT_FOUND,
            message: 'This session does not sign',
        });
        return;
    }
    const { request, chainId } = event.params;
    if (!SUPPORTED_METHODS.includes(request.method)) {
        void refuseRequest(client, event.topic, event.id, {
            code: METHOD_NOT_FOUND,
            message: `${request.method} is not supported`,
        });
        return;
    }
    try {
        assertActiveNetworkCapability('dappConnect');
        if (getActiveNetworkScope().caip2 !== chainId) throw new Error('other chain');
    } catch {
        // Refused, it waits nowhere: one queued before is taken off the queue with its answer.
        dropDappRequest(event.topic, event.id);
        void refuseRequest(client, event.topic, event.id, {
            ...getSdkError('UNSUPPORTED_CHAINS'),
            message: 'TAOApp is on a different network. Switch networks in the app and retry.',
        });
        return;
    }
    enqueue({
        kind: 'request',
        id: event.id,
        topic: event.topic,
        chainId,
        method: request.method,
        params: request.params,
        peer: normalizePeerMetadata(session.peer?.metadata),
        verify: readVerify(event.verifyContext),
        expiryTimestamp:
            typeof request.expiryTimestamp === 'number' && Number.isFinite(request.expiryTimestamp)
                ? request.expiryTimestamp
                : null,
    });
}

function loadPendingRequests(client: SignClient): void {
    for (const pending of client.getPendingSessionRequests()) {
        admitRequest(client, {
            id: pending.id,
            topic: pending.topic,
            params: pending.params as never,
            verifyContext: pending.verifyContext,
        });
    }
}

/**
 * The request whose sheet is on screen, left to it when the network changes
 * (`readmitDappRequests`): the head of the queue, a request, the app unlocked and no other sheet
 * over it.
 */
export function requestLeftToSheet(
    head: DappQueueItem | undefined,
    screen: { readonly unlocked: boolean; readonly othersOpen: boolean }
): DappRequestItem | null {
    return head?.kind === 'request' && screen.unlocked && !screen.othersOpen ? head : null;
}

/**
 * The network changed: every request still waiting is admitted again on the network now in view
 * — one it cannot answer is refused (`UNSUPPORTED_CHAINS`) and taken off the queue at once, so
 * its site is not left waiting blind (2026-10-30). The request being signed, and the one
 * whose sheet is on screen, are left to their sheet — by this admission and every later one
 * (a return to the app included): it checks the network itself.
 */
export function readmitDappRequests(
    shown: { readonly topic: string; readonly id: number } | null
): void {
    walletRole.leftToSheet = shown ? answerKey(shown.topic, shown.id) : null;
    if (!walletRole.started) return;
    void walletRole.started.then(
        client => {
            for (const pending of client.getPendingSessionRequests()) {
                admitRequest(client, {
                    id: pending.id,
                    topic: pending.topic,
                    params: pending.params as never,
                    verifyContext: pending.verifyContext,
                });
            }
        },
        () => undefined
    );
}

async function reconnectRelay(client: SignClient): Promise<void> {
    const relayer = client.core?.relayer as
        { connected?: boolean; restartTransport?: () => Promise<void> } | undefined;
    if (relayer && !relayer.connected && typeof relayer.restartTransport === 'function') {
        try {
            await relayer.restartTransport();
        } catch {
            // Best effort: the SDK retries on its own.
        }
    }
}

walletRole.handlers = {
    proposal: (_client, event) =>
        enqueue({
            kind: 'proposal',
            id: event.id,
            peer: normalizePeerMetadata(event.params?.proposer?.metadata),
            verify: readVerify(event.verifyContext),
            pairingTopic:
                typeof event.params?.pairingTopic === 'string'
                    ? event.params.pairingTopic.toLowerCase()
                    : null,
            requiredNamespaces: event.params.requiredNamespaces ?? {},
            optionalNamespaces: event.params.optionalNamespaces ?? {},
        }),
    request: (client, event) => admitRequest(client, event),
    sessionsChanged: client => refreshSessions(client),
    proposalExpired: id => dropDappProposal(id),
    // The SDK names an expired request by its id alone; another site's request may share it,
    // so only what the SDK no longer holds open is let go.
    requestExpired: (client, id) => {
        for (const entry of walletRole.state.queue) {
            if (
                entry.kind === 'request' &&
                entry.id === id &&
                !stillWaiting(client, entry.topic, id)
            ) {
                dropDappRequest(entry.topic, id);
            }
        }
        for (const [key, kept] of [...walletRole.undelivered]) {
            if (kept.response.id === id && !stillWaiting(client, kept.topic, id)) {
                walletRole.undelivered.delete(key);
            }
        }
    },
    foreground: client => void reconnectRelay(client).then(() => loadPendingRequests(client)),
    relayConnected: client => retryKeptAnswers(client),
};

/** Starts listening as a wallet. Idempotent; the first caller's start is everyone's. */
export function startDappWallet(): Promise<SignClient> {
    if (!walletRole.started) {
        walletRole.started = getSignClient().then(
            async client => {
                await loadSessionVerify();
                wireWalletRoleEvents(client);
                refreshSessions(client);
                loadPendingRequests(client);
                return client;
            },
            error => {
                walletRole.started = null;
                throw error;
            }
        );
    }
    return walletRole.started;
}

/** At launch: listen again only if a site was connected when the app last ran. */
export async function resumeDappWalletIfConnected(): Promise<void> {
    try {
        if ((await AsyncStorage.getItem(CONNECTED_FLAG_KEY)) !== '1') return;
        await startDappWallet();
    } catch {
        // Reconnecting is retried the next time the user opens Connected sites or a link.
    }
}

/**
 * Ends the sessions a custom network's genesis leaves behind (`sessionsEndedByCustomGenesis`): a
 * node that came back with another genesis does not carry its sites over. Only once the wallet
 * listens — it is never started for this alone.
 */
export async function endSessionsOfReplacedGenesis(
    profile: Pick<TaoNetworkProfile, 'kind' | 'caip2'>
): Promise<void> {
    if (!walletRole.started) return;
    try {
        const client = await walletRole.started;
        const ended = sessionsEndedByCustomGenesis(
            profile,
            walletSessionsOf(client).map(session => ({
                topic: session.topic,
                chains: session.namespaces?.[POLKADOT_NAMESPACE]?.chains ?? [],
            }))
        );
        if (ended.length === 0) return;
        for (const topic of ended) {
            try {
                await client.disconnect({ topic, reason: getSdkError('USER_DISCONNECTED') });
            } catch {
                // Offline: it stays until the network changes again, its requests refused
                // as another chain's.
            }
            walletRole.namesSent.delete(topic);
        }
        refreshSessions(client);
    } catch {
        // The wallet did not start: there is no session to end.
    }
}

/** Pairs with a site from its `wc:` URI; its proposal arrives on the queue. */
export async function pairWithSite(uri: string, fromBrowser = false): Promise<void> {
    assertActiveNetworkCapability('dappConnect');
    const topic = pairingTopicOf(uri);
    if (fromBrowser && topic) walletRole.browserTopics.add(topic);
    const client = await startDappWallet();
    await client.pair({ uri });
}

export async function approveDappProposal(item: DappProposalItem, chosen: readonly DappSigner[]) {
    const client = await startDappWallet();
    assertActiveNetworkCapability('dappConnect');
    const { caip2 } = getActiveNetworkScope();
    const verdict = evaluateProposal(item, caip2);
    if (!verdict.ok) throw new Error(verdict.message);
    const accounts = [...chosen];
    if (accounts.length === 0) throw new Error('Choose at least one account.');
    const { topic, acknowledged } = await client.approve({
        id: item.id,
        namespaces: {
            [POLKADOT_NAMESPACE]: {
                chains: [caip2],
                methods: [...SUPPORTED_METHODS],
                events: [...SUPPORTED_EVENTS],
                accounts: accounts.map(({ address }) => caip10(caip2, address)),
            },
        },
        sessionProperties: accountNamesProperty(accounts),
    });
    walletRole.namesSent.set(topic, accountNamesJson(accounts));
    if (item.pairingTopic && walletRole.browserTopics.has(item.pairingTopic)) {
        walletRole.browserTopics.add(topic);
    }
    (await loadSessionVerify()).set(topic, item.verify);
    persistSessionVerify();
    dropDappProposal(item.id);
    // Known at once, so a cold start listens again even if the site never acknowledges.
    setConnectedFlag(true);
    refreshSessions(client);
    // The site is connected from here on: a missing or failed acknowledgement is not a failed
    // approval. The list follows whatever the SDK keeps once it settles.
    void acknowledged().then(
        () => refreshSessions(client),
        () => refreshSessions(client)
    );
}

export async function rejectDappProposal(
    item: DappProposalItem,
    reason:
        | 'USER_REJECTED'
        | 'UNSUPPORTED_ACCOUNTS'
        | (typeof PROPOSAL_REFUSAL_ERRORS)[keyof typeof PROPOSAL_REFUSAL_ERRORS] = 'USER_REJECTED'
): Promise<void> {
    dropDappProposal(item.id);
    try {
        const client = await startDappWallet();
        await client.reject({ id: item.id, reason: getSdkError(reason) });
    } catch {
        // An expired proposal needs no answer.
    }
}

/**
 * Takes a request off the queue while its answer is on the way: a foreground in between —
 * the one Face ID causes — reloads the SDK's pending requests, and this one is still among
 * them until the answer is sent. After that it is either gone or kept in `undelivered`.
 */
async function answerOnce<T>(item: DappRequestItem, send: () => Promise<T>): Promise<T> {
    const key = answerKey(item.topic, item.id);
    walletRole.answering.add(key);
    dropDappRequest(item.topic, item.id);
    try {
        return await send();
    } finally {
        walletRole.answering.delete(key);
    }
}

/**
 * One signing per request, whichever sheet asks. The host unmounts a sheet under App Lock or
 * behind another sheet and mounts a fresh one later, while the first one's Face ID may still
 * be answering. Returns the release, or null while the request is already being signed.
 */
export function claimSigning(item: DappRequestItem): (() => void) | null {
    const key = answerKey(item.topic, item.id);
    if (walletRole.signing.has(key)) return null;
    walletRole.signing.add(key);
    return () => walletRole.signing.delete(key);
}

/** Whether another sheet is signing this request: then it is not refused from here. */
export function isBeingSigned(item: DappRequestItem): boolean {
    return walletRole.signing.has(answerKey(item.topic, item.id));
}

/** Answers a request, and says where the answer went. */
export function respondDappRequest(item: DappRequestItem, result: unknown): Promise<DappDelivery> {
    return answerOnce(item, async () => {
        const client = await startDappWallet();
        return deliver(client, item.topic, { id: item.id, jsonrpc: '2.0', result });
    });
}

export function refuseDappRequest(
    item: DappRequestItem,
    error: DappRpcError = getSdkError('USER_REJECTED')
): Promise<void> {
    return answerOnce(item, async () => {
        try {
            const client = await startDappWallet();
            await refuseRequest(client, item.topic, item.id, error);
        } catch {
            // Nothing to answer.
        }
    });
}

/** Whether this proposal or request comes from a site open in a browser on this phone. */
export function fromBrowserOnThisPhone(item: DappQueueItem): boolean {
    const topic = item.kind === 'proposal' ? item.pairingTopic : item.topic;
    return topic !== null && walletRole.browserTopics.has(topic);
}

/**
 * The accounts a request's session may sign for now — read when the request is shown, not
 * when it arrived, so an account taken off the site in between is no longer one. A session
 * here is for one chain: `approveDappProposal` grants the one the app is on.
 */
export function liveSessionAddresses(item: DappRequestItem): string[] {
    const session = walletRole.state.sessions.find(entry => entry.topic === item.topic);
    return session && session.chains.includes(item.chainId) ? session.addresses : [];
}

export async function disconnectDappSession(topic: string): Promise<void> {
    const client = await startDappWallet();
    try {
        await client.disconnect({ topic, reason: getSdkError('USER_DISCONNECTED') });
    } finally {
        refreshSessions(client);
    }
}

/**
 * Sets the accounts a connected site can see, as the person chose them in Connected sites:
 * the site hears the new list as `accountsChanged` and their names, and a site left with no
 * account is disconnected.
 */
export async function updateDappSessionAccounts(
    topic: string,
    chosen: readonly DappSigner[]
): Promise<void> {
    const client = await startDappWallet();
    const session = walletSessionsOf(client).find(candidate => candidate.topic === topic);
    if (!session) throw new Error('The site is no longer connected.');
    const accounts = [...chosen];
    if (accounts.length === 0) return disconnectDappSession(topic);
    const namespace = session.namespaces?.[POLKADOT_NAMESPACE];
    const chains = namespace?.chains ?? [];
    const granted = chains.flatMap(chain => accounts.map(({ address }) => caip10(chain, address)));
    try {
        await client.update({
            topic,
            namespaces: {
                [POLKADOT_NAMESPACE]: {
                    chains,
                    methods: namespace?.methods ?? [...SUPPORTED_METHODS],
                    events: namespace?.events ?? [...SUPPORTED_EVENTS],
                    accounts: granted,
                },
            },
        });
        for (const chainId of chains) {
            await client.emit({
                topic,
                chainId,
                event: { name: 'accountsChanged', data: sessionAddresses(granted, chainId) },
            });
        }
        await announceNames(client, session, accounts);
    } finally {
        refreshSessions(client);
    }
}

export interface DappSigner {
    address: string;
    name: string;
}

/**
 * Keeps every site's view of this app's accounts to the accounts still here and able to sign,
 * under the names they have now: an account removed from the device leaves each session it
 * was in (`accountsChanged`), a session left with no account ends, and a renamed account is
 * announced (`taoapp_accountNamesChanged`). An empty list is acted on only with `listRead`.
 */
export async function syncDappSessionAccounts(
    signers: readonly DappSigner[],
    options: {
        listRead?: boolean;
        /**
         * An account kept in a session on a network though it is not among `signers` now: one
         * that signs through a route not known to be gone there. Its name, or none.
         */
        alsoKeep?: (address: string, chainId: string) => DappSigner | undefined;
    } = {}
): Promise<void> {
    // No account at all reads the same as a list that failed to load: it ends every site's
    // session only when the caller knows the list was read and is really empty.
    if (!walletRole.started || (signers.length === 0 && options.listRead !== true)) return;
    const client = await walletRole.started;
    let applied = false;
    for (const session of walletSessionsOf(client)) {
        const namespace = session.namespaces?.[POLKADOT_NAMESPACE];
        const accounts = namespace?.accounts ?? [];
        const chains = namespace?.chains ?? [];
        const signerOf = (account: string): DappSigner | undefined => {
            const [namespaceName, reference, address] = account.split(':');
            if (!address) return undefined;
            return (
                signers.find(signer => isSameAccount(signer.address, address)) ??
                options.alsoKeep?.(address, `${namespaceName}:${reference}`)
            );
        };
        const kept = accounts.filter(account => signerOf(account) !== undefined);
        try {
            if (kept.length === 0) {
                await client.disconnect({
                    topic: session.topic,
                    reason: getSdkError('USER_DISCONNECTED'),
                });
                walletRole.namesSent.delete(session.topic);
                applied = true;
                continue;
            }
            if (kept.length !== accounts.length) {
                await client.update({
                    topic: session.topic,
                    namespaces: {
                        [POLKADOT_NAMESPACE]: {
                            chains,
                            methods: namespace?.methods ?? [...SUPPORTED_METHODS],
                            events: namespace?.events ?? [...SUPPORTED_EVENTS],
                            accounts: kept,
                        },
                    },
                });
                applied = true;
                for (const chainId of chains) {
                    await client.emit({
                        topic: session.topic,
                        chainId,
                        event: { name: 'accountsChanged', data: sessionAddresses(kept, chainId) },
                    });
                }
            }
            const keptSigners = kept.map(account => {
                const signer = signerOf(account)!;
                return { ...signer, address: account.split(':')[2] };
            });
            await announceNames(client, session, keptSigners);
        } catch {
            // Offline: tried again the next time the accounts or the sessions change.
        }
    }
    // Only after a change landed: the host runs this whenever the sessions list changes, and
    // a refresh after a failed update would run it again at once.
    if (applied) refreshSessions(client);
}

/** Tells a site the names of its accounts when they are not what it was last told. */
async function announceNames(
    client: SignClient,
    session: WalletConnectSessionLike,
    accounts: readonly DappSigner[]
): Promise<void> {
    const names = accountNamesJson(accounts);
    const told =
        walletRole.namesSent.get(session.topic) ??
        session.sessionProperties?.[ACCOUNT_NAMES_PROPERTY];
    if (names === told) return;
    const namespace = session.namespaces?.[POLKADOT_NAMESPACE];
    // A session approved before the event existed never listed it, and cannot be told.
    if (!namespace?.events?.includes(ACCOUNT_NAMES_EVENT)) return;
    for (const chainId of namespace.chains ?? []) {
        await client.emit({
            topic: session.topic,
            chainId,
            event: { name: ACCOUNT_NAMES_EVENT, data: names },
        });
    }
    walletRole.namesSent.set(session.topic, names);
}

/**
 * Factory reset: ends every session the client still holds — every site connected to this
 * app, and anything older left in the SDK's store — then forgets them here. Reads the
 * store itself, so a session no list knows about still ends; works on every network,
 * because ending a session is cleanup, not a network operation. Failures reach the caller.
 */
export async function disconnectAllSessionsForReset(): Promise<void> {
    const client = await getSignClient();
    const sessions = client.session.getAll() ?? [];
    const results = await Promise.allSettled(
        sessions.map(session =>
            client.disconnect({ topic: session.topic, reason: getSdkError('USER_DISCONNECTED') })
        )
    );
    // The SDK ends these without an event: the sites list forgets them here.
    clearDappWalletState();
    const failures = results
        .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
        .map(result => result.reason);
    if (failures.length > 0) {
        throw new AggregateError(failures, 'Could not disconnect every WalletConnect session');
    }
}

/** After a factory reset: the sessions are gone from the SDK; forget them here too. */
export function clearDappWalletState(): void {
    walletRole.undelivered.clear();
    walletRole.namesSent.clear();
    walletRole.browserTopics.clear();
    walletRole.sessionVerify = new Map();
    void AsyncStorage.removeItem(SESSION_VERIFY_KEY).catch(() => undefined);
    setState({ queue: [], sessions: [] });
    setConnectedFlag(false);
}
