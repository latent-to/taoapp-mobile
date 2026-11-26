/**
 * The site sheets (a connection, a connected site's accounts, a request to sign, the host that
 * opens them), drawn with one setup.
 *
 * A site's transaction for a key account offers its route door only under wST, and for a Ledger
 * account goes to the device; a routed account's refusal tells the site only what it can act on.
 *
 * A shown dev account is offered to a site like any account whose key is here — unlike the
 * extension, which keeps them from sites. Hidden, it leaves every session as a removed account
 * does, and a request naming it is refused.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { encodeAddress } from '@polkadot/util-crypto';
import { LEDGER_APP_NAME, type StoredWallet } from '@/src/types/wallet';

const MOCK_GENESIS = `0x${'8f'.repeat(32)}`;
const MOCK_CHAIN = `polkadot:${MOCK_GENESIS.slice(2, 34)}`;

let mockHarness: ReactHookHarness<any>;
let mockWallets: StoredWallet[];
// Undefined: the first account listed is the active one.
let mockActive: StoredWallet | null | undefined;
let mockHeld: StoredWallet[] | null;
let mockWalletsRead = true;
const mockReadAgain = jest.fn(async () => undefined);
// The pures of the network in view: read or not, and the stored ones out of view.
let mockPuresKnown = true;
let mockDurable: StoredWallet[] | null = null;
let mockPureKeptOn: (address: string, genesis: string) => boolean = () => false;
// The network the routes were read on; null while none was read.
let mockReadOn: string | null = null;
let mockQueue: any[];
// Null: the session holds every account listed.
let mockSessionAddresses: string[] | null;
const mockSignBytesForSite = jest.fn();
const mockSignPayloadForSite = jest.fn();
const mockSignSitePayloadOnLedger = jest.fn();
const mockRespond = jest.fn();
// What the signing route serves beyond its resting shape, as a group's tests reshape it.
let mockRouteServed: () => Record<string, unknown> = () => ({});
// Where a group reads what a network offers, and the dev accounts held, from the real modules.
let mockRealOffersAndHeld = false;
// Whether the service can tell a request still waits: absent unless a group gives it.
let mockStillWaiting: ((...args: unknown[]) => Promise<boolean>) | undefined;
const mockApprove = jest.fn();
const mockUpdate = jest.fn();
const mockSync = jest.fn();
const mockRefuse = jest.fn();
// The app's own route signature, for a route that waits (`startInApp`).
const mockSignRoute = jest.fn();
const mockClient = {
    checkExternalPayloadCurrent: jest.fn(),
    decodeCallHex: jest.fn(),
    readCallHex: jest.fn(),
    getRuntimeVersion: jest.fn(),
};
const mockColors = { text: {}, background: {}, border: {}, status: {}, accent: {} };
// The network in view.
const MOCK_TESTNET = { id: 'testnet', caip2: MOCK_CHAIN, expectedGenesisHash: MOCK_GENESIS };
let mockProfile: { id: string; caip2: string; expectedGenesisHash?: string } = MOCK_TESTNET;
// Where a test reads how each account signs for a site from a stand-in of its own (and the
// Proxy marks, which come from the relations store) instead of the real reads.
let mockStubSiteReads = false;
let mockWatchSigner: 'routed' | 'checking' | 'none' = 'none';

jest.mock('@/src/lib/when-idle', () => ({
    runWhenIdle: (task: () => void) => {
        task();
        return { cancel: () => undefined };
    },
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...a: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
    useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    View: 'View',
    Text: 'Text',
    Alert: { alert: jest.fn() },
}));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/SwipeToConfirm', () => ({ SwipeToConfirm: 'SwipeToConfirm' }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'AccountListRow' }));
jest.mock('@/src/components/ui/AccountListDivider', () => ({
    AccountListDivider: 'AccountListDivider',
}));
jest.mock('@/src/components/ui/AccountBadge', () => ({ AccountBadge: 'AccountBadge' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ui/CheckboxMark', () => ({ CheckboxMark: 'CheckboxMark' }));
jest.mock('@/src/components/ui/SheetBlocks', () => ({ SheetBlocks: 'SheetBlocks' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'InlineNotice' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'LoadingState' }));
jest.mock('../DappSiteHeader', () => ({ DappSiteHeader: 'DappSiteHeader' }));
jest.mock('@/src/components/call/DecodedCallView', () => ({ DecodedCallView: 'DecodedCallView' }));
jest.mock('@/src/components/call/CallFace', () => ({ CallFace: 'CallFace' }));
// The polyfill reads native Platform constants this unit's react-native mock does not have.
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('@/src/components/swap/DetailsGroup', () => ({
    CostRowLine: 'CostRowLine',
    DetailsDisclosure: 'DetailsDisclosure',
    DetailsGroup: 'DetailsGroup',
    DetailsRow: 'DetailsRow',
}));
jest.mock('@/src/components/ui/RawBytes', () => ({ RawBytes: 'RawBytes' }));
jest.mock('@/src/components/proxy/RouteChooserSheet', () => {
    const { createElement } = jest.requireActual('react');
    return {
        RouteChooserSheet: 'RouteChooserSheet',
        // The parts a site's sheet hosts: the primary hands the draft over, then closes.
        useRouteChooserParts: (props: any) => ({
            scrollViewRef: { current: null },
            body: createElement('RouteChooserBody', {}),
            footer: createElement('RouteChooserFooter', {
                onUse: () => {
                    const result = props.draft.result();
                    if (!result) return;
                    props.onUse(result);
                    props.onClose();
                },
            }),
        }),
    };
});
jest.mock('@/src/components/proxy/RouteChooserBody', () => ({
    RouteChooserBody: 'RouteChooserBody',
}));
jest.mock('@/src/components/proxy/RouteChooserFooter', () => ({
    RouteChooserFooter: 'RouteChooserFooter',
}));
jest.mock('@/src/hooks/useRouteDraft', () => ({
    useRouteDraft: () => mockRouteDraft,
    walletByKey: () => () => null,
    thresholdByKey: () => () => null,
    accountKindByKey: () => () => 'account',
}));
jest.mock('@/src/hooks/useRouteUse', () => ({
    useRouteUse: () => (result: unknown, pick: (result: unknown) => void) => pick(result),
    signingPick:
        (route: { chooseOwnKey: () => void; choosePrefix: (prefix: unknown) => void }) =>
        (picked: { prefix: unknown; route: { hops: unknown[] } }) =>
            picked.route.hops.length === 0
                ? route.chooseOwnKey()
                : route.choosePrefix(picked.prefix),
}));
const mockRouteDraft = { ready: true, back: () => false, result: jest.fn(() => null) };
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/SheetTitle', () => ({ SheetTitle: 'SheetTitle' }));
// The route view slides in; the slide itself is not this unit's.
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'AnimatedView' },
    SlideInRight: { duration: () => undefined },
}));
// Dev accounts hold their key in this app: no route is read for them, none is taken.
jest.mock('@/src/hooks/useSigningRouteReach', () => ({
    useSigningRouteReachOf: () => ({ get: () => 'none' as const, readOn: mockReadOn }),
}));
jest.mock('@/src/hooks/useSigningRoute', () => ({
    useSigningRoute: () => ({
        loading: false,
        failed: false,
        retryable: false,
        retry: jest.fn(),
        shown: null,
        hops: [],
        stages: [],
        choices: [],
        selectedKey: null,
        choose: jest.fn(),
        toggle: jest.fn(),
        expanded: false,
        leafKind: null,
        takenRoute: null,
        result: null,
        ...mockRouteServed(),
    }),
}));
jest.mock('@/src/hooks/useAccountSigning', () => ({
    useAccountSigning: () => ({
        signRoute: (...args: unknown[]) => mockSignRoute(...args),
        signRouteForSite: jest.fn(),
    }),
}));
jest.mock('@/src/contexts/PendingTransactionsContext', () => ({
    usePendingTransactions: () => ({ resolveNow: jest.fn() }),
}));
jest.mock('../DappSheetParts', () => ({
    DappSectionTitle: 'DappSectionTitle',
    DappRawBytes: 'DappRawBytes',
    // The real row: it renders the (mocked) AccountListRow the assertions read.
    SiteAccountChoiceRow: jest.requireActual('../DappSheetParts').SiteAccountChoiceRow,
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        wallets: mockWallets,
        walletsDurable: mockDurable ?? mockWallets,
        puresKnown: mockPuresKnown,
        pureKeptOn: (address: string, genesis: string) => mockPureKeptOn(address, genesis),
        activeWallet: mockActive === undefined ? (mockWallets[0] ?? null) : mockActive,
        isHydrated: true,
        walletsRead: mockWalletsRead,
        readWalletsAgain: mockReadAgain,
        signBytesForSite: mockSignBytesForSite,
        signPayloadForSite: mockSignPayloadForSite,
        signSitePayloadOnLedger: mockSignSitePayloadOnLedger,
    }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/hooks/useDappDeepLinks', () => ({ useDappDeepLinks: jest.fn() }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ profile: mockProfile, capabilities: {}, isHydrated: true }),
}));
jest.mock('@/src/hooks/useProxyMarks', () => {
    const actual = jest.requireActual('@/src/hooks/useProxyMarks');
    return {
        ...actual,
        useProxyMarks: (...args: unknown[]) =>
            mockStubSiteReads ? () => null : actual.useProxyMarks(...args),
    };
});
// The stand-in: how each account signs for a site — its key here, or a route for the watched
// row — and the session keeps what signs here and a watched account it was given (the host's
// rule).
jest.mock('@/src/hooks/useSiteSigners', () => {
    const actual = jest.requireActual('@/src/hooks/useSiteSigners');
    const signers = () =>
        mockWallets.map(wallet => ({
            wallet,
            signer:
                wallet.source === 'created' || wallet.source === 'imported'
                    ? 'key'
                    : wallet.source === 'viewonly'
                      ? mockWatchSigner
                      : 'none',
        }));
    const keeper = (accounts: { wallet: StoredWallet; signer: string }[]) => ({
        keeps: (address: string) => {
            const entry = accounts.find(candidate => candidate.wallet.address === address);
            return entry &&
                (entry.signer === 'key' ||
                    entry.signer === 'routed' ||
                    entry.wallet.source === 'viewonly')
                ? { kind: 'here', wallet: entry.wallet }
                : null;
        },
        awaitingVerdict: [],
    });
    return {
        ...actual,
        useSiteSigners: (...args: unknown[]) =>
            mockStubSiteReads ? signers() : actual.useSiteSigners(...args),
        useSiteKeeper: (accounts: any) =>
            mockStubSiteReads ? keeper(accounts) : actual.useSiteKeeper(accounts),
    };
});
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/contexts/AppLockContext', () => ({
    useAppLock: () => ({ state: { status: 'disabled' } }),
}));
jest.mock('@/src/backendless/features', () => {
    const actual = jest.requireActual('@/src/backendless/features');
    return {
        ...actual,
        offers: (...args: Parameters<typeof actual.offers>) =>
            mockRealOffersAndHeld ? actual.offers(...args) : true,
    };
});
jest.mock('@/src/lib/sheet-presence', () => ({
    getPresentSheets: () => [],
    subscribeSheets: jest.fn(),
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => mockClient,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));
jest.mock('@/src/lib/walletconnect/dapp-protocol', () => ({
    ...jest.requireActual('@/src/lib/walletconnect/dapp-protocol'),
    evaluateProposal: () => ({ ok: true }),
    siteIdentity: () => ({ host: 'example.com', confirmed: true }),
    // The payload's own checks are not what is tested here.
    parseSignTransactionParams: (params: { address: string; transactionPayload: unknown }) => ({
        address: params.address,
        payload: params.transactionPayload,
    }),
}));
jest.mock('@/src/lib/dev-accounts', () => {
    const actual = jest.requireActual('@/src/lib/dev-accounts');
    return {
        ...actual,
        useHeldDevAccounts: () => (mockRealOffersAndHeld ? actual.useHeldDevAccounts() : mockHeld),
    };
});
jest.mock('@/src/lib/walletconnect/dapp-wallet-service', () => ({
    readmitDappRequests: () => undefined,
    requestLeftToSheet: () => null,
    approveDappProposal: (...args: unknown[]) => mockApprove(...args),
    updateDappSessionAccounts: (...args: unknown[]) => mockUpdate(...args),
    syncDappSessionAccounts: (...args: unknown[]) => mockSync(...args),
    refuseDappRequest: (...args: unknown[]) => mockRefuse(...args),
    respondDappRequest: (...args: unknown[]) => mockRespond(...args),
    dappRequestStillWaiting: (...args: unknown[]) => mockStillWaiting!(...args),
    liveSessionAddresses: () => mockSessionAddresses ?? mockWallets.map(wallet => wallet.address),
    getDappWalletState: () => ({ queue: mockQueue, sessions: [{ topic: 'site' }] }),
    subscribeDappWallet: jest.fn(),
    resumeDappWalletIfConnected: jest.fn(async () => undefined),
    endSessionsOfReplacedGenesis: jest.fn(async () => undefined),
    fromBrowserOnThisPhone: () => false,
    claimSigning: () => () => undefined,
    isBeingSigned: () => false,
}));

import { DappMessageSheet } from '../DappMessageSheet';
import { DappProposalSheet } from '../DappProposalSheet';
import { DappRequestHost } from '../DappRequestHost';
import { DappSiteSheet } from '../DappSiteSheet';
import { DappTransactionSheet } from '../DappTransactionSheet';

function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    // A plain function component (the shared row) is expanded to what it renders.
    if (typeof node.type === 'function') return elements(node.type(node.props));
    return [node, ...elements(node.props?.children), ...elements(node.props?.footer)];
}
const all = () => elements(mockHarness.output);
const ofType = (type: string) => all().filter(node => node.type === type);
const rowAddresses = () => ofType('AccountListRow').map(row => row.props.address);
// The trailing mark alone carries the state; the row says it through checked.
const selectedAddresses = () =>
    ofType('AccountListRow')
        .filter(row => row.props.accessibilityState?.checked)
        .map(row => row.props.address);
const withTestID = (id: string) => all().find(node => node.props?.testID === id);

const address = (index: number, prefix = 42) =>
    encodeAddress(new Uint8Array(32).fill(index + 1), prefix);
const kept: StoredWallet = {
    id: 'kept',
    label: 'Kept',
    source: 'created',
    address: address(0),
    createdAt: '2026-10-01',
};
const alice: StoredWallet = {
    id: 'dev-alice',
    label: 'Alice',
    source: 'dev',
    address: address(1),
    createdAt: '2024-01-01T00:00:00.000Z',
    cryptoType: 'sr25519',
};
const watched: StoredWallet = { ...kept, id: 'watched', address: address(2), source: 'viewonly' };

const request = (method: string, params: Record<string, unknown>) =>
    ({
        kind: 'request',
        id: 1,
        topic: 'site',
        chainId: MOCK_CHAIN,
        method,
        params,
        peer: {},
        verify: {},
    }) as any;
const messageRequest = () =>
    request('polkadot_signMessage', { address: alice.address, message: 'sign in' });
const transactionRequest = () =>
    request('polkadot_signTransaction', {
        address: alice.address,
        transactionPayload: {
            address: alice.address,
            genesisHash: MOCK_GENESIS,
            method: '0x0000',
            tip: '0x00',
            nonce: '0x00',
            specVersion: '0x01',
            transactionVersion: '0x01',
        },
    });

beforeEach(() => {
    jest.clearAllMocks();
    mockHarness = new ReactHookHarness();
    mockWallets = [kept, alice, watched];
    mockActive = alice;
    mockHeld = [alice];
    mockQueue = [];
    mockSessionAddresses = [kept.address, alice.address];
    mockClient.checkExternalPayloadCurrent.mockResolvedValue({ currentBlock: 1, deathBlock: 65 });
    mockClient.decodeCallHex.mockResolvedValue({
        status: 'decoded',
        call: { pallet: 'System', call: 'remark', inner: [] },
    });
    mockClient.readCallHex.mockResolvedValue(null);
    mockClient.getRuntimeVersion.mockResolvedValue({ specVersion: 1, transactionVersion: 1 });
});

afterEach(() => mockHarness.unmount());

/** Developer mode hides the dev accounts: they leave the wallet's list and are let go. */
function hideDevAccounts() {
    mockWallets = [kept, watched];
    mockActive = kept;
    mockHeld = [];
}

/** A network switch: until the new chain is verified they are out of the list, but held. */
function awaitVerdict() {
    mockWallets = [kept, watched];
}

describe('a site is offered a shown dev account like any other', () => {
    it('in a connection: listed by name, chosen when active, approved', async () => {
        mockHarness.render(() => DappProposalSheet({ item: { peer: {}, verify: {} } as any }));
        expect(rowAddresses()).toEqual([alice.address, kept.address]);
        expect(selectedAddresses()).toEqual([alice.address]);
        await withTestID('dapp-proposal-approve').props.onPress();
        expect(mockApprove).toHaveBeenCalledWith(expect.anything(), [
            { address: alice.address, name: 'Alice' },
        ]);
    });

    it('in a connected site’s accounts: listed, and granted as the session holds it', () => {
        const session = {
            topic: 'site',
            peer: {},
            verify: {},
            chains: [MOCK_CHAIN],
            addresses: [kept.address, alice.address],
        } as any;
        mockHarness.render(() => DappSiteSheet({ session, onClose: jest.fn() }));
        expect(rowAddresses()).toEqual([alice.address, kept.address]);
        expect(selectedAddresses()).toEqual([alice.address, kept.address]);
    });

    it.each(['connection', 'connected site'])(
        'in a %s: marks each account as Manage accounts does, the dev one as Dev',
        sheet => {
            const session = {
                topic: 'site',
                peer: {},
                verify: {},
                chains: [MOCK_CHAIN],
                addresses: [],
            } as any;
            mockHarness.render(() =>
                sheet === 'connection'
                    ? DappProposalSheet({ item: { peer: {}, verify: {} } as any })
                    : DappSiteSheet({ session, onClose: jest.fn() })
            );
            const badges = ofType('AccountListRow').map(row => row.props.badge);
            expect(badges.map(badge => badge.type)).toEqual(['AccountBadge', 'AccountBadge']);
            expect(badges.map(badge => badge.props.wallet)).toEqual([alice, kept]);
            // Rows are parted by the account list's own line, one fewer than the rows.
            expect(ofType('AccountListDivider')).toHaveLength(1);
        }
    );

    it.each(['connection', 'connected site'])(
        'in a %s: stands the accounts chosen by their checkboxes on the edges, the line between them edge to edge',
        sheet => {
            const session = {
                topic: 'site',
                peer: {},
                verify: {},
                chains: [MOCK_CHAIN],
                addresses: [],
            } as any;
            mockHarness.render(() =>
                sheet === 'connection'
                    ? DappProposalSheet({ item: { peer: {}, verify: {} } as any })
                    : DappSiteSheet({ session, onClose: jest.fn() })
            );
            expect(ofType('AccountListRow').map(row => row.props.flush)).toEqual([
                'start',
                'start',
            ]);
            expect(ofType('AccountListDivider').map(line => line.props.flush)).toEqual([true]);
        }
    );

    it('in the accounts every session is kept to, while it is shown', async () => {
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        expect(mockSync).toHaveBeenLastCalledWith(
            [
                { address: kept.address, name: 'Kept' },
                { address: alice.address, name: 'Alice' },
            ],
            { listRead: true, alsoKeep: expect.any(Function) }
        );
    });

    it('to sign a message, as any account the session holds', async () => {
        mockHarness.render(() => DappMessageSheet({ item: messageRequest() }));
        expect(withTestID('dapp-msg-refused')).toBeUndefined();
        await withTestID('dapp-msg-swipe').props.onConfirm();
        expect(mockSignBytesForSite).toHaveBeenCalledWith(
            alice.address,
            expect.anything(),
            expect.anything(),
            expect.anything()
        );
        expect(mockRefuse).not.toHaveBeenCalled();
    });

    it('to sign a message, under the signer’s badge', async () => {
        mockHarness.render(() => DappMessageSheet({ item: messageRequest() }));
        const badges = ofType('AccountListRow').map(row => row.props.badge);
        expect(badges.map(badge => [badge?.type, badge?.props.wallet])).toEqual([
            ['AccountBadge', alice],
        ]);
    });

    it('to sign a transaction, as any account the session holds', async () => {
        mockHarness.render(() => DappTransactionSheet({ item: transactionRequest() }));
        await mockHarness.flush();
        expect(withTestID('dapp-tx-refused')).toBeUndefined();
        expect(withTestID('dapp-tx-swipe')).toBeDefined();
        expect(mockClient.checkExternalPayloadCurrent).toHaveBeenCalled();
        expect(mockRefuse).not.toHaveBeenCalled();
    });
});

describe('a hidden dev account', () => {
    it('leaves every session, as a removed account does', async () => {
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        hideDevAccounts();
        mockHarness.render();
        await mockHarness.flush();
        expect(mockSync).toHaveBeenLastCalledWith([{ address: kept.address, name: 'Kept' }], {
            listRead: true,
            alsoKeep: expect.any(Function),
        });
    });

    it('is no longer offered in a connection, nor in a connected site’s accounts', () => {
        hideDevAccounts();
        mockHarness.render(() => DappProposalSheet({ item: { peer: {}, verify: {} } as any }));
        expect(rowAddresses()).toEqual([kept.address]);
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        const session = {
            topic: 'site',
            peer: {},
            verify: {},
            chains: [MOCK_CHAIN],
            addresses: [kept.address],
        } as any;
        mockHarness.render(() => DappSiteSheet({ session, onClose: jest.fn() }));
        expect(rowAddresses()).toEqual([kept.address]);
    });

    it.each(['message', 'transaction'] as const)(
        'is refused for a %s, as an account the session does not have',
        async kind => {
            hideDevAccounts();
            mockSessionAddresses = [kept.address];
            mockHarness.render(() =>
                kind === 'message'
                    ? DappMessageSheet({ item: messageRequest() })
                    : DappTransactionSheet({ item: transactionRequest() })
            );
            await mockHarness.flush();
            ofType('BottomModal')[0].props.onClose();
            expect(mockRefuse).toHaveBeenCalledWith(expect.anything(), {
                code: 4000,
                message: 'This account is not connected to the site.',
            });
            expect(ofType('SwipeToConfirm')).toEqual([]);
            expect(mockSignBytesForSite).not.toHaveBeenCalled();
            expect(mockSignPayloadForSite).not.toHaveBeenCalled();
        }
    );

    it.each(['message', 'transaction'] as const)(
        'is refused for a %s even by a session that has not dropped it yet',
        async kind => {
            hideDevAccounts();
            mockHarness.render(() =>
                kind === 'message'
                    ? DappMessageSheet({ item: messageRequest() })
                    : DappTransactionSheet({ item: transactionRequest() })
            );
            await mockHarness.flush();
            ofType('BottomModal')[0].props.onClose();
            expect(mockRefuse).toHaveBeenCalledWith(expect.anything(), {
                code: 4000,
                message: 'This account is not on this device.',
            });
            expect(ofType('SwipeToConfirm')).toEqual([]);
            expect(mockClient.checkExternalPayloadCurrent).not.toHaveBeenCalled();
            expect(mockSignBytesForSite).not.toHaveBeenCalled();
            expect(mockSignPayloadForSite).not.toHaveBeenCalled();
        }
    );
});

describe('a dev account while a new chain is verified', () => {
    async function pending() {
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        awaitVerdict();
        mockHarness.render();
        await mockHarness.flush();
    }

    it('stays in every session: the wait removes nothing', async () => {
        await pending();
        expect(mockSync).toHaveBeenLastCalledWith(
            [
                { address: kept.address, name: 'Kept' },
                // Waiting for the verdict: named with the signers, not signing yet.
                { address: alice.address, name: 'Alice' },
            ],
            { listRead: true, alsoKeep: expect.any(Function) }
        );
    });

    it('leaves every session once the verdict hides it', async () => {
        await pending();
        hideDevAccounts();
        mockHarness.render();
        await mockHarness.flush();
        expect(mockSync).toHaveBeenLastCalledWith([{ address: kept.address, name: 'Kept' }], {
            listRead: true,
            alsoKeep: expect.any(Function),
        });
    });

    it('does not keep an account removed meanwhile in a session', async () => {
        await pending();
        mockWallets = [watched];
        mockHarness.render();
        await mockHarness.flush();
        expect(mockSync).toHaveBeenLastCalledWith([{ address: alice.address, name: 'Alice' }], {
            listRead: true,
            alsoKeep: expect.any(Function),
        });
    });
});

describe('a cold start, with a session that holds a dev account', () => {
    const syncedNames = () =>
        mockSync.mock.calls.map(([signers]) => signers.map((x: any) => x.name));

    beforeEach(() => {
        // Launched: the stored accounts are read, the dev accounts are not shown yet.
        mockWallets = [kept, watched];
        mockActive = kept;
        mockQueue = [messageRequest()];
    });

    it('syncs nothing and opens no request while the list has not read, and reads it again', async () => {
        mockHeld = [];
        mockWalletsRead = false;
        mockReadAgain.mockClear();
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        expect(mockSync).not.toHaveBeenCalled();
        expect(mockHarness.output).toBeNull();
        // A site is asking: the list is read again, as a launch does.
        expect(mockReadAgain).toHaveBeenCalled();
        mockWalletsRead = true;
    });

    it('ticks it in Manage site when it comes in after the sheet opened, so a save keeps it', async () => {
        mockHeld = null;
        const session = {
            topic: 'site',
            peer: {},
            verify: {},
            chains: [MOCK_CHAIN],
            addresses: [kept.address, alice.address],
        } as any;
        mockHarness.render(() => DappSiteSheet({ session, onClose: jest.fn() }));
        // The verdict reads: the session's dev account is a row now, ticked as the session holds it.
        mockHeld = [alice];
        mockHarness.render();
        const row = ofType('AccountListRow').find(
            (entry: any) => entry.props.address === alice.address
        );
        expect(row?.props.accessibilityState).toEqual({ checked: true, disabled: false });
        // Taking the other account back keeps it.
        ofType('AccountListRow')
            .find((entry: any) => entry.props.address === kept.address)
            .props.onPress();
        await mockHarness.flush();
        withTestID('dapp-site-save').props.onPress();
        expect(mockUpdate.mock.calls.at(-1)[1].map((entry: any) => entry.address)).toEqual([
            alice.address,
        ]);
    });

    it('lists it in Manage site while it waits, under its Dev badge', () => {
        mockHeld = [alice];
        const session = {
            topic: 'site',
            peer: {},
            verify: {},
            chains: [MOCK_CHAIN],
            addresses: [alice.address],
        } as any;
        mockHarness.render(() => DappSiteSheet({ session, onClose: jest.fn() }));
        const row = ofType('AccountListRow').find(
            (entry: any) => entry.props.address === alice.address
        );
        expect(row?.props.note).toBeUndefined();
        expect(row?.props.accessibilityState).toEqual({ checked: true, disabled: false });
    });

    it('syncs nothing and opens no request while what is held is not known', async () => {
        mockHeld = null;
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        expect(mockSync).not.toHaveBeenCalled();
        expect(mockHarness.output).toBeNull();
    });

    it('keeps the account switched on in the session while the chain is verified', async () => {
        mockHeld = null;
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        mockHeld = [alice];
        mockHarness.render();
        await mockHarness.flush();
        expect(syncedNames()).toEqual([['Kept', 'Alice']]);
        // Its request waits for the verdict rather than being refused as not on this device.
        expect(mockHarness.output).toBeNull();
    });

    it.each(['message', 'transaction'] as const)(
        'opens a %s naming it once the verdict shows it, and lets it be signed',
        async kind => {
            mockQueue = [kind === 'message' ? messageRequest() : transactionRequest()];
            mockHeld = [alice];
            mockHarness.render(() => DappRequestHost());
            await mockHarness.flush();
            expect(mockHarness.output).toBeNull();
            mockWallets = [kept, alice, watched];
            mockHarness.render();
            await mockHarness.flush();
            expect(mockHarness.output?.type).toBe(
                kind === 'message' ? DappMessageSheet : DappTransactionSheet
            );
            expect(mockRefuse).not.toHaveBeenCalled();
        }
    );

    it('opens the request once the verdict hides it, for its sheet to refuse', async () => {
        mockHeld = [alice];
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        expect(mockHarness.output).toBeNull();
        mockHeld = [];
        mockHarness.render();
        await mockHarness.flush();
        expect(mockHarness.output?.type).toBe(DappMessageSheet);
    });

    it('opens at once a request naming an account that is not waiting', async () => {
        mockHeld = [alice];
        mockQueue = [
            request('polkadot_signMessage', { address: kept.address, message: 'sign in' }),
        ];
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        expect(mockHarness.output?.type).toBe(DappMessageSheet);
    });

    it('still has it in the session once the verdict shows it', async () => {
        mockHeld = [alice];
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        mockWallets = [kept, alice, watched];
        mockHarness.render();
        await mockHarness.flush();
        expect(syncedNames().every(names => names.includes('Alice'))).toBe(true);
    });

    it('drops it from the session once the verdict hides it', async () => {
        mockHeld = [alice];
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        mockHeld = [];
        mockHarness.render();
        await mockHarness.flush();
        expect(syncedNames().at(-1)).toEqual(['Kept']);
    });

    it('drops a real account removed while the chain is verified', async () => {
        mockHeld = [alice];
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        mockWallets = [watched];
        mockHarness.render();
        await mockHarness.flush();
        expect(syncedNames().at(-1)).toEqual(['Alice']);
    });
});

describe('a stored account at a dev account’s address', () => {
    it('is the one signer a session has for that address', async () => {
        const realAlice: StoredWallet = {
            ...kept,
            id: 'real-alice',
            label: 'Real Alice',
            address: alice.address,
        };
        mockWallets = [kept, realAlice];
        mockHeld = [alice];
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        expect(mockSync).toHaveBeenLastCalledWith(
            [
                { address: kept.address, name: 'Kept' },
                { address: alice.address, name: 'Real Alice' },
            ],
            { listRead: true, alsoKeep: expect.any(Function) }
        );
    });
});

describe('a pure proxy kept for another network than the one in view', () => {
    const FINNEY = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
    const FINNEY_CHAIN = 'polkadot:2f0555cc76fc2840a25a6ea3b9637146';
    const hidden: StoredWallet = {
        ...kept,
        id: 'pure',
        label: 'Treasury pure',
        address: address(7),
        source: 'viewonly',
        signer: { v: 1, kind: 'pure_proxy' },
    };

    beforeEach(() => {
        mockWallets = [kept];
        mockActive = kept;
        mockHeld = [];
        mockPuresKnown = true;
        mockDurable = [kept, hidden];
        mockPureKeptOn = (pure, genesis) => pure === hidden.address && genesis === FINNEY;
    });

    afterEach(() => {
        mockPuresKnown = true;
        mockDurable = null;
        mockPureKeptOn = () => false;
        mockReadOn = null;
    });

    it('syncs no session while the network’s pures are not read', async () => {
        mockPuresKnown = false;
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        expect(mockSync).not.toHaveBeenCalled();
    });

    it('stays in a session of its own chain, and nowhere else', async () => {
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        const { alsoKeep } = mockSync.mock.calls.at(-1)[1];
        expect(alsoKeep(hidden.address, FINNEY_CHAIN)).toEqual({
            address: hidden.address,
            name: 'Treasury pure',
        });
        expect(alsoKeep(hidden.address, MOCK_CHAIN)).toBeUndefined();
    });

    it('leaves a session of its chain once its route is read gone there, while shown', async () => {
        // Shown in the list: a site signer like any routed account, judged by its route.
        mockWallets = [kept, hidden];
        mockHarness.render(() => DappRequestHost());
        await mockHarness.flush();
        // Not read yet: it stays.
        expect(mockSync.mock.calls.at(-1)[1].alsoKeep(hidden.address, FINNEY_CHAIN)).toEqual({
            address: hidden.address,
            name: 'Treasury pure',
        });
        mockReadOn = FINNEY;
        mockHarness.render();
        await mockHarness.flush();
        expect(
            mockSync.mock.calls.at(-1)[1].alsoKeep(hidden.address, FINNEY_CHAIN)
        ).toBeUndefined();
    });

    it('stands outside Select all: it is kept or taken back on its own', async () => {
        const second = { ...kept, id: 'second', label: 'Second', address: address(8) };
        mockWallets = [kept, second];
        const session = {
            topic: 'site',
            peer: {},
            verify: {},
            chains: [FINNEY_CHAIN],
            addresses: [hidden.address],
        } as any;
        mockHarness.render(() => DappSiteSheet({ session, onClose: jest.fn() }));
        const title = ofType('DappSectionTitle')[0];
        title.props.action.onPress();
        await mockHarness.flush();
        withTestID('dapp-site-save').props.onPress();
        const [, sent] = mockUpdate.mock.calls.at(-1);
        expect(sent.map((entry: any) => entry.address).sort()).toEqual(
            [hidden.address, kept.address, second.address].sort()
        );
        // Deselect all leaves the pure as it was.
        mockHarness.render();
        ofType('DappSectionTitle')[0].props.action.onPress();
        await mockHarness.flush();
        withTestID('dapp-site-save').props.onPress();
        expect(mockUpdate.mock.calls.at(-1)[1].map((entry: any) => entry.address)).toEqual([
            hidden.address,
        ]);
    });

    it('is a row with its network, kept or taken back on its own, and let go by Disconnect', async () => {
        const stranger = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';
        const session = {
            topic: 'site',
            peer: {},
            verify: {},
            chains: [FINNEY_CHAIN],
            addresses: [kept.address, hidden.address, stranger],
        } as any;
        mockHarness.render(() => DappSiteSheet({ session, onClose: jest.fn() }));
        // Every account the session keeps is a row; the pure says where it is kept.
        expect([...rowAddresses()].sort()).toEqual([kept.address, hidden.address].sort());
        const rowOf = (address: string) =>
            ofType('AccountListRow').find((row: any) => row.props.address === address);
        expect(rowOf(hidden.address).props.note).toBe('On Finney');
        // Its other account taken back: the save sends the session's accounts but that one —
        // the pure kept, and an address with no row left as it is.
        rowOf(kept.address).props.onPress();
        await mockHarness.flush();
        expect(withTestID('dapp-site-save').props.disabled).toBe(false);
        withTestID('dapp-site-save').props.onPress();
        expect(mockUpdate).toHaveBeenLastCalledWith('site', [
            { address: hidden.address, name: 'Treasury pure' },
            { address: stranger, name: expect.any(String) },
        ]);
        const { Alert } = jest.requireMock('react-native');
        withTestID('dapp-site-disconnect').props.onPress();
        const buttons = Alert.alert.mock.calls.at(-1)[2];
        buttons.find((button: any) => button.text === 'Disconnect').onPress();
        expect(mockUpdate).toHaveBeenLastCalledWith('site', []);
    });
});

describe('the order of a site’s accounts in a connection and a connected site', () => {
    const rows = () => elements(mockHarness.output).filter(node => node.type === 'AccountListRow');
    const button = (id: string) =>
        elements(mockHarness.output).find(node => node.props?.testID === id);
    const selectAll = () =>
        elements(mockHarness.output)
            .find(node => node.props?.action)
            ?.props.action.onPress();
    // The trailing mark alone carries the state; the row says it through checked.
    const selectedAddresses = () =>
        rows()
            .filter(row => row.props.accessibilityState?.checked)
            .map(row => row.props.address);
    const item = { peer: {}, verify: {} } as any;
    const session = {
        topic: 'site',
        peer: {},
        verify: {},
        addresses: [address(0, 0), address(2)],
        chains: ['test-chain'],
    } as any;
    const orderedNames = ['Bots Real Proxy', 'Robin', 'Robin Proxy', 'Testnet', 'Union'];

    beforeEach(() => {
        mockStubSiteReads = true;
        mockProfile = { id: 'finney', caip2: 'test-chain' };
        mockDurable = [];
        mockWallets = ['Robin Proxy', 'Robin', 'Testnet', 'Union', 'Bots Real Proxy'].map(
            (label, index) => ({
                id: String(index),
                label,
                address: address(index),
                source: index % 2 ? 'imported' : 'created',
                createdAt: '2026-10-12',
            })
        );
        mockWallets.push(
            {
                ...mockWallets[0],
                id: 'watch',
                label: 'AAA watch',
                address: 'watch',
                source: 'viewonly',
            },
            {
                ...mockWallets[0],
                id: 'ledger',
                label: 'AAA Ledger',
                address: 'ledger',
                source: 'ledger',
            }
        );
        mockActive = mockWallets[0];
        mockWatchSigner = 'none';
    });

    afterEach(() => {
        mockStubSiteReads = false;
        mockProfile = MOCK_TESTNET;
        mockDurable = null;
    });

    it('orders proposal signers while keeping the active in-app account selected and approved', async () => {
        const original = [...mockWallets];
        mockHarness.render(() => DappProposalSheet({ item }));
        expect(rows().map(row => row.props.label)).toEqual(orderedNames);
        expect(selectedAddresses()).toEqual([address(0)]);
        await button('dapp-proposal-approve').props.onPress();
        expect(mockApprove).toHaveBeenCalledWith(item, [
            { address: address(0), name: 'Robin Proxy' },
        ]);
        expect(mockWallets).toEqual(original);
    });

    it.each(['none', 'viewonly', 'ledger'] as const)(
        'defaults to the first sorted signer when active is %s',
        source => {
            mockActive =
                source === 'none' ? null : mockWallets.find(wallet => wallet.source === source)!;
            mockHarness.render(() => DappProposalSheet({ item }));
            expect(selectedAddresses()).toEqual([address(4)]);
        }
    );

    it('keeps Select all / Deselect all and proposal payload membership', async () => {
        mockHarness.render(() => DappProposalSheet({ item }));
        selectAll();
        mockHarness.render();
        expect(selectedAddresses()).toHaveLength(5);
        // The button says how many accounts it gives.
        expect(button('dapp-proposal-approve').props.label).toBe('Connect (5)');
        selectAll();
        mockHarness.render();
        expect(selectedAddresses()).toEqual([]);
        expect(button('dapp-proposal-approve').props.disabled).toBe(true);
        expect(button('dapp-proposal-approve').props.label).toBe('Connect');
        selectAll();
        mockHarness.render();
        await button('dapp-proposal-approve').props.onPress();
        expect(mockApprove).toHaveBeenCalledWith(
            item,
            rows().map(row => ({
                address: row.props.address,
                name: row.props.label,
            }))
        );
    });

    it('orders site signers without changing granted membership, change detection or save payload', async () => {
        mockHarness.render(() => DappSiteSheet({ session, onClose: jest.fn() }));
        expect(rows().map(row => row.props.label)).toEqual(orderedNames);
        expect(selectedAddresses()).toEqual([address(0), address(2)]);
        expect(button('dapp-site-save').props.disabled).toBe(true);
        rows()[0].props.onPress();
        mockHarness.render();
        expect(button('dapp-site-save').props.disabled).toBe(false);
        rows()[0].props.onPress();
        mockHarness.render();
        expect(button('dapp-site-save').props.disabled).toBe(true);
        selectAll();
        mockHarness.render();
        button('dapp-site-save').props.onPress();
        await mockHarness.flush();
        // The save is the session's accounts and the ticked rows, each under its row's name.
        const byAddress = (a: { address: string }, b: { address: string }) =>
            a.address.localeCompare(b.address);
        const [, sent] = mockUpdate.mock.calls.at(-1);
        expect([...sent].sort(byAddress)).toEqual(
            rows()
                .map(row => ({ address: row.props.address, name: row.props.label }))
                .sort(byAddress)
        );
    });

    it.each(['proposal', 'site'] as const)(
        'uses case-insensitive numeric ordering and address ties in the %s sheet',
        sheet => {
            mockWallets = [
                { ...mockWallets[0], label: 'Wallet 10', address: 'z' },
                { ...mockWallets[1], label: 'wallet 2', address: 'b' },
                { ...mockWallets[2], label: 'WALLET 2', address: 'a' },
            ];
            mockHarness.render(() =>
                sheet === 'proposal'
                    ? DappProposalSheet({ item })
                    : DappSiteSheet({ session, onClose: jest.fn() })
            );
            expect(rows().map(row => row.props.address)).toEqual(['a', 'b', 'z']);
        }
    );

    it('lists an account signed for through a route, and one still being proven as not yet givable', async () => {
        mockWatchSigner = 'routed';
        mockHarness.render(() => DappProposalSheet({ item }));
        const watch = rows().find(row => row.props.label === 'AAA watch');
        expect(watch?.props).toMatchObject({ disabled: false });
        expect(watch?.props.note).toBeUndefined();
        expect(rows()[0].props.label).toBe('AAA watch');
        mockHarness = new ReactHookHarness();
        mockWatchSigner = 'checking';
        mockHarness.render(() => DappProposalSheet({ item }));
        const checking = rows().find(row => row.props.label === 'AAA watch');
        expect(checking?.props).toMatchObject({ note: 'Checking access…', disabled: true });
        // Ticked, an account still being proven gives the site nothing: Connect stays off.
        selectAll();
        mockHarness.render();
        selectAll();
        mockHarness.render();
        checking?.props.onPress();
        mockHarness.render();
        expect(selectedAddresses()).toEqual(['watch']);
        expect(button('dapp-proposal-approve').props.disabled).toBe(true);
        selectAll();
        mockHarness.render();
        selectAll();
        mockHarness.render();
        selectAll();
        mockHarness.render();
        expect(selectedAddresses()).not.toContain('watch');
        // A Ledger account signs for no site.
        expect(rows().some(row => row.props.label === 'AAA Ledger')).toBe(false);
    });

    it('draws the site’s accounts flat, each with its checkbox on the right, the mark alone saying chosen', () => {
        mockHarness.render(() => DappProposalSheet({ item }));
        const drawn = () =>
            elements(mockHarness.output).filter(
                node => node.type === 'AccountListRow' || node.type === 'AccountListDivider'
            );
        // One divider between rows, none above the first.
        expect(drawn().map(node => node.type)).toEqual(
            orderedNames.flatMap((_, index) =>
                index === 0 ? ['AccountListRow'] : ['AccountListDivider', 'AccountListRow']
            )
        );
        const marks = () =>
            rows().map(row => ({
                variant: row.props.variant,
                leading: row.props.leading,
                selected: row.props.selected,
                role: row.props.accessibilityRole,
                mark: row.props.trailing.type,
                matches: row.props.trailing.props.checked === row.props.accessibilityState.checked,
            }));
        const expected = orderedNames.map(() => ({
            variant: undefined,
            leading: undefined,
            selected: undefined,
            role: 'checkbox',
            mark: 'CheckboxMark',
            matches: true,
        }));
        expect(marks()).toEqual(expected);
        expect(rows().map(row => row.props.trailing.props.checked)).toEqual([
            false,
            false,
            true,
            false,
            false,
        ]);

        rows()[0].props.onPress();
        mockHarness.render();
        expect(marks()).toEqual(expected);
        expect(rows()[0].props.trailing.props.checked).toBe(true);
    });
});

describe('a site’s transaction for a key account: the route door', () => {
    /**
     * The key account's route door: the sheet shows it only when the session declared the
     * request carries wST (the standard withSignedTransaction); the default stays the own key
     * with the site's nonce
     * series; routed signing only by explicit choice, said with its nonce consequence.
     */
    const mockChoosePrefix = jest.fn();
    const mockChooseOwnKey = jest.fn();
    const T = `0x${'11'.repeat(32)}`;
    const P = `0x${'22'.repeat(32)}`;
    const hop = { kind: 'proxy' as const, real: T, delegate: P, proxyType: 'Any', delay: 0 };
    /** What the mocked useSigningRoute serves; tests reshape it between renders. */
    const mockRoute = {
        face: { kind: 'slider' as const, icon: true },
        chosenHops: null as readonly unknown[] | null,
        fold: { account: T, edges: [] },
        routes: [] as unknown[],
        result: null as unknown,
        shown: null as unknown,
    };

    function elements(node: any): any[] {
        if (node === null || typeof node !== 'object') return [];
        if (Array.isArray(node)) return node.flatMap(elements);
        return [node, ...elements(node.props?.children), ...elements(node.props?.footer)];
    }
    const all = () => elements(mockHarness.output);
    const ofType = (type: string) => all().filter(node => node.type === type);
    const withTestID = (id: string) => all().find(node => node.props?.testID === id);

    const keyRow: StoredWallet = {
        id: 'kept',
        label: 'Kept',
        source: 'created',
        address: encodeAddress(new Uint8Array(32).fill(0x11), 42),
        createdAt: '2026-10-01T00:00:00.000Z',
    };

    const transactionRequest = (withSignedTransaction?: boolean) =>
        ({
            kind: 'request',
            id: 1,
            topic: 'site',
            chainId: MOCK_CHAIN,
            method: 'polkadot_signTransaction',
            params: {
                address: keyRow.address,
                transactionPayload: {
                    address: keyRow.address,
                    genesisHash: MOCK_GENESIS,
                    method: '0x0000',
                    tip: '0x00',
                    nonce: '0x00',
                    specVersion: '0x01',
                    transactionVersion: '0x01',
                    ...(withSignedTransaction !== undefined ? { withSignedTransaction } : {}),
                },
            },
            peer: {},
            verify: {},
            expiryTimestamp: null,
        }) as any;

    beforeEach(() => {
        jest.clearAllMocks();
        mockHarness = new ReactHookHarness();
        mockActive = undefined;
        mockSessionAddresses = null;
        mockRealOffersAndHeld = true;
        mockStillWaiting = async () => true;
        mockRouteServed = () => ({
            choosePrefix: mockChoosePrefix,
            chooseOwnKey: mockChooseOwnKey,
            thresholdOf: () => null,
            accountKindOf: () => 'account',
            ...mockRoute,
        });
        // The site's call, read for the pures it creates: none here.
        (mockClient as any).callTreeOf = jest.fn(async (hex: string) => ({
            pallet: 'Balances',
            call: 'transfer',
            hex,
            inner: [],
        }));
        mockWallets = [keyRow];
        mockRoute.face = { kind: 'slider', icon: true };
        mockRoute.chosenHops = null;
        mockRoute.routes = [];
        mockRoute.result = null;
        mockRoute.shown = null;
        mockClient.checkExternalPayloadCurrent.mockResolvedValue({
            currentBlock: 1,
            deathBlock: 65,
        });
        mockClient.decodeCallHex.mockResolvedValue({
            status: 'decoded',
            call: { pallet: 'System', call: 'remark', inner: [] },
        });
        mockClient.readCallHex.mockResolvedValue({
            status: 'read',
            call: { pallet: 'System', call: 'remark', args: [] },
        });
        mockClient.getRuntimeVersion.mockResolvedValue({ specVersion: 1, transactionVersion: 1 });
    });

    afterEach(() => {
        mockActive = null;
        mockSessionAddresses = [];
        mockRealOffersAndHeld = false;
        mockRouteServed = () => ({});
        mockStillWaiting = undefined;
        delete (mockClient as any).callTreeOf;
    });

    const render = (withSignedTransaction?: boolean) =>
        mockHarness.render(() =>
            DappTransactionSheet({ item: transactionRequest(withSignedTransaction) })
        );

    describe('the key account’s route door', () => {
        it('shows no door without wST', async () => {
            render();
            await mockHarness.flush();
            expect(ofType('SwipeToConfirm')[0]?.props.trailingAction).toBeUndefined();
        });

        it('opens the chooser from the slide under wST, naming the nonce consequence', async () => {
            render(true);
            await mockHarness.flush();
            const pen = ofType('SwipeToConfirm')[0]?.props.trailingAction;
            expect(pen).toMatchObject({ testID: 'dapp-tx-door-pen' });
            pen.onPress();
            await mockHarness.flush();
            expect(ofType('RouteChooserBody')).toHaveLength(1);
            const nonceLine = all().find(node =>
                String(node.props?.children ?? '').includes('its own nonce')
            );
            expect(nonceLine).toBeDefined();
            expect(withTestID('dapp-tx-swipe')).toBeUndefined();
        });

        it('a slide without a pick signs the site’s own bytes, whatever default is stored', async () => {
            mockSignPayloadForSite.mockResolvedValue({
                signature: '0x00',
                signedExtrinsic: '0x84',
            });
            mockRespond.mockResolvedValue('delivered');
            render(true);
            await mockHarness.flush();
            await ofType('SwipeToConfirm')[0].props.onConfirm();
            expect(mockSignPayloadForSite).toHaveBeenCalledWith(
                keyRow.address,
                expect.objectContaining({ nonce: '0x00' }),
                expect.any(String)
            );
        });

        it('a picked route turns the request routed; the own key picked turns it back', async () => {
            render(true);
            await mockHarness.flush();
            ofType('SwipeToConfirm')[0].props.trailingAction.onPress();
            await mockHarness.flush();
            // The chooser's primary hands its pick to the hook, and the sheet re-renders routed.
            mockRouteDraft.result.mockReturnValueOnce({
                prefix: [hop],
                route: { hops: [hop] },
                changed: true,
                keep: null,
            } as never);
            mockRoute.chosenHops = [hop];
            ofType('RouteChooserFooter')[0].props.onUse();
            await mockHarness.flush();
            expect(mockChoosePrefix).toHaveBeenCalledWith([hop]);
            // The primary closed the chooser: back on the request, the routed machinery stands (no
            // site nonce row shows).
            expect(typeof ofType('BottomModal')[0].props.title).toBe('string');
            const nonceRow = () => ofType('DetailsRow').some(row => row.props.label === 'Nonce');
            expect(nonceRow()).toBe(false);
            // The own key picked in the chooser: the hook is told so, and the plain review and the
            // site's series stand again.
            ofType('SwipeToConfirm')[0].props.trailingAction.onPress();
            await mockHarness.flush();
            mockRouteDraft.result.mockReturnValueOnce({
                prefix: [],
                route: { hops: [] },
                changed: true,
                keep: null,
            } as never);
            ofType('RouteChooserFooter')[0].props.onUse();
            await mockHarness.flush();
            expect(mockChooseOwnKey).toHaveBeenCalledTimes(1);
            mockRoute.chosenHops = [];
            mockHarness.render(() => DappTransactionSheet({ item: transactionRequest(true) }));
            await mockHarness.flush();
            expect(nonceRow()).toBe(true);
            expect(withTestID('dapp-tx-swipe')).toBeDefined();
        });
    });

    it('wears the account’s badge on the review, and on the routed review its pick turns it to', async () => {
        const badges = () =>
            ofType('AccountListRow').map(row => [
                row.props.badge?.type,
                row.props.badge?.props.wallet,
            ]);
        render(true);
        await mockHarness.flush();
        expect(badges()).toEqual([['AccountBadge', keyRow]]);
        ofType('SwipeToConfirm')[0].props.trailingAction.onPress();
        await mockHarness.flush();
        mockRouteDraft.result.mockReturnValueOnce({
            prefix: [hop],
            route: { hops: [hop] },
            changed: true,
            keep: null,
        } as never);
        mockRoute.chosenHops = [hop];
        ofType('RouteChooserFooter')[0].props.onUse();
        await mockHarness.flush();
        // Routed now: no site nonce row, and the same account under its badge.
        expect(ofType('DetailsRow').some(row => row.props.label === 'Nonce')).toBe(false);
        expect(badges()).toEqual([['AccountBadge', keyRow]]);
    });

    describe('a route that waits, started in TAOApp (4002)', () => {
        const routedRow: StoredWallet = {
            id: 'waits',
            label: 'Waits',
            source: 'viewonly',
            address: encodeAddress(new Uint8Array(32).fill(0x44), 42),
            createdAt: '2026-10-01T00:00:00.000Z',
        };
        const extrinsicHash = `0x${'ab'.repeat(32)}`;

        it('tells the site the hash of what it sent and the blocks it may land in', async () => {
            mockWallets = [routedRow];
            mockRoute.result = {
                ok: true,
                plan: {
                    route: {
                        hops: [hop],
                        modes: ['collect'],
                        stages: [{ method: { pallet: 'Multisig', call: 'as_multi', args: {} } }],
                    },
                    leaf: { id: keyRow.id, address: keyRow.address },
                    preimages: [],
                    specVersion: 1,
                },
            };
            (mockClient as any).encodeCallAsHex = jest.fn(async () => '0x0101');
            mockSignRoute.mockImplementation(async (input: any) => {
                await input.beforePublish({
                    id: extrinsicHash,
                    extrinsicHash,
                    signedValidity: { version: 1, firstValidBlock: 100, lastValidBlock: 131 },
                });
                input.onStatus('accepted');
                return { status: 'accepted' };
            });
            const item = transactionRequest(true);
            item.params.address = routedRow.address;
            item.params.transactionPayload.address = routedRow.address;
            mockHarness.render(() => DappTransactionSheet({ item }));
            await mockHarness.flush();
            await ofType('SwipeToConfirm')[0].props.onConfirm();
            await mockHarness.flush();
            expect(mockRefuse).toHaveBeenCalledTimes(1);
            expect(mockRefuse.mock.calls[0][1]).toEqual({
                code: 4002,
                message: 'Started in TAOApp. Follow it in Pending.',
                data: {
                    reason: 'started-in-app',
                    extrinsicHash,
                    firstValidBlock: 100,
                    lastValidBlock: 131,
                },
            });
            delete (mockClient as any).encodeCallAsHex;
        });
    });

    describe('what a site is told when a routed account’s request is refused (§7.3)', () => {
        const routedRow: StoredWallet = {
            id: 'routed',
            label: 'Routed',
            source: 'viewonly',
            address: encodeAddress(new Uint8Array(32).fill(0x33), 42),
            createdAt: '2026-10-01T00:00:00.000Z',
        };
        const refusedWith = async () => {
            mockWallets = [routedRow];
            const item = transactionRequest(true);
            item.params.address = routedRow.address;
            item.params.transactionPayload.address = routedRow.address;
            mockHarness.render(() => DappTransactionSheet({ item }));
            await mockHarness.flush();
            ofType('BottomModal')[0].props.onClose();
            return mockRefuse.mock.calls[0]?.[1];
        };

        it('says a raw failure only as declined: the reason stays in the app', async () => {
            mockClient.getRuntimeVersion.mockRejectedValue(
                new Error('RPC: connection reset by peer')
            );
            expect(await refusedWith()).toEqual({ code: 4000, message: 'Declined in TAOApp.' });
        });

        it('passes on what the site can act on, as it is', async () => {
            mockClient.getRuntimeVersion.mockResolvedValue({
                specVersion: 2,
                transactionVersion: 1,
            });
            expect(await refusedWith()).toEqual({
                code: 4000,
                message: 'The chain runtime changed. Ask the site for a fresh transaction.',
            });
        });
    });
});

describe('a site’s transaction for a Ledger account', () => {
    /**
     * A Ledger account signs a site's transaction on its device: its sheet reaches the
     * review, the slide goes to the device path — never the in-app key's — and the device's wait
     * can be cancelled. Without its device named, the sheet says to connect it first.
     */

    function elements(node: any): any[] {
        if (node === null || typeof node !== 'object') return [];
        if (Array.isArray(node)) return node.flatMap(elements);
        return [node, ...elements(node.props?.children), ...elements(node.props?.footer)];
    }
    const all = () => elements(mockHarness.output);
    const ofType = (type: string) => all().filter(node => node.type === type);
    const withTestID = (id: string) => all().find(node => node.props?.testID === id);

    const LEDGER_KEY = `0x${'11'.repeat(32)}`;
    const ledger = (deviceId?: string): StoredWallet => ({
        id: 'ledger-1',
        label: 'Ledger',
        source: 'ledger',
        address: encodeAddress(new Uint8Array(32).fill(0x11), 42),
        createdAt: '2026-10-01T00:00:00.000Z',
        ledger: {
            version: 1,
            protocol: 'generic',
            app: LEDGER_APP_NAME,
            cryptoType: 'ed25519',
            ss58Prefix: 42,
            accountIndex: 0,
            addressOffset: 0,
            derivationPath: "m/44'/354'/0'/0'/0'",
            publicKey: LEDGER_KEY,
            ...(deviceId ? { deviceId } : {}),
        },
    });

    const transactionRequest = (address: string, withSignedTransaction = true) =>
        ({
            kind: 'request',
            id: 1,
            topic: 'site',
            chainId: MOCK_CHAIN,
            method: 'polkadot_signTransaction',
            params: {
                address,
                transactionPayload: {
                    address,
                    genesisHash: MOCK_GENESIS,
                    method: '0x0000',
                    tip: '0x00',
                    nonce: '0x00',
                    specVersion: '0x01',
                    transactionVersion: '0x01',
                    // The device signs only its own metadata digest: a site must take the
                    // rebuilt transaction back.
                    withSignedTransaction,
                },
            },
            peer: {},
            verify: {},
        }) as any;

    beforeEach(() => {
        jest.clearAllMocks();
        mockHarness = new ReactHookHarness();
        mockActive = undefined;
        mockSessionAddresses = null;
        mockRealOffersAndHeld = true;
        // The site's call, read for the pures it creates: none here.
        (mockClient as any).callTreeOf = jest.fn(async (hex: string) => ({
            pallet: 'Balances',
            call: 'transfer',
            hex,
            inner: [],
        }));
        mockWallets = [ledger('device-1')];
        mockClient.checkExternalPayloadCurrent.mockResolvedValue({
            currentBlock: 1,
            deathBlock: 65,
        });
        mockClient.decodeCallHex.mockResolvedValue({
            status: 'decoded',
            call: { pallet: 'System', call: 'remark', inner: [] },
        });
        mockClient.readCallHex.mockResolvedValue({ status: 'undecodable', reason: 'call-unknown' });
        mockClient.getRuntimeVersion.mockResolvedValue({ specVersion: 1, transactionVersion: 1 });
    });

    afterEach(() => {
        mockActive = null;
        mockSessionAddresses = [];
        mockRealOffersAndHeld = false;
        mockRouteServed = () => ({});
        mockStillWaiting = undefined;
        delete (mockClient as any).callTreeOf;
    });

    describe('a site’s transaction for a Ledger account', () => {
        it('refuses a request that does not take the signed transaction back', async () => {
            const row = mockWallets[0];
            mockHarness.render(() =>
                DappTransactionSheet({ item: transactionRequest(row.address, false) })
            );
            await mockHarness.flush();
            expect(ofType('SwipeToConfirm')).toHaveLength(0);
            const refused = withTestID('dapp-tx-refused');
            expect(refused?.props.text).toContain('withSignedTransaction');
            expect(mockSignSitePayloadOnLedger).not.toHaveBeenCalled();
        });

        it('reaches the review and signs on the device, never with an in-app key', async () => {
            const row = mockWallets[0];
            mockSignSitePayloadOnLedger.mockResolvedValue({
                signature: '0x00',
                signedExtrinsic: '0x84',
            });
            mockRespond.mockResolvedValue('delivered');
            mockHarness.render(() =>
                DappTransactionSheet({ item: transactionRequest(row.address) })
            );
            await mockHarness.flush();
            const swipe = ofType('SwipeToConfirm')[0];
            expect(swipe).toBeDefined();
            await swipe.props.onConfirm();
            expect(mockSignSitePayloadOnLedger).toHaveBeenCalledWith(
                row.address,
                expect.objectContaining({ address: row.address }),
                expect.any(String),
                expect.objectContaining({ signal: expect.anything() })
            );
            expect(mockSignPayloadForSite).not.toHaveBeenCalled();
            expect(mockRespond).toHaveBeenCalledWith(expect.anything(), {
                signature: '0x00',
                signedTransaction: '0x84',
            });
        });

        it('offers the device wait a cancel, which aborts the signature', async () => {
            const row = mockWallets[0];
            let abort: AbortSignal | null = null;
            mockSignSitePayloadOnLedger.mockImplementation(
                (_address: string, _payload: unknown, _prompt: string, options: any) =>
                    new Promise((_resolve, reject) => {
                        abort = options.signal;
                        // The device flow reports: only then is there something to cancel.
                        options.onProgress('connecting');
                        options.signal.addEventListener('abort', () =>
                            reject(new Error('cancelled'))
                        );
                    })
            );
            mockHarness.render(() =>
                DappTransactionSheet({ item: transactionRequest(row.address) })
            );
            await mockHarness.flush();
            const confirm = ofType('SwipeToConfirm')[0].props.onConfirm();
            await mockHarness.flush();
            const cancel = withTestID('dapp-tx-ledger-cancel');
            expect(cancel).toBeDefined();
            cancel.props.onPress();
            await confirm;
            expect(abort!.aborted).toBe(true);
            expect(mockRespond).not.toHaveBeenCalled();
        });

        it('says to connect the device first when none is named for the account', async () => {
            mockWallets = [ledger()];
            mockHarness.render(() =>
                DappTransactionSheet({ item: transactionRequest(mockWallets[0].address) })
            );
            await mockHarness.flush();
            expect(ofType('SwipeToConfirm')).toEqual([]);
            const refusal = all().find(node =>
                String(node.props?.text ?? '').includes('Connect this Ledger account once')
            );
            expect(refusal).toBeDefined();
            expect(mockSignSitePayloadOnLedger).not.toHaveBeenCalled();
        });
    });
});
