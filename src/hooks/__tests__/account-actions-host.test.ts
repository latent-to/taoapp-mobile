/**
 * The host of an account's actions sheet opens it only on a tap made once its rows are decided
 * (the recovery package read, or its read failed): a tap before that opens nothing, and none is
 * held to open the sheet later by itself.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { RecoveryPackageRead } from '@/src/hooks/useRecoveryPackage';
import { emptyRecoveryPackage } from '@/src/lib/wallet-recovery';

let mockHarness: ReactHookHarness<ReturnType<typeof useAccountActionsHost>>;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn() }),
    useRoute: () => ({ key: 'Accounts' }),
}));
// Where a row leads is not this unit's: only which sheet is open.
jest.mock('@/src/components/proxy/PureMetadataActions', () => ({
    useShareMetadata: () => jest.fn(),
}));
jest.mock('@/src/contexts/action-modals', () => ({ useActionModals: () => ({}) }));
jest.mock('@/src/hooks/useAsAccount', () => ({ useAsAccount: () => jest.fn() }));
jest.mock('@/src/hooks/useChainWayOut', () => ({ useChainWayOut: () => jest.fn() }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ wallets: [], activeWallet: null }),
}));

const { useAccountActionsHost } =
    require('@/src/hooks/useAccountActionsHost') as typeof import('@/src/hooks/useAccountActionsHost');

const unread: RecoveryPackageRead = { pkg: undefined, failed: false };
const read: RecoveryPackageRead = { pkg: emptyRecoveryPackage(), failed: false };
const failed: RecoveryPackageRead = { pkg: undefined, failed: true };

function mountHost(first: RecoveryPackageRead) {
    let recovery = first;
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => useAccountActionsHost({ rename: jest.fn(), recovery }));
    return {
        host: () => mockHarness.output,
        tap: (walletId: string) => {
            mockHarness.output.open(walletId);
            mockHarness.render();
        },
        reads: (next: RecoveryPackageRead) => {
            recovery = next;
            mockHarness.render();
        },
    };
}

describe('the account actions host', () => {
    afterEach(() => mockHarness.unmount());

    it('opens nothing on a tap before the package is read, and holds none for later', () => {
        const { host, tap, reads } = mountHost(unread);
        expect(host().ready).toBe(false);
        tap('a');
        expect(host().actionsFor).toBeNull();
        // The read lands: the early tap does not open the sheet by itself.
        reads(read);
        expect(host().ready).toBe(true);
        expect(host().actionsFor).toBeNull();
        tap('a');
        expect(host().actionsFor).toBe('a');
    });

    it('opens once the read failed, its rows decided without it', () => {
        const { host, tap } = mountHost(failed);
        expect(host().ready).toBe(true);
        tap('b');
        expect(host().actionsFor).toBe('b');
    });

    it('closes the sheet when the package stops being read, and never reopens it by itself', () => {
        const { host, tap, reads } = mountHost(read);
        tap('a');
        expect(host().actionsFor).toBe('a');
        reads(unread);
        expect(host().actionsFor).toBeNull();
        reads(read);
        expect(host().actionsFor).toBeNull();
    });

    it('closes the sheet it opened', () => {
        const { host, tap } = mountHost(read);
        tap('a');
        host().close();
        mockHarness.render();
        expect(host().actionsFor).toBeNull();
    });
});
