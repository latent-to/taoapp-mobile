import * as fs from 'fs';
import * as path from 'path';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockCovered = false;
let mockPermission = { status: 'granted', canAskAgain: true };
const mockOpenSettings = jest.fn(() => Promise.resolve());
const mockAnnounce = jest.fn();

jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble(() => ({
        width: 390,
        height: 800,
    }))
);
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    AccessibilityInfo: { announceForAccessibility: (text: string) => mockAnnounce(text) },
    AppState: { addEventListener: () => ({ remove: () => undefined }) },
    useWindowDimensions: () => ({ width: 390, height: 800, fontScale: 1 }),
    Linking: { openSettings: () => mockOpenSettings() },
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    View: 'View',
}));
jest.mock(
    'expo-camera',
    () => ({
        Camera: {
            requestCameraPermissionsAsync: () => Promise.resolve(mockPermission),
            getCameraPermissionsAsync: () => Promise.resolve(mockPermission),
        },
        CameraView: 'Camera',
    }),
    { virtual: true }
);
jest.mock('@/src/components/LoadingSpinner', () => ({ LoadingSpinner: 'Spinner' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'Button' }));
jest.mock('@/src/contexts/AppLockContext', () => ({ useAppLock: () => ({ state: {} }) }));
jest.mock('@/src/lib/app-lock', () => ({ isAppLockCovered: () => mockCovered }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: {} }),
}));
/** Off, every style sheet is empty; on, the app's own palette and layout build it. */
let mockAppStyles = false;
jest.mock('@/src/theme/styles-cache', () => ({
    memoStyles: (factory: (...args: object[]) => unknown) => () => {
        if (!mockAppStyles) return {};
        const theme = jest.requireActual('@/src/theme');
        return factory(theme.default, theme.appLayout);
    },
}));

const { QrTransferScanner } =
    require('../QrTransferScanner') as typeof import('../QrTransferScanner');

interface FixtureCase {
    name: string;
    message: string;
    frames: string[];
}
const fixture: { cases: FixtureCase[] } = JSON.parse(
    fs.readFileSync(
        path.join(__dirname, '../../lib/__tests__/fixtures/qr-transfer-frames.json'),
        'utf8'
    )
);
const series = fixture.cases.find(c => c.name.startsWith('multibyte')) as FixtureCase;
const other = fixture.cases.find(c => c.name.startsWith('exact')) as FixtureCase;

function find(predicate: (node: any) => boolean): any {
    function visit(node: any): any {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) return node.map(visit).find(Boolean);
        if (predicate(node)) return node.props;
        return visit(node.props?.children);
    }
    return visit(mockHarness.output);
}
const camera = () => find(node => node.type === 'Camera');
const button = (label: string) =>
    find(node => node.type === 'Button' && node.props?.label === label);
const texts = (): string[] => {
    const out: string[] = [];
    function visit(node: any) {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) return node.forEach(visit);
        if (node.type === 'Text') {
            const children = node.props.children;
            out.push(Array.isArray(children) ? children.join('') : String(children));
        }
        visit(node.props?.children);
    }
    visit(mockHarness.output);
    return out;
};

const onComplete = jest.fn();
const onCancel = jest.fn();

async function mount() {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => QrTransferScanner({ onComplete, onCancel }));
    await mockHarness.flush();
}

function scan(data: string) {
    camera().onBarcodeScanned({ data });
    mockHarness.render();
}

beforeEach(() => {
    mockAppStyles = false;
    jest.clearAllMocks();
    mockCovered = false;
    mockPermission = { status: 'granted', canAskAgain: true };
});
afterEach(() => mockHarness.unmount());

describe('QR transfer scanner', () => {
    it('hands over the verified backup exactly once, whatever order the frames come in', async () => {
        await mount();
        const frames = [...series.frames].reverse();
        const scanner = camera().onBarcodeScanned;
        for (const frame of [...frames, frames[0]]) scanner({ data: frame });

        expect(onComplete).toHaveBeenCalledTimes(1);
        expect(onComplete).toHaveBeenCalledWith(series.message);
    });

    it('shows progress once the first frame is in', async () => {
        await mount();
        expect(texts()).toContain('Waiting for the first QR code');
        scan(series.frames[2]);
        expect(texts()).toContain(`Scanned 1 of ${series.frames.length}`);
        scan(series.frames[0]);
        // VoiceOver hears the start once, not every part.
        expect(mockAnnounce.mock.calls).toEqual([[`Scanning ${series.frames.length} parts`]]);
    });

    it('offers to scan again when the extension switches to another backup', async () => {
        await mount();
        scan(series.frames[0]);
        expect(button('Scan again')).toBeUndefined();
        scan(other.frames[0]);
        mockHarness.render();
        expect(button('Scan again')).toBeDefined();

        button('Scan again').onPress();
        mockHarness.render();
        for (const frame of other.frames) camera().onBarcodeScanned({ data: frame });
        expect(onComplete).toHaveBeenCalledWith(other.message);
    });

    it('stops the camera and says so when frames contradict each other', async () => {
        await mount();
        const [head, tail] = series.frames[1].split(/:(?=[^:]*$)/);
        scan(series.frames[1]);
        scan(`${head}:${tail === 'hCDigJQgMg==' ? 'hCDigJQgMQ==' : 'hCDigJQgMg=='}`);

        expect(camera()).toBeUndefined();
        expect(texts().some(text => text.startsWith("The QR codes didn't match"))).toBe(true);
        expect(mockAnnounce).toHaveBeenLastCalledWith(
            "The QR codes didn't match each other. Scan again."
        );
        expect(button('Scan again')).toBeDefined();
        expect(onComplete).not.toHaveBeenCalled();
    });

    it('keeps the camera off while App Lock covers the app', async () => {
        mockCovered = true;
        await mount();
        expect(camera()).toBeUndefined();
        expect(find(node => node.type === 'Spinner')).toBeDefined();
    });

    it('sends a camera permission turned off for good to Settings', async () => {
        mockPermission = { status: 'denied', canAskAgain: false };
        await mount();
        expect(camera()).toBeUndefined();
        button('Open Settings').onPress();
        expect(mockOpenSettings).toHaveBeenCalledTimes(1);
        button('Cancel').onPress();
        expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('asks again while the system still allows it', async () => {
        mockPermission = { status: 'denied', canAskAgain: true };
        await mount();
        expect(button('Open Settings')).toBeUndefined();
        mockPermission = { status: 'granted', canAskAgain: true };
        button('Allow camera').onPress();
        await mockHarness.flush();
        expect(camera()).toBeDefined();
    });

    it('frames the camera, and the wait for it, at its share of the screen’s height', async () => {
        mockAppStyles = true;
        const frame = () =>
            find(
                node =>
                    node.type === 'View' &&
                    Object.assign({}, ...[node.props.style].flat(Infinity)).overflow === 'hidden'
            );
        // Asking first: the frame holds its place before the camera is there.
        mockPermission = new Promise(() => undefined) as any;
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => QrTransferScanner({ onComplete, onCancel }));
        const waiting = frame();
        expect(Object.assign({}, ...[waiting.style].flat(Infinity)).height).toBe(800 * 0.45);
        mockHarness.unmount();

        mockPermission = { status: 'granted', canAskAgain: true };
        await mount();
        expect(camera()).toBeDefined();
        expect(Object.assign({}, ...[frame().style].flat(Infinity)).height).toBe(800 * 0.45);
    });
});
