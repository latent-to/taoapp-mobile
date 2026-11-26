import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { useAccountProxyState as Hook } from '../useAccountProxyState';

let mockHarness: ReactHookHarness<ReturnType<typeof Hook>>;
let mockLanded: (() => void) | null;
const mockRead = jest.fn();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (initial: unknown) => mockHarness.useState(initial),
    useCallback: (fn: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(fn, deps),
}));
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: (effect: () => void | (() => void)) => mockHarness.useEffect(effect, [effect]),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ generation: 1 }) }));
jest.mock('@/src/hooks/usePendingAccounts', () => ({
    useReadPendingWhenLanded: (read: () => void) => {
        mockLanded = read;
    },
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: () => 'scope',
    registerNetworkKeyedCaches: () => undefined,
    networkCacheKey: (_scope: string, account: string) => `finney:${account}`,
    networkKeyIsFor: () => true,
}));
jest.mock('@/src/lib/proxy-relations', () => ({ publicKeyOf: (address: string) => address }));
jest.mock('@/src/lib/subtensor-client-owner', () => ({ getActiveSubtensorClient: () => ({}) }));
jest.mock('@/src/lib/proxy-account-state', () => ({
    readAccountProxyState: (...args: unknown[]) => mockRead(...args),
}));

const { useAccountProxyState } = require('../useAccountProxyState') as {
    useAccountProxyState: typeof Hook;
};
const picture = (delegates: number) => ({ genesisHash: '0xfinney', delegates });

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockLanded = null;
    mockRead.mockReset();
});
afterEach(() => mockHarness.unmount());

it('reads again once a signature of this phone is final, and shows what that read found', async () => {
    // On focus the finalized block does not hold the relation just added yet.
    mockRead.mockResolvedValueOnce(picture(0));
    mockHarness.render(() => useAccountProxyState('alice'));
    expect((await mockHarness.flush()).data).toEqual(picture(0));
    expect(mockRead).toHaveBeenCalledTimes(1);

    // The block it landed in is final: one more read, which now holds it.
    mockRead.mockResolvedValueOnce(picture(1));
    mockLanded!();
    expect((await mockHarness.flush()).data).toEqual(picture(1));
    expect(mockRead).toHaveBeenCalledTimes(2);
});
