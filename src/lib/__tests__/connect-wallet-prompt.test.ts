import {
    ACCOUNT_NEEDED_LABEL,
    accountPromptLabel,
    resolveConnectWalletDestination,
} from '@/src/lib/connect-wallet-prompt';
import { getSwapCtaState } from '@/src/lib/swap/cta';
import { resolveSendForm } from '@/src/lib/send-transfer';

describe('account prompt', () => {
    it('offers to add an account when there is none, and to choose one otherwise', () => {
        expect(accountPromptLabel(0)).toBe('Add account');
        expect(accountPromptLabel(1)).toBe('Choose account');
        expect(accountPromptLabel(5)).toBe('Choose account');
    });

    it('never asks to connect a wallet: the app is the wallet', () => {
        for (const count of [0, 1, 3]) expect(accountPromptLabel(count)).not.toMatch(/wallet/i);
    });

    it('opens the AddAccount page when no accounts exist yet', () => {
        expect(resolveConnectWalletDestination(0)).toBe('add');
    });

    it('opens the switcher when accounts exist', () => {
        expect(resolveConnectWalletDestination(1)).toBe('switcher');
        expect(resolveConnectWalletDestination(5)).toBe('switcher');
    });
});

import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { LedgerOperationError } from '@/src/types/ledger';
let mockHarness: ReactHookHarness<any>;
const mockReconnect = jest.fn();
const mockToast = jest.fn();
const mockSheet = jest.fn();
const mockAdd = jest.fn();
const mockConnectLedger = jest.fn();
let mockWallet: any;
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (effect: () => void | (() => void), deps: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    View: 'View',
    Text: 'Text',
    TouchableOpacity: 'Button',
    ActivityIndicator: 'Spinner',
}));
jest.mock('@/src/lib/storage', () => ({}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({
        colors: {
            accent: { primary: '#597196' },
            background: { primary: '#f4f3ef' },
            text: { primary: '#1a1a1a' },
            ledger: { primary: '#8086c4', on: '#1a1a1a' },
        },
    }),
}));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => mockWallet }));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));
jest.mock('@/src/contexts/action-modals', () => ({
    useActionModals: () => ({
        openAccountSheet: mockSheet,
        openAddAccount: mockAdd,
        openConnectLedger: mockConnectLedger,
    }),
}));
const { ConnectWalletPrompt } = require('@/src/components/ConnectWalletPrompt');
const button = () => mockHarness.output.props.children.props;
const render = (host?: () => void, ledgerHost?: (walletId: string) => void) =>
    mockHarness.render(() =>
        ConnectWalletPrompt({ onRequestAccountSheet: host, onRequestLedgerConnect: ledgerHost })
    );
beforeEach(() => {
    jest.clearAllMocks();
    mockReconnect.mockReset().mockResolvedValue('address');
    mockWallet = {
        wallets: [{}],
        activeWallet: { id: 'a', source: 'ledger', ledger: { deviceId: 'd1' } },
        isConnecting: false,
        reconnect: mockReconnect,
    };
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

it.each([
    ['created', 0, 'add'],
    ['imported', 1, 'switcher'],
    ['viewonly', 1, 'host'],
])('preserves %s account entry via %s', async (source, count, destination) => {
    mockWallet.activeWallet.source = source;
    mockWallet.wallets = Array(count).fill({});
    const host = jest.fn();
    render(destination === 'host' ? host : undefined);
    expect(button().accessibilityLabel).toBe(accountPromptLabel(count));
    button().onPress();
    await mockHarness.flush();
    expect(
        destination === 'host' ? host : destination === 'add' ? mockAdd : mockSheet
    ).toHaveBeenCalledTimes(1);
    expect(mockReconnect).not.toHaveBeenCalled();
});
it('connects the selected Ledger inside a modal without opening any account chooser', async () => {
    const host = jest.fn();
    render(host);
    expect(button().accessibilityLabel).toBe('Connect Ledger');
    expect(button().children[0].props.name).toBe('ledger');
    expect(button().style[1].backgroundColor).toBe('#8086c4');
    expect(button().children[0].props.color).toBe('#1a1a1a');
    button().onPress();
    button().onPress();
    await mockHarness.flush();
    expect(mockReconnect).toHaveBeenCalledTimes(1);
    expect(mockReconnect).toHaveBeenCalledWith();
    expect(host).not.toHaveBeenCalled();
    expect(mockSheet).not.toHaveBeenCalled();
    expect(mockAdd).not.toHaveBeenCalled();
});
it.each(['disconnected', 'unlock-device', 'open-app'])(
    'announces accessible pending progress while %s',
    async status => {
        const held = Promise.withResolvers<string>();
        mockReconnect.mockReturnValue(held.promise);
        render();
        button().onPress();
        await mockHarness.flush();
        expect(button().accessibilityState).toEqual({ disabled: true, busy: true });
        expect(button().children[0].type).toBe('Spinner');
        mockWallet.isConnecting = true;
        mockWallet.ledgerConnection = { status };
        mockHarness.render();
        expect(button().accessibilityLabel).toBe(
            status === 'open-app'
                ? 'Open Polkadot'
                : status === 'unlock-device'
                  ? 'Unlock Ledger'
                  : 'Connecting Ledger…'
        );
        held.resolve('address');
        mockWallet.isConnecting = false;
        await mockHarness.flush();
        expect(button().accessibilityLabel).toBe('Connect Ledger');
    }
);
it.each(['current', 'switch', 'unmount', 'cancelled'])(
    'handles rejected reconnect with %s ownership',
    async outcome => {
        const held = Promise.withResolvers<string>();
        mockReconnect.mockReturnValue(held.promise);
        render();
        button().onPress();
        await mockHarness.flush();
        if (outcome === 'switch') {
            mockWallet.activeWallet = { id: 'b', source: 'created' };
            mockHarness.render();
        }
        if (outcome === 'unmount') mockHarness.unmount();
        const error = new LedgerOperationError(
            outcome === 'cancelled' ? 'cancelled' : 'permission-denied'
        );
        held.reject(error);
        if (outcome === 'unmount') await new Promise<void>(resolve => setImmediate(resolve));
        else await mockHarness.flush();
        expect(mockToast).toHaveBeenCalledTimes(outcome === 'current' ? 1 : 0);
        if (outcome === 'current') {
            expect(mockToast).toHaveBeenCalledWith(error.message, { type: 'error' });
            expect(button().disabled).toBe(false);
        }
    }
);
it.each(['screen', 'modal'])(
    'sends a Ledger that has never connected here to Connect Ledger from a %s',
    async host => {
        mockWallet.activeWallet = { id: 'a', source: 'ledger', ledger: {} };
        const ledgerHost = jest.fn();
        render(undefined, host === 'modal' ? ledgerHost : undefined);
        expect(button().accessibilityLabel).toBe('Connect Ledger');
        button().onPress();
        await mockHarness.flush();
        // Reconnecting would fail: there is no saved device to reach.
        expect(mockReconnect).not.toHaveBeenCalled();
        expect(host === 'modal' ? ledgerHost : mockConnectLedger).toHaveBeenCalledWith('a');
        expect(host === 'modal' ? mockConnectLedger : ledgerHost).not.toHaveBeenCalled();
    }
);

describe('form button without an account to act with', () => {
    it('names the state, never an action that contradicts the prompt under it', () => {
        expect(ACCOUNT_NEEDED_LABEL).toBe('Account needed');
        for (const count of [0, 1, 3]) {
            expect(ACCOUNT_NEEDED_LABEL).not.toBe(accountPromptLabel(count));
        }
    });

    it('is what Swap and Send say while no account can sign', () => {
        const swap = getSwapCtaState({ canSign: false, signBlockedBy: 'connect' } as Parameters<
            typeof getSwapCtaState
        >[0]);
        expect(swap.label).toBe(ACCOUNT_NEEDED_LABEL);
        const send = resolveSendForm({
            blockedBy: 'connect',
            balance: 'ready',
            recipient: 'none',
            amountRao: 0n,
            fee: 'ready',
            exceedsBalance: false,
            recipientShortfallRao: null,
            formatRao: rao => rao.toString(),
        });
        expect(send).toMatchObject({
            status: 'blocked',
            issue: { reason: 'connect', label: ACCOUNT_NEEDED_LABEL },
        });
    });
});
