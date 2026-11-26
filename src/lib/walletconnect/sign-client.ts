/**
 * The one WalletConnect client of the app.
 *
 * The app speaks WalletConnect as the wallet for sites that connect to it
 * (`dapp-wallet-service`). The SDK's store (`wc@2:*`) can still hold sessions from builds
 * where the app was also a dApp connecting accounts from other wallet apps; those are not
 * a site's and are never shown or answered as one.
 *
 * Which role a session belongs to is decided by who controls it: the wallet side of a
 * session is its controller.
 */
import { Buffer } from 'buffer';
import SignClient from '@walletconnect/sign-client';
import { ENV } from '@/src/config/env';

const PROJECT_ID = ENV.WALLETCONNECT_PROJECT_ID;

/** What the app reads off a session. The SDK's own struct carries more. */
export interface WalletConnectSessionLike {
    topic: string;
    controller: string;
    expiry: number;
    self: { publicKey: string; metadata?: WalletConnectPeerMetadata };
    peer: { publicKey: string; metadata?: WalletConnectPeerMetadata };
    namespaces?: Record<
        string,
        { chains?: string[]; accounts?: string[]; methods?: string[]; events?: string[] }
    >;
    sessionProperties?: Record<string, string>;
}

export interface WalletConnectPeerMetadata {
    name?: string;
    description?: string;
    url?: string;
    icons?: string[];
}

/**
 * WalletConnect reads a global `Buffer` — its Verify check (`verifyP256Jwt`) above all — and
 * Hermes has none: without it, where a site really is can never be confirmed. It is set here,
 * when the first client is made, and not at app start: by then every other library has loaded
 * and decided what it has, so `@polkadot/util` and the rest keep working exactly as they did
 * without it. `@walletconnect/react-native-compat` would set the same global.
 */
function provideBufferGlobal(): void {
    const scope = globalThis as { Buffer?: unknown };
    if (scope.Buffer === undefined) scope.Buffer = Buffer;
}

let client: SignClient | null = null;
let pending: Promise<SignClient> | null = null;

/**
 * The shared client, created on first use. Network capability is the caller's to assert:
 * cleanup has to reach the stored sessions on every network.
 */
export async function getSignClient(): Promise<SignClient> {
    if (client) return client;
    if (!PROJECT_ID) throw new Error('WalletConnect Project ID not configured');
    provideBufferGlobal();
    if (!pending) {
        pending = SignClient.init({
            projectId: PROJECT_ID,
            metadata: {
                name: 'TAOApp',
                description: 'Analyze. Stake. Incentivize. Accelerate.',
                url: 'https://tao.app',
                icons: ['https://www.tao.app/favicon.ico'],
                /**
                 * How the other side sends the user back here.
                 *
                 * Only the scheme, deliberately. Wallets prefer a universal link when they are
                 * given one, but this app has no associated-domains entitlement, so iOS would
                 * route `https://tao.app` to the website rather than to us. Add `universal`
                 * here once `applinks:tao.app` is published and entitled.
                 *
                 * Do not turn on `linkMode` without a guard in `siteIdentity` first: over Link
                 * Mode, Verify's VALID is derived from the site's own metadata URL, so a site
                 * would confirm the address it merely claims.
                 */
                redirect: { native: 'taoapp://' },
            },
        }).then(
            created => {
                client = created;
                return created;
            },
            error => {
                pending = null;
                throw error;
            }
        );
    }
    return pending;
}

/** Tests only: forget the client so the next call creates one again. */
export function resetSignClientForTests(): void {
    client = null;
    pending = null;
}

/** This app is the wallet of the session: a site connected to it. */
export function isWalletRoleSession(session: WalletConnectSessionLike): boolean {
    const self = session.self?.publicKey;
    return typeof self === 'string' && self.length > 0 && session.controller === self;
}

/** Sessions where this app is the wallet: sites connected to it. */
export function walletRoleSessions<T extends WalletConnectSessionLike>(
    sessions: readonly T[]
): T[] {
    return sessions.filter(isWalletRoleSession);
}
