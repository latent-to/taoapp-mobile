import {
    resolveSwapPageStatus,
    shouldShowSwapHeaderBalance,
    type SwapBalancesSourceInput,
    type SwapPageStatus,
    type SwapSubnetsSourceInput,
} from '../swap/page-status';

const balancesSource = (
    overrides: Partial<SwapBalancesSourceInput> = {}
): SwapBalancesSourceInput => ({
    walletHydrated: true,
    hasActiveWallet: true,
    hasVisibleCurrentSnapshot: false,
    liveReadFailed: false,
    ...overrides,
});

const backendSubnets = (
    overrides: Partial<Extract<SwapSubnetsSourceInput, { mode: 'backend' }>> = {}
): Extract<SwapSubnetsSourceInput, { mode: 'backend' }> => ({
    mode: 'backend',
    hasVisibleSource: true,
    liveReadFailed: false,
    ...overrides,
});

const chainSubnets = (
    overrides: Partial<Extract<SwapSubnetsSourceInput, { mode: 'chain' }>> = {}
): Extract<SwapSubnetsSourceInput, { mode: 'chain' }> => ({
    mode: 'chain',
    hasVisibleSource: true,
    liveReadFailed: false,
    ...overrides,
});

describe('resolveSwapPageStatus', () => {
    it('loads balances before wallet hydration settles', () => {
        expect(
            resolveSwapPageStatus({
                balances: balancesSource({
                    walletHydrated: false,
                    hasActiveWallet: false,
                    liveReadFailed: true,
                }),
                subnets: chainSubnets({ hasVisibleSource: false, liveReadFailed: true }),
            })
        ).toEqual({ kind: 'loading', what: 'balances' });
    });

    it('is ready after hydration when there is no active wallet', () => {
        expect(
            resolveSwapPageStatus({
                balances: balancesSource({
                    hasActiveWallet: false,
                    liveReadFailed: true,
                }),
                subnets: chainSubnets({ hasVisibleSource: false, liveReadFailed: true }),
            })
        ).toEqual({ kind: 'ready' });
    });

    it('reports balances loading before subnet loading', () => {
        expect(
            resolveSwapPageStatus({
                balances: balancesSource(),
                subnets: backendSubnets({ hasVisibleSource: false, liveReadFailed: false }),
            })
        ).toEqual({ kind: 'loading', what: 'balances' });
    });

    it('reports balances loading before subnet failures', () => {
        expect(
            resolveSwapPageStatus({
                balances: balancesSource(),
                subnets: chainSubnets({ hasVisibleSource: false, liveReadFailed: true }),
            })
        ).toEqual({ kind: 'loading', what: 'balances' });
    });

    it('fails on balances only with no visible snapshot and current live read failure', () => {
        expect(
            resolveSwapPageStatus({
                balances: balancesSource({ liveReadFailed: true }),
                subnets: backendSubnets(),
            })
        ).toEqual({ kind: 'failed', source: 'balances', retry: 'portfolio' });
    });

    it('stays ready when a current visible snapshot exists from cache while live is unsettled', () => {
        expect(
            resolveSwapPageStatus({
                balances: balancesSource({ hasVisibleCurrentSnapshot: true }),
                subnets: backendSubnets(),
            })
        ).toEqual({ kind: 'ready' });
    });

    it('treats backend subnet source as ready when cache/data is visible (including empty success)', () => {
        expect(
            resolveSwapPageStatus({
                balances: balancesSource({ hasVisibleCurrentSnapshot: true }),
                subnets: backendSubnets({ hasVisibleSource: true, liveReadFailed: true }),
            })
        ).toEqual({ kind: 'ready' });
    });

    it('fails backend subnet source only when no visible source and live screener failed', () => {
        expect(
            resolveSwapPageStatus({
                balances: balancesSource({ hasVisibleCurrentSnapshot: true }),
                subnets: backendSubnets({ hasVisibleSource: false, liveReadFailed: true }),
            })
        ).toEqual({ kind: 'failed', source: 'subnets', retry: 'portfolio' });
    });

    it('treats chain subnet source as ready when restored or live source is visible', () => {
        expect(
            resolveSwapPageStatus({
                balances: balancesSource({ hasVisibleCurrentSnapshot: true }),
                subnets: chainSubnets({ hasVisibleSource: true, liveReadFailed: true }),
            })
        ).toEqual({ kind: 'ready' });
    });

    it('fails chain subnet source only when no visible source and current live read failed', () => {
        expect(
            resolveSwapPageStatus({
                balances: balancesSource({ hasVisibleCurrentSnapshot: true }),
                subnets: chainSubnets({ hasVisibleSource: false, liveReadFailed: true }),
            })
        ).toEqual({ kind: 'failed', source: 'subnets', retry: 'subnet-trade' });
    });

    it('loads subnets after balances are ready when no subnet source is visible yet', () => {
        expect(
            resolveSwapPageStatus({
                balances: balancesSource({ hasVisibleCurrentSnapshot: true }),
                subnets: chainSubnets({ hasVisibleSource: false, liveReadFailed: false }),
            })
        ).toEqual({ kind: 'loading', what: 'subnets' });
    });
});

describe('shouldShowSwapHeaderBalance', () => {
    const ready: SwapPageStatus = { kind: 'ready' };
    const loading: SwapPageStatus = { kind: 'loading', what: 'balances' };

    it('requires page readiness, active wallet, and visible owner-qualified snapshot', () => {
        expect(
            shouldShowSwapHeaderBalance({
                pageStatus: ready,
                hasActiveWallet: true,
                hasVisibleCurrentSnapshot: true,
            })
        ).toBe(true);
        expect(
            shouldShowSwapHeaderBalance({
                pageStatus: ready,
                hasActiveWallet: false,
                hasVisibleCurrentSnapshot: true,
            })
        ).toBe(false);
        expect(
            shouldShowSwapHeaderBalance({
                pageStatus: ready,
                hasActiveWallet: true,
                hasVisibleCurrentSnapshot: false,
            })
        ).toBe(false);
        expect(
            shouldShowSwapHeaderBalance({
                pageStatus: loading,
                hasActiveWallet: true,
                hasVisibleCurrentSnapshot: true,
            })
        ).toBe(false);
    });
});
