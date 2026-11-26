import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { KeyedEstimate } from '@/src/hooks/useKeyedEstimate';

let mockHarness: ReactHookHarness<KeyedEstimate<bigint>>;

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

const { useKeyedEstimate } =
    require('@/src/hooks/useKeyedEstimate') as typeof import('@/src/hooks/useKeyedEstimate');

describe('a figure priced per key', () => {
    afterEach(() => mockHarness.unmount());

    it('prices each key once, says whether the figure is the current key’s, and retries a failure', async () => {
        const prices: Record<string, bigint | null> = { a: 10n, b: null };
        const estimate = jest.fn(async (key: string) => prices[key]);
        let key = 'a';
        mockHarness = new ReactHookHarness();
        const render = () =>
            useKeyedEstimate({
                key,
                enabled: true,
                label: 'test',
                connected: true,
                estimate: () => estimate(key),
            });

        let shown = mockHarness.render(render);
        expect(shown).toMatchObject({ value: null, loading: true, isCurrent: true });
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({ value: 10n, loading: false, key: 'a', isCurrent: true });

        // A new key: the old figure is not shown under it while its own is priced.
        key = 'b';
        shown = mockHarness.render();
        expect(shown).toMatchObject({ value: null, loading: true, key: 'b' });
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({ value: null, loading: false, key: 'b', isCurrent: true });

        // Back to a key already priced: its figure at once, not asked again.
        key = 'a';
        mockHarness.render();
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({ value: 10n, key: 'a' });
        expect(estimate).toHaveBeenCalledTimes(2);

        // A failure is not kept: retry asks again for the same key.
        key = 'b';
        mockHarness.render();
        await mockHarness.flush();
        prices.b = 7n;
        mockHarness.output.retry();
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({ value: 7n, key: 'b', isCurrent: true });
        expect(estimate).toHaveBeenCalledTimes(4);
    });

    it('prices nothing while off, and reads a thrown estimate as a missing figure', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const estimate = jest.fn(async () => {
            throw new Error('no runtime');
        });
        let enabled = false;
        mockHarness = new ReactHookHarness();
        const render = () =>
            useKeyedEstimate({ key: 'k', enabled, label: 'test', connected: true, estimate });

        mockHarness.render(render);
        let shown = await mockHarness.flush();
        expect(shown).toMatchObject({ value: null, loading: false });
        expect(estimate).not.toHaveBeenCalled();

        enabled = true;
        mockHarness.render();
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({ value: null, loading: false, isCurrent: true });
        expect(estimate).toHaveBeenCalledTimes(1);
    });

    it('does not pass off a reading taken while off as an answer once switched on', async () => {
        let enabled = true;
        const outputs: KeyedEstimate<bigint>[] = [];
        mockHarness = new ReactHookHarness();
        const render = () => {
            const shown = useKeyedEstimate<bigint>({
                key: 'k',
                enabled,
                label: 'test',
                connected: true,
                estimate: async () => null,
            });
            outputs.push(shown);
            return shown;
        };
        mockHarness.render(render);
        await mockHarness.flush();

        // Off and back on under the same key — a sheet closed and opened again.
        enabled = false;
        mockHarness.render();
        await mockHarness.flush();
        outputs.length = 0;
        enabled = true;
        mockHarness.render();

        // The first render back is the question, not a failed answer to it.
        expect(outputs[0]).toMatchObject({ value: null, loading: false, isCurrent: false });
        expect(outputs.every(shown => shown.isCurrent === false || shown.loading)).toBe(true);
    });

    it('shows a figure already priced from the first render back on, not a render later', async () => {
        let enabled = true;
        const outputs: KeyedEstimate<bigint>[] = [];
        mockHarness = new ReactHookHarness();
        const render = () => {
            const shown = useKeyedEstimate<bigint>({
                key: 'k',
                enabled,
                label: 'test',
                connected: true,
                estimate: async () => 12n,
            });
            outputs.push(shown);
            return shown;
        };
        mockHarness.render(render);
        await mockHarness.flush();

        // Off and back on under the same key — a tab left and opened again.
        enabled = false;
        mockHarness.render();
        await mockHarness.flush();
        outputs.length = 0;
        enabled = true;
        mockHarness.render();

        // A form waiting on it would otherwise dim for that one render and light up again.
        expect(outputs[0]).toMatchObject({ value: 12n, loading: false, key: 'k', isCurrent: true });
    });

    it('asks again for what could not be read once the connection is back, and only that', async () => {
        const prices: Record<string, bigint | null> = { good: 5n, bad: null };
        const estimate = jest.fn(async (key: string) => prices[key]);
        let key = 'good';
        let connected = true;
        mockHarness = new ReactHookHarness();
        const render = () =>
            useKeyedEstimate({
                key,
                enabled: true,
                label: 'test',
                connected,
                estimate: () => estimate(key),
            });
        mockHarness.render(render);
        await mockHarness.flush();
        key = 'bad';
        mockHarness.render();
        await mockHarness.flush();
        expect(estimate).toHaveBeenCalledTimes(2);

        // The socket drops and comes back: the missing figure is priced again.
        connected = false;
        mockHarness.render();
        await mockHarness.flush();
        prices.bad = 9n;
        connected = true;
        mockHarness.render();
        const shown = await mockHarness.flush();
        expect(shown).toMatchObject({ value: 9n, key: 'bad', isCurrent: true });

        // A figure already priced is shown from the cache, not asked for again.
        const calls = estimate.mock.calls.length;
        key = 'good';
        connected = false;
        mockHarness.render();
        connected = true;
        mockHarness.render();
        expect(await mockHarness.flush()).toMatchObject({ value: 5n, key: 'good' });
        expect(estimate).toHaveBeenCalledTimes(calls);
    });
});
