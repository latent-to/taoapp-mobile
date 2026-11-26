/**
 * Account details' routes, read in the background: after the arrival, once per account at a
 * time, the last answer kept and shown while the next is read, the standing not read again
 * within a minute, the chooser always reading.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
const mockPlan = jest.fn();
const mockDeferred: Array<() => void> = [];

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('@/src/lib/when-idle', () => ({
    runWhenIdle: (task: () => void) => {
        mockDeferred.push(task);
        return { cancel: () => undefined };
    },
}));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ generation: 1 }) }));
jest.mock('@/src/hooks/useAccountSigning', () => ({
    useAccountSigning: () => ({ planRoute: (...args: unknown[]) => mockPlan(...args) }),
}));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ wallets: [] }) }));
jest.mock('@/src/hooks/useSigningRouteReach', () => ({ walletsSignature: () => 'keys' }));

import { useAccountRoutes, type AccountRoutesNeed } from '@/src/hooks/useAccountRoutes';

const fold = { account: '', signsAtOnce: false, signsAlone: false, edges: [] };
const plan = { ok: true, plan: { routes: [], fold, truncated: false } };
const account = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;

async function mount(address: string, need: AccountRoutesNeed) {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => useAccountRoutes(address, need));
    return (await mockHarness.flush()) as ReturnType<typeof useAccountRoutes>;
}
async function runDeferred() {
    while (mockDeferred.length > 0) mockDeferred.shift()!();
    await Promise.resolve();
    await Promise.resolve();
    mockHarness.render();
    return (await mockHarness.flush()) as ReturnType<typeof useAccountRoutes>;
}

beforeEach(() => {
    mockPlan.mockReset();
    mockDeferred.length = 0;
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
    mockHarness.unmount();
    jest.restoreAllMocks();
});

describe('an account’s routes in Account details', () => {
    it('reads only after the arrival, then keeps the answer for the next opening', async () => {
        mockPlan.mockResolvedValue(plan);
        const first = await mount(account(1), 'standing');
        expect(first.routes.status).toBe('loading');
        expect(mockPlan).not.toHaveBeenCalled();
        expect((await runDeferred()).routes).toMatchObject({ status: 'ready', whole: true });
        expect(mockPlan).toHaveBeenCalledTimes(1);

        // The page again within the minute: the answer at once, nothing read.
        mockHarness.unmount();
        const again = await mount(account(1), 'standing');
        expect(again.routes.status).toBe('ready');
        expect(mockDeferred).toHaveLength(0);
        expect(mockPlan).toHaveBeenCalledTimes(1);
    });

    it('reads again for the chooser, the last answer standing meanwhile and through a failure', async () => {
        mockPlan.mockResolvedValue(plan);
        await mount(account(2), 'standing');
        await runDeferred();
        mockHarness.unmount();
        mockPlan.mockRejectedValue(new Error('offline'));
        const chooser = await mount(account(2), 'chooser');
        expect(chooser.routes.status).toBe('ready');
        expect((await runDeferred()).routes.status).toBe('ready');
        expect(mockPlan).toHaveBeenCalledTimes(2);
    });

    it('says a failed read only when there is no answer to stand on', async () => {
        mockPlan.mockRejectedValue(new Error('offline'));
        await mount(account(3), 'standing');
        expect((await runDeferred()).routes.status).toBe('failed');
    });

    it('reads nothing when nothing needs it', async () => {
        await mount(account(4), 'none');
        expect(mockDeferred).toHaveLength(0);
    });
});
