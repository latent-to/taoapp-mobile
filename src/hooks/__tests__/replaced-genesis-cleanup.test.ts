import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<void>;
let mockResume: () => Promise<void> = async () => undefined;
const mockEnd = jest.fn(async (_profile: unknown) => undefined);

jest.mock('@/src/lib/when-idle', () => ({
    runWhenIdle: (task: () => void) => {
        task();
        return { cancel: () => undefined };
    },
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('@/src/lib/walletconnect/dapp-wallet-service', () => ({
    readmitDappRequests: () => undefined,
    requestLeftToSheet: () => null,
    resumeDappWalletIfConnected: () => mockResume(),
    endSessionsOfReplacedGenesis: (profile: unknown) => mockEnd(profile),
}));

import { useReplacedGenesisCleanup } from '../useReplacedGenesisCleanup';

const nodeA = { kind: 'custom' as const, caip2: 'polkadot:aaaa' };
const nodeB = { kind: 'custom' as const, caip2: 'polkadot:bbbb' };

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockEnd.mockClear();
    mockResume = async () => undefined;
});

describe("ending the sessions a node's new genesis leaves behind", () => {
    it('ends them for the network in view once the wallet has resumed', async () => {
        mockHarness.render(() => useReplacedGenesisCleanup(true, nodeA));
        await mockHarness.flush();
        expect(mockEnd).toHaveBeenCalledWith(nodeA);
    });

    it('ends nothing for a network switched away from while its resume was slow', async () => {
        let finishA: () => void = () => undefined;
        mockResume = () => new Promise<void>(resolve => (finishA = resolve));
        mockHarness.render(() => useReplacedGenesisCleanup(true, nodeA));
        mockResume = async () => undefined;
        mockHarness.render(() => useReplacedGenesisCleanup(true, nodeB));
        await mockHarness.flush();
        finishA();
        await mockHarness.flush();
        expect(mockEnd).toHaveBeenCalledTimes(1);
        expect(mockEnd).toHaveBeenCalledWith(nodeB);
    });

    it('does nothing where sites cannot connect', async () => {
        mockHarness.render(() => useReplacedGenesisCleanup(false, nodeA));
        await mockHarness.flush();
        expect(mockEnd).not.toHaveBeenCalled();
    });
});
