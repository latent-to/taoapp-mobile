type DependencyList = readonly unknown[] | undefined;
type EffectCleanup = void | (() => void);

type StateSlot = { kind: 'state'; value: unknown };
type RefSlot = { kind: 'ref'; value: { current: unknown } };
type MemoSlot = { kind: 'memo'; value: unknown; deps: DependencyList };
type EffectSlot = {
    kind: 'effect';
    deps: DependencyList;
    nextDeps: DependencyList;
    effect: () => EffectCleanup;
    cleanup: EffectCleanup;
    pending: boolean;
};
type StoreSlot = {
    kind: 'store';
    subscribe: (onStoreChange: () => void) => () => void;
    unsubscribe: (() => void) | undefined;
    value: unknown;
};
type HookSlot = StateSlot | RefSlot | MemoSlot | EffectSlot | StoreSlot;

function dependenciesMatch(left: DependencyList, right: DependencyList): boolean {
    if (!left || !right || left.length !== right.length) return false;
    return left.every((value, index) => Object.is(value, right[index]));
}
/** Minimal deterministic hook lifecycle for invoking one function component in Jest. */
export class ReactHookHarness<TOutput> {
    private slots: HookSlot[] = [];
    private hookIndex = 0;
    private pendingRender = false;
    private component: (() => TOutput) | null = null;

    output!: TOutput;

    useState<T>(initial: T | (() => T)): [T, (next: T | ((current: T) => T)) => void] {
        const index = this.hookIndex++;
        if (!this.slots[index]) {
            this.slots[index] = {
                kind: 'state',
                value: typeof initial === 'function' ? (initial as () => T)() : initial,
            };
        }
        const slot = this.slots[index] as StateSlot;
        return [
            slot.value as T,
            next => {
                const value =
                    typeof next === 'function'
                        ? (next as (current: T) => T)(slot.value as T)
                        : next;
                if (!Object.is(value, slot.value)) {
                    slot.value = value;
                    this.pendingRender = true;
                }
            },
        ];
    }

    useRef<T>(initial: T): { current: T } {
        const index = this.hookIndex++;
        if (!this.slots[index]) {
            this.slots[index] = { kind: 'ref', value: { current: initial } };
        }
        return (this.slots[index] as RefSlot).value as { current: T };
    }

    useCallback<T extends (...args: never[]) => unknown>(callback: T, deps: DependencyList): T {
        const index = this.hookIndex++;
        const existing = this.slots[index] as MemoSlot | undefined;
        if (!existing || !dependenciesMatch(existing.deps, deps)) {
            this.slots[index] = { kind: 'memo', value: callback, deps };
            return callback;
        }
        return existing.value as T;
    }

    /**
     * Same slot machinery as `useCallback`, but it keeps the computed value rather than
     * the function. Providers memoise the object they hand to consumers, so a harness
     * without this cannot render them at all.
     */
    useMemo<T>(compute: () => T, deps: DependencyList): T {
        const index = this.hookIndex++;
        const existing = this.slots[index] as MemoSlot | undefined;
        if (!existing || !dependenciesMatch(existing.deps, deps)) {
            const value = compute();
            this.slots[index] = { kind: 'memo', value, deps };
            return value;
        }
        return existing.value as T;
    }

    /**
     * React's contract: subscribe once per `subscribe` identity, re-read the snapshot on
     * every render and on every store change, re-render when it changed.
     */
    useSyncExternalStore<T>(
        subscribe: (onStoreChange: () => void) => () => void,
        getSnapshot: () => T
    ): T {
        const index = this.hookIndex++;
        const existing = this.slots[index] as StoreSlot | undefined;
        if (!existing || existing.subscribe !== subscribe) {
            existing?.unsubscribe?.();
            const slot: StoreSlot = {
                kind: 'store',
                subscribe,
                unsubscribe: undefined,
                value: undefined,
            };
            this.slots[index] = slot;
            slot.unsubscribe = subscribe(() => {
                const next = getSnapshot();
                if (!Object.is(next, slot.value)) {
                    slot.value = next;
                    this.pendingRender = true;
                }
            });
        }
        const slot = this.slots[index] as StoreSlot;
        slot.value = getSnapshot();
        return slot.value as T;
    }

    useEffect(effect: () => EffectCleanup, deps?: DependencyList): void {
        const index = this.hookIndex++;
        const existing = this.slots[index] as EffectSlot | undefined;
        if (!existing) {
            this.slots[index] = {
                kind: 'effect',
                deps: undefined,
                nextDeps: deps,
                effect,
                cleanup: undefined,
                pending: true,
            };
            return;
        }
        existing.effect = effect;
        existing.nextDeps = deps;
        existing.pending = !dependenciesMatch(existing.deps, deps);
    }

    render(component?: () => TOutput): TOutput {
        if (component) this.component = component;
        if (!this.component) throw new Error('Missing component under test');
        this.renderUntilSettled();
        return this.output;
    }

    /**
     * Settles all promise work the component started, then re-renders until nothing is
     * pending. A macrotask boundary runs every queued microtask first, however long the
     * await chain behind it, so one `setImmediate` tick is a complete drain — no count of
     * microtask hops to guess. Promises a test still holds open stay open.
     */
    async flush(): Promise<TOutput> {
        for (let round = 0; round < 50; round += 1) {
            await new Promise<void>(resolve => setImmediate(resolve));
            if (!this.pendingRender) return this.output;
            this.renderUntilSettled();
        }
        throw new Error('Hook harness did not settle');
    }

    /**
     * A hidden `<Activity>`: every effect is taken off, in the order declared, and the state
     * is kept. The next `render()` puts each of them back on.
     */
    pause(): void {
        for (const slot of this.slots) {
            if (slot?.kind !== 'effect') continue;
            if (typeof slot.cleanup === 'function') slot.cleanup();
            slot.cleanup = undefined;
            slot.deps = undefined;
        }
    }

    unmount(): void {
        for (const slot of this.slots) {
            if (slot?.kind === 'effect' && typeof slot.cleanup === 'function') slot.cleanup();
        }
        this.slots = [];
        this.component = null;
        this.pendingRender = false;
    }

    private renderUntilSettled(): void {
        for (let attempt = 0; attempt < 20; attempt += 1) {
            this.pendingRender = false;
            this.hookIndex = 0;
            this.output = this.component!();
            this.commitEffects();
            if (!this.pendingRender) return;
        }
        throw new Error('Hook harness render loop did not settle');
    }

    private commitEffects(): void {
        for (const slot of this.slots) {
            if (slot?.kind !== 'effect' || !slot.pending) continue;
            if (typeof slot.cleanup === 'function') slot.cleanup();
            slot.deps = slot.nextDeps;
            slot.pending = false;
            slot.cleanup = slot.effect();
        }
    }
}
