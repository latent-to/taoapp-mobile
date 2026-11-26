import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { AccountBalancesRao } from '@/src/lib/subtensor-ws-client';
import type { OwnSpendable } from '@/src/hooks/useOwnSpendable';

let mockHarness: ReactHookHarness<OwnSpendable>;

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

const { useOwnSpendable } =
    require('@/src/hooks/useOwnSpendable') as typeof import('@/src/hooks/useOwnSpendable');

const ED = 500n;
const plain: AccountBalancesRao = { free: 10_000n, reserved: 0n, frozen: 0n };
const locked: AccountBalancesRao = { free: 10_000n, reserved: 0n, frozen: 3_000n };

describe('what the own key can spend', () => {
    let held: Record<string, AccountBalancesRao>;
    let existentialDeposit: bigint | null;
    let gate: Promise<void> | null;
    let form: {
        active: boolean;
        address: string | null;
        networkGeneration: number;
        freeRao: bigint;
    };
    let reads: string[];

    const subtensor = {
        isConnected: true,
        getAccountBalancesRaoStrict: async (address: string) => {
            reads.push(address);
            if (gate) await gate;
            return held[address];
        },
        getExistentialDepositRao: async () => existentialDeposit,
    };
    const open = () => {
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useOwnSpendable({ ...form, subtensor }));
        return mockHarness.flush();
    };
    /** Holds the chain's answers until the returned function is called. */
    const holdAnswers = () => {
        let release = () => {};
        gate = new Promise<void>(resolve => {
            release = () => {
                gate = null;
                resolve();
            };
        });
        return release;
    };

    beforeEach(() => {
        held = { a: plain, b: locked };
        existentialDeposit = ED;
        gate = null;
        form = { active: true, address: 'a', networkGeneration: 1, freeRao: 10_000n };
        reads = [];
    });
    afterEach(() => mockHarness.unmount());

    it('is nothing known until what must stay is read', async () => {
        const release = holdAnswers();
        mockHarness = new ReactHookHarness();
        const shown = mockHarness.render(() => useOwnSpendable({ ...form, subtensor }));
        expect(shown).toMatchObject({ spendableRao: null, failed: false });
        release();
        expect(await mockHarness.flush()).toMatchObject({ spendableRao: 9_500n, failed: false });
    });

    it('reads once per opening, and not at all while hidden', async () => {
        await open();
        expect(reads).toEqual(['a']);

        form = { ...form, active: false };
        mockHarness.render();
        await mockHarness.flush();
        expect(reads).toEqual(['a']);

        form = { ...form, active: true };
        mockHarness.render();
        await mockHarness.flush();
        expect(reads).toEqual(['a', 'a']);
    });

    it('follows the live balance without reading the chain again', async () => {
        await open();
        const asked = reads.length;
        form = { ...form, freeRao: 7_000n };
        expect(mockHarness.render()).toMatchObject({ spendableRao: 6_500n });
        form = { ...form, freeRao: 400n };
        expect(mockHarness.render()).toMatchObject({ spendableRao: 0n });
        expect(reads).toHaveLength(asked);
    });

    it('reads again on each opening, and the last reading stands meanwhile', async () => {
        await open();
        form = { ...form, active: false };
        mockHarness.render();
        await mockHarness.flush();

        held = { ...held, a: locked };
        const release = holdAnswers();
        form = { ...form, active: true };
        expect(mockHarness.render()).toMatchObject({ spendableRao: 9_500n, failed: false });
        release();
        expect(await mockHarness.flush()).toMatchObject({ spendableRao: 7_000n, failed: false });
    });

    it('never shows one account’s figure on another, or one network’s on the next', async () => {
        await open();

        const toAccount = holdAnswers();
        form = { ...form, address: 'b' };
        expect(mockHarness.render()).toMatchObject({ spendableRao: null, failed: false });
        toAccount();
        expect(await mockHarness.flush()).toMatchObject({ spendableRao: 7_000n });

        const toNetwork = holdAnswers();
        form = { ...form, networkGeneration: 2 };
        expect(mockHarness.render()).toMatchObject({ spendableRao: null, failed: false });
        toNetwork();
        expect(await mockHarness.flush()).toMatchObject({ spendableRao: 7_000n });
    });

    it('says a failed read, and reads again on retry', async () => {
        existentialDeposit = null;
        const failed = await open();
        expect(failed).toMatchObject({ spendableRao: null, failed: true });

        existentialDeposit = ED;
        failed.retry();
        mockHarness.render();
        expect(await mockHarness.flush()).toMatchObject({ spendableRao: 9_500n, failed: false });
    });

    it('takes a read that throws as a failed read', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => {});
        held = {};
        expect(await open()).toMatchObject({ spendableRao: null, failed: true });
        error.mockRestore();
    });

    it('keeps the last reading when a later one fails', async () => {
        await open();
        form = { ...form, active: false };
        mockHarness.render();
        await mockHarness.flush();

        existentialDeposit = null;
        form = { ...form, active: true };
        mockHarness.render();
        expect(await mockHarness.flush()).toMatchObject({ spendableRao: 9_500n, failed: false });
    });

    it('reads nothing with no account', async () => {
        form = { ...form, address: null };
        expect(await open()).toMatchObject({ spendableRao: null });
        expect(reads).toEqual([]);
    });
});
