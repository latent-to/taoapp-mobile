/**
 * The reveal screen shows an account's secret only to whoever passes a fresh challenge on
 * the screen itself, and drops it the moment the app leaves the foreground. Drawn through
 * the real screen: the challenge, the storage read and the app state are the doubles.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
type Auth = { ok: true } | { ok: false; reason: string };
const mockRequireFreshAuthentication = jest.fn<Promise<Auth>, [string]>();
const mockGetCapability = jest.fn();
type Pending = { walletId: string; resolve: (secret: string | null) => void };
const mockReads: Pending[] = [];
const mockReadSecretForReveal = jest.fn(
    (walletId: string) =>
        new Promise<string | null>(resolve => mockReads.push({ walletId, resolve }))
);
const mockUseScreenshotProtection = jest.fn();
let mockAppStateListener: ((next: string) => void) | null = null;
const mockAppState = {
    currentState: 'active',
    addEventListener: jest.fn((_event: string, listener: (next: string) => void) => {
        mockAppStateListener = listener;
        return { remove: () => (mockAppStateListener = null) };
    }),
};

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    AppState: mockAppState,
    ScrollView: 'Scroll',
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    View: 'View',
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ goBack: jest.fn() }),
    useRoute: () => ({ params: { walletId: 'w1' } }),
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'Button' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'Notice' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'Help' }));
jest.mock('@/src/components/ui/SeedWordGrid', () => ({ SeedWordGrid: 'SeedWords' }));
jest.mock('@/src/contexts/AppLockContext', () => ({
    useAppLock: () => ({
        getCapability: mockGetCapability,
        requireFreshAuthentication: mockRequireFreshAuthentication,
    }),
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ wallets: [{ id: 'w1', label: 'Main', cryptoType: 'sr25519' }] }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/lib/in-app-wallet', () => ({
    readSecretForReveal: (walletId: string) => mockReadSecretForReveal(walletId),
}));
jest.mock('@/src/lib/screenshot-protection', () => ({
    useScreenshotProtection: () => mockUseScreenshotProtection(),
}));
jest.mock('@/src/lib/account-secret', () => ({
    normalizeAccountSecret: (value: string) => value.trim(),
    classifyAccountSecret: (value: string) => (value.startsWith('0x') ? 'hex-seed' : 'mnemonic'),
}));
jest.mock('@/src/lib/sentry-utils', () => ({ captureError: jest.fn() }));
jest.mock('@/src/lib/secret-clipboard', () => ({
    copySecretToClipboard: jest.fn(),
    showSecretClipboardWarning: jest.fn(),
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { background: {}, text: {}, status: {} } }),
    spacing: {},
    textStyles: () => ({}),
    typography: { fontSize: {}, fontFamily: {} },
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));

const { RevealSecretScreen } =
    require('../RevealSecretScreen') as typeof import('../RevealSecretScreen');

const PHRASE = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima';
const HEX = `0x${'ab'.repeat(32)}`;

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const nodes = () => walk(mockHarness.output);
const button = (label: string) =>
    nodes().find(node => node.type === 'Button' && node.props.label === label)?.props;
/** Every string the screen draws, words of a grid included. */
const drawnText = () =>
    nodes()
        .flatMap(node => [
            ...(Array.isArray(node.props?.children) ? node.props.children : [node.props?.children]),
            ...(node.props?.words ?? []),
        ])
        .filter((value: unknown) => typeof value === 'string')
        .join(' ');
const showsSecret = (secret: string) => drawnText().includes(secret.split(' ')[0]);

async function pressReveal() {
    // The press stays open while the storage read is held; the test answers it later.
    void button('Reveal')!.onPress();
    await mockHarness.flush();
}
async function answerRead(index: number, secret: string | null) {
    mockReads[index].resolve(secret);
    await mockHarness.flush();
}
async function moveAppTo(status: string) {
    mockAppState.currentState = status;
    mockAppStateListener!(status);
    mockHarness.render();
    await mockHarness.flush();
}

beforeEach(async () => {
    mockReads.length = 0;
    mockReadSecretForReveal.mockClear();
    mockRequireFreshAuthentication.mockReset();
    mockUseScreenshotProtection.mockClear();
    mockGetCapability.mockResolvedValue({ available: true });
    mockAppState.currentState = 'active';
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => RevealSecretScreen());
    await mockHarness.flush();
});
afterEach(() => mockHarness.unmount());

describe('revealing a secret', () => {
    it('opens locked and protected from screenshots, with nothing read', () => {
        expect(mockUseScreenshotProtection).toHaveBeenCalled();
        expect(button('Reveal')).toBeDefined();
        expect(mockReadSecretForReveal).not.toHaveBeenCalled();
        expect(nodes().some(node => node.type === 'SeedWords')).toBe(false);
    });

    it('reads nothing and shows nothing when the challenge fails or is cancelled', async () => {
        mockRequireFreshAuthentication.mockResolvedValueOnce({ ok: false, reason: 'failed' });
        await pressReveal();
        expect(mockRequireFreshAuthentication).toHaveBeenCalledWith('Show seed phrase');
        expect(mockReadSecretForReveal).not.toHaveBeenCalled();
        expect(drawnText()).toContain('Could not confirm it is you. Try again.');
        expect(button('Reveal')).toBeDefined();

        mockRequireFreshAuthentication.mockResolvedValueOnce({ ok: false, reason: 'cancelled' });
        await pressReveal();
        expect(mockReadSecretForReveal).not.toHaveBeenCalled();
        expect(nodes().some(node => node.type === 'SeedWords')).toBe(false);
        expect(button('Reveal')).toBeDefined();
    });

    it('shows the phrase after a passed challenge and drops it when the app leaves', async () => {
        mockRequireFreshAuthentication.mockResolvedValue({ ok: true });
        await pressReveal();
        expect(mockReadSecretForReveal).toHaveBeenCalledWith('w1');
        await answerRead(0, PHRASE);
        expect(showsSecret(PHRASE)).toBe(true);

        await moveAppTo('background');
        expect(showsSecret(PHRASE)).toBe(false);
        expect(nodes().some(node => node.type === 'SeedWords')).toBe(false);
        expect(button('Reveal')).toBeDefined();

        // Coming back costs a fresh challenge: the gate stays until it passes again.
        await moveAppTo('active');
        expect(showsSecret(PHRASE)).toBe(false);
        expect(mockRequireFreshAuthentication).toHaveBeenCalledTimes(1);
    });

    it('drops a phrase on resigning to the app switcher too', async () => {
        mockRequireFreshAuthentication.mockResolvedValue({ ok: true });
        await pressReveal();
        await answerRead(0, PHRASE);
        await moveAppTo('inactive');
        expect(showsSecret(PHRASE)).toBe(false);
    });

    it('never shows a read answered under a grant a backgrounding retired', async () => {
        mockRequireFreshAuthentication.mockResolvedValue({ ok: true });
        await pressReveal();
        await moveAppTo('background');
        await moveAppTo('active');
        await pressReveal();
        expect(mockReads).toHaveLength(2);

        // The retired read lands while the fresh one is still in flight: it is refused.
        await answerRead(0, PHRASE);
        expect(showsSecret(PHRASE)).toBe(false);
        expect(drawnText()).toContain('Reading from secure storage…');

        await answerRead(1, 'kilo lima mike november oscar papa quebec romeo sierra');
        expect(drawnText()).toContain('kilo');
        expect(showsSecret(PHRASE)).toBe(false);
    });

    it('draws a hex key that the OS copy menu cannot select', async () => {
        mockRequireFreshAuthentication.mockResolvedValue({ ok: true });
        await pressReveal();
        await answerRead(0, HEX);
        const key = nodes().find(node => node.props?.testID === 'reveal-secret-hex');
        expect(key.props.children).toBe(HEX);
        expect(key.props.selectable).toBeUndefined();
        expect(button('Copy')).toBeDefined();
    });
});
