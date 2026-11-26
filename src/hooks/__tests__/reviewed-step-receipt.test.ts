/**
 * A step that ended on chain says where it landed: what it did — a proxy ended, a
 * pure killed — is read back from that block once it is final.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

import { signingSlider } from '@/src/lib/signing-slider';
import { executionFundingIssue } from '@/src/lib/signing-route';
let mockNetworkGeneration = 1;
const mockSignRoute = jest.fn();
let mockHarness: ReactHookHarness<unknown>;

(global as { __DEV__?: boolean }).__DEV__ = false;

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
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockNetworkGeneration }),
}));
const mockSignDirect = jest.fn();
const mockStepPlan = jest.fn(async (_request: unknown) => ({
    ok: false,
    refusal: { kind: 'direct', fee: 10n, costs: { blocks: [] } },
}));
jest.mock('@/src/hooks/useAccountSigning', () => ({
    useAccountSigning: () => ({
        planRoute: (request: unknown) => mockStepPlan(request),
        signRoute: (...args: unknown[]) => mockSignRoute(...args),
        signDirect: (...args: unknown[]) => mockSignDirect(...args),
        cancelLedger: () => undefined,
        ledgerProgress: null,
    }),
}));

const { useReviewedStep } =
    require('@/src/hooks/useReviewedStep') as typeof import('@/src/hooks/useReviewedStep');

const ACCOUNT = {
    id: 'key',
    label: 'Key',
    source: 'created' as const,
    address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    createdAt: '2026-01-01T00:00:00.000Z',
};
const RECEIPT = { blockHash: `0x${'ab'.repeat(32)}`, extrinsicIndex: 3 };
const RECORD = {
    journal: { kind: 'account-change', summary: 'Proxy ending' },
    story: {},
} as never;

type Step = ReturnType<typeof useReviewedStep<string>>;

async function reviewed(checkPlace = 'Pending'): Promise<() => Step> {
    mockHarness.render(() => useReviewedStep<string>(ACCOUNT, () => 'someone', checkPlace));
    const step = () => mockHarness.output as Step;
    await step().prepare(
        { intent: { pallet: 'Proxy', method: 'remove_proxy', args: [] } as never },
        'give-up'
    );
    await mockHarness.flush();
    expect(step().review?.kind).toBe('direct');
    return step;
}

describe('Pending funding at the real reviewed-step boundary', () => {
    const request = {
        intent: { moduleName: 'System', callName: 'remark', args: { remark: '0x' } },
    };
    const plan = { leaf: ACCOUNT, route: { hops: [], stages: [{ kind: 'submit' }] } } as never;
    beforeEach(() => {
        mockNetworkGeneration = 1;
        mockHarness = new ReactHookHarness();
        mockSignRoute.mockReset();
        mockSignDirect.mockReset();
    });
    afterEach(() => mockHarness.unmount());
    const render = () => {
        mockHarness.render(() => useReviewedStep<string>(ACCOUNT, () => 'Treasury', 'Pending'));
        return () => mockHarness.output as Step;
    };
    it('retains a short review with a disabled slider; re-review after funding can arm it', async () => {
        const step = render();
        let issue = executionFundingIssue(null, () => 'Treasury');
        await step().prepare(request, 'execute', {
            planned: { ok: true, plan },
            accept: async () => {
                issue = executionFundingIssue(
                    { kind: 'shortfall', account: `0x${'11'.repeat(32)}`, rao: 1n },
                    () => 'Treasury'
                );
                return null;
            },
        });
        await mockHarness.flush();
        expect(step().review?.kind).toBe('routed');
        const face = () =>
            signingSlider({
                flight: null,
                chainWait: null,
                gate: step().reading,
                issue,
                attempt: null,
                ready: { slide: 'Execute', release: 'Execute' },
                strip: false,
            });
        expect(face().disabled).toBe(true);
        expect(mockSignRoute).not.toHaveBeenCalled();
        step().drop();
        await mockHarness.flush();
        await step().prepare(request, 'execute', {
            planned: { ok: true, plan },
            accept: async () => {
                issue = executionFundingIssue({ kind: 'sufficient' }, () => 'Treasury');
                return null;
            },
        });
        await mockHarness.flush();
        expect(step().review?.kind).toBe('routed');
        expect(face().disabled).toBe(false);
    });
    it('says in words that the fee payer cannot pay, when the pool turns a route away', async () => {
        const { CANNOT_PAY, poolRefusal } =
            require('@/src/lib/__tests__/fixtures/pool-refusal') as typeof import('@/src/lib/__tests__/fixtures/pool-refusal');
        const { FEE_PAYER_CANNOT_PAY } =
            require('@/src/lib/transaction-copy') as typeof import('@/src/lib/transaction-copy');
        mockSignRoute.mockRejectedValue(poolRefusal(CANNOT_PAY));
        const step = render();
        await step().prepare(request, 'execute', { planned: { ok: true, plan } });
        await mockHarness.flush();
        expect(step().review?.kind).toBe('routed');
        expect(await step().sign({ record: RECORD })).toBeNull();
        await mockHarness.flush();
        expect(step().error).toBe(FEE_PAYER_CANNOT_PAY.sentence);
        // Any other refusal keeps the node's own message.
        mockSignRoute.mockRejectedValue(poolRefusal('Transaction is outdated'));
        await step().prepare(request, 'execute', { planned: { ok: true, plan } });
        await mockHarness.flush();
        await step().sign({ record: RECORD });
        await mockHarness.flush();
        expect(step().error).toContain('Invalid Transaction');
    });
    it.each(['Not enough TAO on Treasury', 'Could not verify available TAO'])(
        'pre-sign repeat refuses before signing and spends the review: %s',
        async reason => {
            const step = render();
            await step().prepare(request, 'execute', { planned: { ok: true, plan } });
            await mockHarness.flush();
            expect(await step().sign({ record: RECORD, before: async () => reason })).toBeNull();
            await mockHarness.flush();
            expect(step().review).toBeNull();
            expect(step().error).toBe(reason);
            expect(mockSignRoute).not.toHaveBeenCalled();
            expect(mockSignDirect).not.toHaveBeenCalled();
        }
    );
    it.each(['item', 'action', 'signatory', 'route'])(
        'a dropped %s review cannot be rearmed or contaminated by its late accept result',
        async () => {
            const step = render();
            let finish!: (value: string | null) => void;
            const answer = new Promise<string | null>(resolve => {
                finish = resolve;
            });
            const preparing = step().prepare(request, 'execute', {
                planned: { ok: true, plan },
                accept: () => answer,
            });
            await mockHarness.flush();
            expect(step().reading).toBe(true);
            step().drop();
            finish('An obsolete funding answer');
            await preparing;
            await mockHarness.flush();
            expect(step().review).toBeNull();
            expect(step().error).toBeNull();
            expect(mockSignRoute).not.toHaveBeenCalled();
        }
    );
    it.each(['account', 'network'])(
        'ignores funding accepted after %s identity changes',
        async kind => {
            let account = ACCOUNT;
            mockHarness.render(() => useReviewedStep<string>(account, () => 'Treasury', 'Pending'));
            const step = () => mockHarness.output as Step;
            let finish!: (value: null) => void;
            const answer = new Promise<null>(resolve => {
                finish = resolve;
            });
            const preparing = step().prepare(request, 'execute', {
                planned: { ok: true, plan },
                accept: () => answer,
            });
            await mockHarness.flush();
            if (kind === 'account') account = { ...ACCOUNT, id: 'another-account' };
            else mockNetworkGeneration += 1;
            mockHarness.render(() => useReviewedStep<string>(account, () => 'Treasury', 'Pending'));
            await mockHarness.flush();
            finish(null);
            await preparing;
            await mockHarness.flush();
            expect(step().review).toBeNull();
            expect(mockSignRoute).not.toHaveBeenCalled();
        }
    );
});

describe('a reviewed step that ends on chain', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockSignDirect.mockReset();
    });
    afterEach(() => mockHarness.unmount());

    it('operations let the planner read the stored default even for an own key', async () => {
        mockHarness.render(() => useReviewedStep<string>(ACCOUNT, () => 'someone', 'Pending'));
        await (mockHarness.output as Step).plan({
            intent: { moduleName: 'System', callName: 'remark', args: {} },
        });
        expect(mockStepPlan).toHaveBeenLastCalledWith(
            expect.not.objectContaining({ preference: null })
        );
    });

    it('a direct key with competing routes opens the choice instead of arming a review', async () => {
        mockHarness.render(() => useReviewedStep<string>(ACCOUNT, () => 'someone', 'Pending'));
        const route = { hops: [], block: null };
        const routes = [route, { hops: [{ kind: 'proxy' }], block: null }];
        const fold = { account: ACCOUNT.address, edges: [] };
        const planned = {
            ok: false,
            refusal: { kind: 'direct', fee: 10n, costs: { blocks: [] } },
            routes,
            fold,
        } as never;
        const request = { intent: { moduleName: 'System', callName: 'remark', args: {} } };
        await (mockHarness.output as Step).prepare(request, 'operation', { planned });
        await mockHarness.flush();
        expect((mockHarness.output as Step).review).toBeNull();
        expect((mockHarness.output as Step).routeChoice).toMatchObject({
            face: 'choose',
            routes,
            fold,
        });
        await (mockHarness.output as Step).prepare({ ...request, chosen: [] }, 'operation', {
            planned,
        });
        await mockHarness.flush();
        expect((mockHarness.output as Step).review?.kind).toBe('direct');
    });

    it('opens the diagnostic tree when zero routes were judged', async () => {
        mockHarness.render(() => useReviewedStep<string>(ACCOUNT, () => 'someone', 'Pending'));
        const fold = {
            account: ACCOUNT.address,
            edges: [{ account: 'unreachable', kind: 'dead-end' }],
        };
        const planned = {
            ok: false,
            refusal: { kind: 'resolve', refusal: 'no-route' },
            routes: [],
            fold,
        } as never;
        await (mockHarness.output as Step).prepare({ intent: {} as never }, 'operation', {
            planned,
        });
        await mockHarness.flush();
        expect((mockHarness.output as Step).routeChoice).toMatchObject({
            face: 'unavailable',
            routes: [],
            fold,
        });
    });

    it('says where it landed, done or waiting', async () => {
        mockSignDirect.mockResolvedValue({ status: 'success', receipt: RECEIPT });
        const step = await reviewed();
        await expect(step().sign({ record: RECORD })).resolves.toMatchObject({
            outcome: 'done',
            receipt: RECEIPT,
        });
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockSignDirect.mockResolvedValue({ status: 'waiting', effect: {}, receipt: RECEIPT });
        const again = await reviewed();
        await expect(again().sign({ record: RECORD })).resolves.toMatchObject({
            outcome: 'waiting',
            receipt: RECEIPT,
        });
    });

    it('says nothing landed when it did not end on chain', async () => {
        mockSignDirect.mockResolvedValue({ status: 'failed', message: 'Refused by the node' });
        const step = await reviewed();
        await expect(step().sign({ record: RECORD })).resolves.toBeNull();
        await mockHarness.flush();
        expect(step().error).toBe('Refused by the node');
        expect(step().errorTone).toBe('error');
    });

    it('names the host’s own place to check a step not confirmed yet', async () => {
        mockSignDirect.mockResolvedValue({ status: 'timeout' });
        const step = await reviewed('Account details');
        await expect(step().sign({ record: RECORD })).resolves.toBeNull();
        await mockHarness.flush();
        expect(step().error).toContain('Check Account details before trying again');
        expect(step().error).not.toContain('Pending');
        // Not confirmed yet is information, not a failure.
        expect(step().errorTone).toBe('warning');
    });
});
