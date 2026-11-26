type Listener = (value: unknown) => void;

let mockSubscribers: Array<(listener: () => void) => () => void> = [];
let mockSnapshot: () => unknown = () => undefined;
const mockAccessibility = {
    reduceMotion: jest.fn<Promise<boolean>, []>(),
    screenReader: jest.fn<Promise<boolean>, []>(),
    added: [] as Array<{ event: string; listener: Listener; removed: boolean }>,
};
const mockAppListeners: Array<{ listener: Listener; removed: boolean }> = [];

jest.mock('react', () => ({
    useSyncExternalStore: (subscribe: (listener: () => void) => () => void, get: () => unknown) => {
        mockSubscribers.push(subscribe);
        mockSnapshot = get;
        return get();
    },
}));
jest.mock('react-native', () => ({
    AccessibilityInfo: {
        isReduceMotionEnabled: () => mockAccessibility.reduceMotion(),
        isScreenReaderEnabled: () => mockAccessibility.screenReader(),
        addEventListener: (event: string, listener: Listener) => {
            const entry = { event, listener, removed: false };
            mockAccessibility.added.push(entry);
            return { remove: () => (entry.removed = true) };
        },
    },
    AppState: {
        addEventListener: (_event: string, listener: Listener) => {
            const entry = { listener, removed: false };
            mockAppListeners.push(entry);
            return { remove: () => (entry.removed = true) };
        },
    },
}));

let useLiveAccessibility: typeof import('@/src/hooks/useLiveAccessibility').useLiveAccessibility;

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const live = () => mockAccessibility.added.filter(entry => !entry.removed);
const emit = (event: string, value: unknown) =>
    live()
        .filter(entry => entry.event === event)
        .forEach(entry => entry.listener(value));

beforeEach(() => {
    mockSubscribers = [];
    mockAccessibility.added = [];
    mockAppListeners.length = 0;
    mockAccessibility.reduceMotion.mockReset().mockResolvedValue(false);
    mockAccessibility.screenReader.mockReset().mockResolvedValue(false);
    jest.isolateModules(() => {
        useLiveAccessibility = require('@/src/hooks/useLiveAccessibility').useLiveAccessibility;
    });
});

describe('useLiveAccessibility', () => {
    it('listens to the system once however many components read it, until the last leaves', () => {
        for (let reader = 0; reader < 40; reader += 1) useLiveAccessibility();
        const leave = mockSubscribers.map(subscribe => subscribe(() => undefined));
        expect(mockAccessibility.reduceMotion).toHaveBeenCalledTimes(1);
        expect(mockAccessibility.screenReader).toHaveBeenCalledTimes(1);
        expect(live()).toHaveLength(2);
        expect(mockAppListeners).toHaveLength(1);
        leave.slice(1).forEach(unsubscribe => unsubscribe());
        expect(live()).toHaveLength(2);
        leave[0]();
        expect(live()).toHaveLength(0);
        expect(mockAppListeners[0].removed).toBe(true);
    });

    it('is unknown until the system answers, then tells every reader of each change', async () => {
        expect(useLiveAccessibility()).toEqual({ reduceMotion: null, screenReader: null });
        const told = jest.fn();
        mockSubscribers[0](told);
        await flush();
        expect(mockSnapshot()).toEqual({ reduceMotion: false, screenReader: false });
        const answers = told.mock.calls.length;
        emit('reduceMotionChanged', true);
        expect(mockSnapshot()).toEqual({ reduceMotion: true, screenReader: false });
        expect(told).toHaveBeenCalledTimes(answers + 1);
        // The same value again is no news.
        emit('reduceMotionChanged', true);
        expect(told).toHaveBeenCalledTimes(answers + 1);
    });

    it('takes a failed read as on: less motion and a reader are the safe assumptions', async () => {
        mockAccessibility.reduceMotion.mockRejectedValue(new Error('unavailable'));
        mockAccessibility.screenReader.mockRejectedValue(new Error('unavailable'));
        useLiveAccessibility();
        mockSubscribers[0](() => undefined);
        await flush();
        expect(mockSnapshot()).toEqual({ reduceMotion: true, screenReader: true });
    });

    it('reads again on every return to the front, and again for a reader who comes back', async () => {
        useLiveAccessibility();
        const leave = mockSubscribers[0](() => undefined);
        mockAppListeners[0].listener('background');
        expect(mockAccessibility.reduceMotion).toHaveBeenCalledTimes(1);
        mockAppListeners[0].listener('active');
        expect(mockAccessibility.reduceMotion).toHaveBeenCalledTimes(2);
        leave();
        mockSubscribers[0](() => undefined);
        expect(mockAccessibility.reduceMotion).toHaveBeenCalledTimes(3);
        await flush();
    });
});

describe('one reader of the two settings', () => {
    it('is the only place in the app that asks the system about reduced motion or a reader', () => {
        const fs = jest.requireActual<typeof import('fs')>('fs');
        const path = jest.requireActual<typeof import('path')>('path');
        const root = path.join(__dirname, '..', '..');
        const readers: string[] = [];
        const visit = (dir: string) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    if (entry.name !== '__tests__') visit(full);
                } else if (/\.(ts|tsx)$/.test(entry.name)) {
                    const source = fs.readFileSync(full, 'utf8');
                    if (
                        /isReduceMotionEnabled|reduceMotionChanged|isScreenReaderEnabled|screenReaderChanged/.test(
                            source
                        )
                    ) {
                        readers.push(path.relative(root, full));
                    }
                }
            }
        };
        visit(root);
        expect(readers).toEqual(['hooks/useLiveAccessibility.ts']);
    });
});
