/**
 * What the wallet role keeps for as long as the WalletConnect client lives: the queue of
 * site requests, the sessions shown, answers waiting to be delivered, and the one set of
 * event subscriptions on the client.
 *
 * It is kept apart from the logic (`dapp-wallet-service.ts`) on purpose. The client is
 * long-lived and holds the subscriptions; the logic is code that can be loaded again —
 * by Fast Refresh in development. Subscriptions are made once per client and call
 * whatever `handlers` the logic installed last, so a reloaded service picks up where the
 * old one left off instead of leaving the client calling into a module nobody reads.
 */
import { AppState } from 'react-native';
import type SignClient from '@walletconnect/sign-client';
import type { DappRpcError } from './dapp-protocol';
import type { DappQueueItem, DappSessionView, DappVerify } from './dapp-wallet-service';

export interface DappWalletState {
    queue: readonly DappQueueItem[];
    sessions: readonly DappSessionView[];
}

export type JsonRpcAnswer =
    | { id: number; jsonrpc: '2.0'; result: unknown }
    | { id: number; jsonrpc: '2.0'; error: DappRpcError };

/** What the client's events are handed to. Replaced by every load of the service. */
export interface WalletRoleHandlers {
    proposal(client: SignClient, event: any): void;
    request(client: SignClient, event: any): void;
    sessionsChanged(client: SignClient): void;
    proposalExpired(id: number): void;
    requestExpired(client: SignClient, id: number): void;
    foreground(client: SignClient): void;
    /** The relay is reachable again: answers kept while it was away can go. */
    relayConnected(client: SignClient): void;
}

/** The key of a kept answer: request ids are the site's, unique only within its session. */
export function answerKey(topic: string, id: number): string {
    return `${topic}:${id}`;
}

export const walletRole = {
    state: { queue: [], sessions: [] } as DappWalletState,
    listeners: new Set<() => void>(),
    started: null as Promise<SignClient> | null,
    /** Whether the client's sessions have been read once: before, none is not zero. */
    sessionsRead: false,
    /**
     * Answers given here that have not reached the site yet — offline, or the relay away.
     * The SDK keeps the request pending until an answer is delivered, so the request comes
     * back on the next load; it is answered again from here, never shown a second time.
     */
    undelivered: new Map<string, { topic: string; response: JsonRpcAnswer }>(),
    /**
     * Sites opened from a browser on this phone: the pairing topics of their links, then the
     * sessions approved from them. After approving, the person is told to go back to it.
     */
    browserTopics: new Set<string>(),
    /** Requests whose signature is being made right now, by `answerKey`. */
    signing: new Set<string>(),
    /**
     * The request whose sheet was on screen when the network last changed, by `answerKey`: left
     * to its sheet, which checks the network itself, by every later admission too.
     */
    leftToSheet: null as string | null,
    /** Requests answered here whose answer is being sent, by `answerKey`. */
    answering: new Set<string>(),
    handlers: null as WalletRoleHandlers | null,
    /** The account names each site was last told, by session topic, as sent (JSON). */
    namesSent: new Map<string, string>(),
    /**
     * What WalletConnect's Verify said about each site when it was connected, by session
     * topic: a session carries the site's own metadata only, never where it really was.
     * Mirrored to storage; `null` until it has been read from there.
     */
    sessionVerify: null as Map<string, DappVerify> | null,
};

const wired = new WeakSet<object>();
let appStateWired = false;
let lastAppState: string | null | undefined = AppState.currentState;

/** Subscribes to the client's wallet-side events, once per client, for good. */
export function wireWalletRoleEvents(client: SignClient): void {
    if (wired.has(client)) return;
    wired.add(client);
    const handle = () => walletRole.handlers;
    client.on('session_proposal', event => handle()?.proposal(client, event));
    client.on('session_request', event => handle()?.request(client, event));
    client.on('session_delete', () => handle()?.sessionsChanged(client));
    client.on('session_expire', () => handle()?.sessionsChanged(client));
    client.on('session_update', () => handle()?.sessionsChanged(client));
    client.on('proposal_expire', ({ id }) => handle()?.proposalExpired(id));
    client.on('session_request_expire', ({ id }) => handle()?.requestExpired(client, id));
    const relayer = client.core?.relayer as
        { on?: (event: string, listener: () => void) => void } | undefined;
    if (typeof relayer?.on === 'function') {
        relayer.on('relayer_connect', () => handle()?.relayConnected(client));
    }
    if (appStateWired) return;
    appStateWired = true;
    AppState.addEventListener('change', next => {
        if (lastAppState?.match(/inactive|background/) && next === 'active') {
            void walletRole.started?.then(current => handle()?.foreground(current));
        }
        lastAppState = next;
    });
}
