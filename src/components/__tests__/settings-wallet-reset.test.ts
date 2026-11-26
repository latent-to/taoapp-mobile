/**
 * Deleting all wallet data from Settings' danger zone: the row opens a sheet, the typed DELETE
 * enables its button, the deletion runs only behind a fresh challenge, and a reset that passed
 * its commit barrier holds the sheet in a blocking restart state. Drawn through the real row
 * and the real sheet; the device and the deletion itself are the doubles.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { WalletResetError } from '@/src/lib/wallet-reset';

let mockHarness: ReactHookHarness<any>;
let mockAppLockStatus = 'disabled';
const mockGetCapability = jest.fn();
type Auth = { ok: true } | { ok: false; reason: string };
const mockRequireFreshAuthentication = jest.fn<Promise<Auth>, [string]>();
const mockResetWalletData = jest.fn();
const mockRetryReload = jest.fn(async () => undefined);
const mockKeyboardDismiss = jest.fn();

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
    Keyboard: { dismiss: () => mockKeyboardDismiss() },
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    View: 'View',
}));
jest.mock('@/src/components/SettingsRow', () => ({ SettingsRow: 'Row' }));
// The row's own tests read the sheet's props; the sheet is drawn by its own describe.
jest.mock('@/src/components/WalletResetSheet', () => ({ WalletResetSheet: 'Sheet' }));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'Button' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/ui/FieldLabel', () => ({ FieldLabel: 'FieldLabel' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'Notice' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'Loading' }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/contexts/AppLockContext', () => ({
    useAppLock: () => ({
        state: { status: mockAppLockStatus },
        getCapability: mockGetCapability,
        requireFreshAuthentication: mockRequireFreshAuthentication,
    }),
}));
jest.mock('@/src/contexts/WatchSyncContext', () => ({
    useWatchSync: () => ({ clearPrivateData: jest.fn() }),
}));
jest.mock('@/src/lib/wallet-reset-runtime', () => ({
    resetWalletData: (...args: unknown[]) => mockResetWalletData(...args),
    retryStagedWalletResetReload: () => mockRetryReload(),
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { text: {}, background: {} } }),
    componentSizes: {},
    spacing: {},
    textStyles: () => ({}),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));

const { SettingsWalletReset } =
    require('../SettingsWalletReset') as typeof import('../SettingsWalletReset');
const { WalletResetSheet } = jest.requireActual(
    '../WalletResetSheet'
) as typeof import('../WalletResetSheet');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const nodes = () => walk(mockHarness.output);
const row = () => nodes().find(node => node.props?.testID === 'wallet-reset-row').props;
const sheet = () => nodes().find(node => node.type === 'Sheet').props;

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (cause: unknown) => void;
    const promise = new Promise<T>((yes, no) => {
        resolve = yes;
        reject = no;
    });
    return { promise, resolve, reject };
}

async function openAndConfirm() {
    row().onPress();
    mockHarness.render();
    sheet().onConfirm();
    await mockHarness.flush();
}

describe('the wallet reset row', () => {
    beforeEach(() => {
        // The row logs a failed reset; the words on the sheet are what is under test.
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        mockAppLockStatus = 'disabled';
        mockGetCapability.mockReset().mockResolvedValue({ available: true });
        mockRequireFreshAuthentication.mockReset().mockResolvedValue({ ok: true });
        mockResetWalletData.mockReset().mockResolvedValue(undefined);
        mockRetryReload.mockClear();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => SettingsWalletReset({}));
    });
    afterEach(() => {
        mockHarness.unmount();
        jest.restoreAllMocks();
    });

    it('opens the confirmation sheet and deletes nothing on its own', () => {
        expect(sheet().visible).toBe(false);
        row().onPress();
        mockHarness.render();
        expect(sheet().visible).toBe(true);
        expect(mockRequireFreshAuthentication).not.toHaveBeenCalled();
        expect(mockResetWalletData).not.toHaveBeenCalled();
    });

    it('deletes only after a fresh challenge passes, saying it is confirming meanwhile', async () => {
        const challenge = deferred<Auth>();
        mockRequireFreshAuthentication.mockReturnValue(challenge.promise);
        await openAndConfirm();
        expect(mockRequireFreshAuthentication).toHaveBeenCalledWith('Delete all wallet data');
        expect(mockResetWalletData).not.toHaveBeenCalled();
        expect(sheet()).toEqual(
            expect.objectContaining({ busy: true, busyLabel: 'Confirming identity…' })
        );
        // The sheet cannot be closed while the challenge is up.
        sheet().onClose();
        mockHarness.render();
        expect(sheet().visible).toBe(true);

        challenge.resolve({ ok: true });
        await mockHarness.flush();
        expect(mockResetWalletData).toHaveBeenCalledTimes(1);
    });

    it('deletes nothing when the challenge fails, and says why', async () => {
        mockRequireFreshAuthentication.mockResolvedValue({ ok: false, reason: 'failed' });
        await openAndConfirm();
        expect(mockResetWalletData).not.toHaveBeenCalled();
        expect(sheet()).toEqual(
            expect.objectContaining({
                busy: false,
                error: 'Could not confirm it is you. Try again.',
            })
        );
    });

    it('deletes nothing and says nothing when the challenge is dismissed', async () => {
        mockRequireFreshAuthentication.mockResolvedValue({ ok: false, reason: 'cancelled' });
        await openAndConfirm();
        expect(mockResetWalletData).not.toHaveBeenCalled();
        expect(sheet().error).toBeNull();
    });

    it('refuses while device authentication is unavailable and no wallet PIN can stand in', async () => {
        mockGetCapability.mockResolvedValue({ available: false, reason: 'unavailable' });
        await openAndConfirm();
        expect(mockRequireFreshAuthentication).not.toHaveBeenCalled();
        expect(mockResetWalletData).not.toHaveBeenCalled();
        expect(sheet().error).toBe(
            'Device authentication is unavailable. Restore it in system settings, then try again.'
        );
    });

    it('lets a wallet PIN confirm when the device authentication is unavailable', async () => {
        mockAppLockStatus = 'enabled';
        mockHarness.render();
        mockGetCapability.mockResolvedValue({ available: false, reason: 'unavailable' });
        await openAndConfirm();
        expect(mockRequireFreshAuthentication).toHaveBeenCalledWith('Delete all wallet data');
        expect(mockResetWalletData).toHaveBeenCalledTimes(1);
    });

    it('runs one reset however often the button is pressed while it runs', async () => {
        const challenge = deferred<Auth>();
        mockRequireFreshAuthentication.mockReturnValue(challenge.promise);
        row().onPress();
        mockHarness.render();
        const confirm = sheet().onConfirm;
        confirm();
        confirm();
        await mockHarness.flush();
        sheet().onConfirm();
        await mockHarness.flush();
        challenge.resolve({ ok: true });
        await mockHarness.flush();
        expect(mockGetCapability).toHaveBeenCalledTimes(1);
        expect(mockRequireFreshAuthentication).toHaveBeenCalledTimes(1);
        expect(mockResetWalletData).toHaveBeenCalledTimes(1);
    });

    it('holds a committed reset in a blocking restart state when the reload fails', async () => {
        mockResetWalletData.mockRejectedValue(new WalletResetError('reload'));
        await openAndConfirm();
        expect(sheet()).toEqual(expect.objectContaining({ restartRequired: true, error: null }));

        // No way back into the stale session: closing is refused and no second reset starts.
        sheet().onClose();
        mockHarness.render();
        expect(sheet().visible).toBe(true);
        sheet().onConfirm();
        await mockHarness.flush();
        expect(mockRequireFreshAuthentication).toHaveBeenCalledTimes(1);
        expect(mockResetWalletData).toHaveBeenCalledTimes(1);

        // The way out is the reload alone: no new challenge, no repeated deletion.
        sheet().onRetryRestart();
        expect(mockRetryReload).toHaveBeenCalledTimes(1);
        expect(mockRequireFreshAuthentication).toHaveBeenCalledTimes(1);
    });

    it('leaves an uncommitted failure dismissable, with its words, and open to another try', async () => {
        mockResetWalletData.mockRejectedValueOnce(new WalletResetError('secure-data'));
        await openAndConfirm();
        expect(sheet()).toEqual(
            expect.objectContaining({
                restartRequired: false,
                busy: false,
                error: 'Some wallet data was deleted, but secure cleanup did not finish. Try again.',
            })
        );
        sheet().onConfirm();
        await mockHarness.flush();
        expect(mockResetWalletData).toHaveBeenCalledTimes(2);
    });

    it('lets an uncommitted failure be closed', async () => {
        mockResetWalletData.mockRejectedValue(new WalletResetError('reset-staging'));
        await openAndConfirm();
        sheet().onClose();
        mockHarness.render();
        expect(sheet().visible).toBe(false);
    });
});

describe('the wallet reset sheet', () => {
    const onConfirm = jest.fn();
    const onRetryRestart = jest.fn();
    const props = {
        visible: true,
        busy: false,
        busyLabel: 'Confirming identity…',
        restartRequired: false,
        onRetryRestart,
        error: null,
        onClose: jest.fn(),
        onConfirm,
    };
    const drawSheet = (overrides: Partial<typeof props> = {}) => {
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => WalletResetSheet({ ...props, ...overrides }));
    };
    const modal = () => nodes().find(node => node.type === 'BottomModal').props;
    const confirmButton = () =>
        walk(modal().footer).find(node => node.props?.testID === 'wallet-reset-confirm').props;

    beforeEach(() => {
        onConfirm.mockClear();
        onRetryRestart.mockClear();
    });
    afterEach(() => mockHarness.unmount());

    it('enables the delete button only once DELETE is typed', () => {
        drawSheet();
        expect(confirmButton().disabled).toBe(true);
        nodes()
            .find(node => node.props?.testID === 'wallet-reset-input')
            .props.onChangeText('DELETE');
        mockHarness.render();
        expect(confirmButton().disabled).toBe(false);
        confirmButton().onPress();
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(modal().dismissBlocked).toBe(false);
    });

    it('cannot be dismissed while the reset runs, and says what it is doing', () => {
        drawSheet({ busy: true });
        expect(modal().dismissBlocked).toBe(true);
        expect(modal().blockingOverlay.props).toEqual(
            expect.objectContaining({ status: 'loading', loadingLabel: 'Confirming identity…' })
        );
    });

    it('stays blocking past the commit barrier, offering only the restart', () => {
        drawSheet({ restartRequired: true });
        expect(modal().dismissBlocked).toBe(true);
        const overlay = modal().blockingOverlay.props;
        expect(overlay.status).toBe('failed');
        overlay.onRetry();
        expect(onRetryRestart).toHaveBeenCalledTimes(1);
        nodes()
            .find(node => node.props?.testID === 'wallet-reset-input')
            .props.onChangeText('DELETE');
        mockHarness.render();
        expect(confirmButton().disabled).toBe(true);
    });
});
