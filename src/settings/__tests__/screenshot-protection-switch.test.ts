/**
 * The Security page's screenshot protection switch: turning it on is free, dropping it costs a
 * passed challenge or, on a phone with nothing to challenge with, a confirmation. Every other
 * answer leaves the protection on. Driven through the real hook and the real decision; the
 * device and the preference store are the doubles.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockProtectionOn = true;
const mockStoreSet = jest.fn(async (_next: boolean) => true);
const mockGetCapability = jest.fn();
const mockRequireFreshAuthentication = jest.fn();
type AlertButton = { text: string; onPress?: () => void };
const mockAlert = jest.fn((_title: string, _body?: string, _buttons?: AlertButton[]) => {});

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    Alert: { alert: (...args: Parameters<typeof mockAlert>) => mockAlert(...args) },
    Platform: { OS: 'ios' },
}));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({}) }));
jest.mock('@/src/contexts/AppLockContext', () => ({
    useAppLock: () => ({
        getCapability: mockGetCapability,
        requireFreshAuthentication: mockRequireFreshAuthentication,
    }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/lib/screenshot-protection', () => ({
    screenshotProtectionStore: { set: (next: boolean) => mockStoreSet(next) },
    useScreenshotProtectionPreference: () => mockProtectionOn,
}));
// The other Settings items are not part of this switch.
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({}));
jest.mock('@/src/contexts/AppModeContext', () => ({}));
jest.mock('@/src/contexts/NetworkContext', () => ({}));
jest.mock('@/src/hooks/useDefaultPage', () => ({}));
jest.mock('@/src/hooks/useUsdToggle', () => ({}));
jest.mock('@/src/lib/app-lock-preference', () => ({}));
jest.mock('@/src/lib/ask-savant', () => ({}));
jest.mock('@/src/lib/ledger-auto-connect', () => ({}));
jest.mock('@/src/lib/screen-background', () => ({}));
jest.mock('@/src/lib/walletconnect/dapp-wallet-service', () => ({}));
jest.mock('@/src/lib/secret-clipboard', () => ({}));
jest.mock('@/src/lib/biometric-label', () => ({}));
jest.mock('@/src/theme', () => ({ useTheme: () => ({ colors: {} }) }));

const { useScreenshotProtectionSwitch } = require('../items') as typeof import('../items');

async function toggle() {
    mockHarness.output.onToggle();
    await mockHarness.flush();
}
const lastAlert = () => mockAlert.mock.calls.at(-1)!;

beforeEach(() => {
    mockProtectionOn = true;
    mockStoreSet.mockClear();
    mockAlert.mockClear();
    mockGetCapability.mockReset().mockResolvedValue({ available: true });
    mockRequireFreshAuthentication.mockReset();
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => useScreenshotProtectionSwitch());
});
afterEach(() => mockHarness.unmount());

describe('the screenshot protection switch', () => {
    it('turns the protection on without any challenge', async () => {
        mockProtectionOn = false;
        mockHarness.render();
        await toggle();
        expect(mockRequireFreshAuthentication).not.toHaveBeenCalled();
        expect(mockStoreSet.mock.calls).toEqual([[true]]);
    });

    it('turns it off once a fresh challenge passes', async () => {
        mockRequireFreshAuthentication.mockResolvedValue({ ok: true });
        await toggle();
        expect(mockRequireFreshAuthentication).toHaveBeenCalledWith(
            'Turn off screenshot protection'
        );
        expect(mockStoreSet.mock.calls).toEqual([[false]]);
    });

    it('keeps it on, saying nothing, when the challenge is dismissed', async () => {
        mockRequireFreshAuthentication.mockResolvedValue({ ok: false, reason: 'cancelled' });
        await toggle();
        expect(mockStoreSet).not.toHaveBeenCalled();
        expect(mockAlert).not.toHaveBeenCalled();
    });

    it('keeps it on and only explains when the challenge does not pass', async () => {
        for (const reason of ['failed', 'lockout', 'unavailable']) {
            mockRequireFreshAuthentication.mockResolvedValue({ ok: false, reason });
            await toggle();
            expect(lastAlert()[1]).toContain('Screenshot protection is still on.');
            // An explanation, not a choice: there is no button that turns it off.
            expect(lastAlert()[2]).toBeUndefined();
        }
        expect(mockStoreSet).not.toHaveBeenCalled();
    });

    it('asks a phone with no passcode to confirm, and turns it off only on Turn off', async () => {
        mockGetCapability.mockResolvedValue({ available: false, reason: 'not-configured' });
        await toggle();
        expect(mockRequireFreshAuthentication).not.toHaveBeenCalled();
        expect(mockStoreSet).not.toHaveBeenCalled();
        const buttons = lastAlert()[2]!;
        buttons.find(button => button.text === 'Cancel')?.onPress?.();
        expect(mockStoreSet).not.toHaveBeenCalled();
        buttons.find(button => button.text === 'Turn off')!.onPress!();
        expect(mockStoreSet.mock.calls).toEqual([[false]]);
    });

    it('never treats a passing native hiccup as a phone with no passcode', async () => {
        mockGetCapability.mockResolvedValue({ available: false, reason: 'unavailable' });
        mockRequireFreshAuthentication.mockResolvedValue({ ok: false, reason: 'unavailable' });
        await toggle();
        expect(mockRequireFreshAuthentication).toHaveBeenCalled();
        expect(mockStoreSet).not.toHaveBeenCalled();
    });
});
