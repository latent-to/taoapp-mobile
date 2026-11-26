import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { EMPTY_COLDKEY_IDENTITY, EMPTY_SUBNET_IDENTITY } from '@/src/lib/subnet-admin';
import { formatFeeAmount } from '@/src/lib/fee-breakdown';

let mockHarness: ReactHookHarness<any>;
let mockRoute: any;
let mockWallet: any;
let mockFeed: any;
let mockGeneration = 1;
const mockEligibility = jest.fn();
const mockOwnedSubnets = jest.fn();
const mockRootFeed: { read: () => { data: unknown } } = { read: () => ({ data: mockFeed.data }) };
const mockSign = jest.fn();
const mockBuild = jest.fn();
const mockSubmit = jest.fn();
const mockWatch = jest.fn();
const mockReadIdentity = jest.fn();
const mockCheck = jest.fn();
const mockEstimate = jest.fn();
const mockOpenAccountSheet = jest.fn();
const mockNavigation = {
    replace: jest.fn(),
    navigate: jest.fn(),
    goBack: jest.fn(),
    isFocused: () => true,
    addListener: () => () => {},
};
const mockSubtensor = {
    getColdkeyIdentity: mockReadIdentity,
    canSetColdkeyIdentity: mockEligibility,
    getOwnedSubnets: mockOwnedSubnets,
    getSubnetIdentity: mockReadIdentity,
    buildTransactionPayload: mockBuild,
    estimateFeeRao: mockEstimate,
    isConnected: true,
    submitSignedExtrinsic: mockSubmit,
    getRootClaimCheck: mockCheck,
};
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
    useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
jest.mock('react-native', () => ({
    Keyboard: { addListener: () => ({ remove: jest.fn() }), dismiss: jest.fn() },
    Platform: { OS: 'ios' },
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    StyleSheet: { create: (v: unknown) => v },
    View: 'View',
    Text: 'Text',
    ScrollView: 'Scroll',
    TouchableOpacity: 'Button',
}));
// Its words are `ownKeyRefusal`'s, pinned in wallet-store-signer.test.ts.
jest.mock('@/src/lib/signer-descriptor', () => ({
    ownKeyRefusal: (_wallet: unknown, watchOnly: string) => watchOnly,
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useFocusEffect: (fn: () => void | (() => void)) => mockHarness.useEffect(fn, [fn]),
    useRoute: () => mockRoute,
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
const mockLedgerCancel = jest.fn();
const mockLedgerBegin = jest.fn();
// Both screens sign through the one pipeline now; the fake walks its stages with the same
// low-level mocks the suite always drove (build, sign, submit, watch), so the pins hold.
const mockSignDirect = jest.fn();
jest.mock('@/src/hooks/useDirectSigning', () => ({
    useDirectSigning: () => ({
        signDirect: mockSignDirect,
        cancelLedger: mockLedgerCancel,
        ledgerProgress: null,
    }),
}));
jest.mock('@/src/hooks/useLedgerTransaction', () => ({
    useLedgerTransaction: () => ({
        begin: mockLedgerBegin,
        cancel: mockLedgerCancel,
        progress: null,
    }),
}));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => mockWallet }));
jest.mock('@/src/hooks/use-subtensor', () => ({ useSubtensor: () => mockSubtensor }));
jest.mock('@/src/hooks/useValuationInputs', () => ({
    useValuationInputs: () => ({ presentationSubnets: [] }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/hooks/useCachedFeed', () => ({
    useCachedFeed: (feed: unknown) => (feed === mockRootFeed ? mockFeed : { data: [] }),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: {}, generation: mockGeneration }),
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({ refresh: jest.fn() }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/contexts/TransactionMonitorContext', () => ({
    useTransactionMonitor: () => ({ watchExtrinsic: mockWatch }),
}));
jest.mock('@/src/lib/chain-feeds', () => ({ rootClaimFeed: mockRootFeed }));
jest.mock('@/src/backendless/useValidatorIdentities', () => ({
    useValidatorIdentities: () => ({ identities: null, byHotkey: new Map(), refresh: jest.fn() }),
}));
jest.mock('@/src/lib/tao-api-service', () => ({}));
jest.mock('@/src/lib/subtensor-ws-client', () => ({ STANDARD_ERA_PERIOD: 64 }));
jest.mock('@/src/lib/pending-transactions', () => ({
    assertAccountCanSign: jest.fn(),
    AccountSettlingError: class AccountSettlingError extends Error {},
    CHECKING_ON_CHAIN: 'Checking on chain…',
}));
// The account hold is the shared guard's (routed-signing), pinned in its own suite.
const mockAccountFree = jest.fn(async () => undefined);
jest.mock('@/src/lib/routed-signing', () => ({ assertAccountFree: () => mockAccountFree() }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({
        colors: { background: { primary: 'ground' }, text: { tertiary: 'muted' } },
    }),
    spacing: { md: 12, lg: 20 },
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/SwipeToConfirm', () => ({ SwipeToConfirm: 'Swipe' }));
jest.mock('@/src/components/SettingsRow', () => ({
    SettingsSection: 'Section',
    SettingsRow: 'Row',
    settingsSectionStyles: () => ({}),
}));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'Amount' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'Help' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'Loading' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/ValidatorLogo', () => ({ ValidatorLogo: 'Logo' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@/src/components/SubnetLogo', () => ({
    SUBNET_LOGO_DIMENSIONS: { lg: { width: 32, height: 32 } },
}));
jest.mock('@/src/components/ui/CheckboxMark', () => ({ CheckboxMark: 'Check' }));
jest.mock('@/src/components/AccountHeaderRow', () => ({ AccountHeaderRow: 'AccountRow' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/contexts/action-modals', () => ({
    useActionModals: () => ({ openAccountSheet: mockOpenAccountSheet }),
}));
jest.mock('@/src/components/swap/DetailsGroup', () => ({ DetailsRow: 'DetailsRow' }));
jest.mock('@/src/components/ui/KeyboardDoneBar', () => ({ useKeyboardDone: () => ({}) }));

const { IdentityEditScreen } = require('../IdentityEditScreen');
const { SubnetAdminScreen } = require('../SubnetAdminScreen');
const { ClaimRootScreen } = require('../ClaimRootScreen');
const { isRootClaimSnapshot } = require('@/src/lib/root-claim');
/** `SubnetLimit` on Finney and on testnet (spec 486). */
const FINNEY_SUBNET_LIMIT = 128;
const TESTNET_SUBNET_LIMIT = 1024;
const ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const HOTKEY = '5CsvRJXuR955WojnGMdok1hbhffZyB4N5ocrv82f3p5A2zVp';

function find(predicate: (node: any) => boolean, root = mockHarness.output): any {
    if (!root) return;
    if (Array.isArray(root)) return root.map(n => find(predicate, n)).find(Boolean);
    if (predicate(root)) return root.props;
    return find(predicate, root.props?.children ?? null);
}
const identitySlider = () => find(n => n.type === 'Swipe');
const claimSlider = () => find(n => n.props?.testID === 'root-claim-slider');
/** A validator's row as it draws: the pressable checkbox row inside `ClaimRow`. */
function claimRow(hotkey: string): any {
    let row: any;
    find(n => {
        if (n.type?.name === 'ClaimRow' && n.props.preview.hotkey === hotkey) row = n;
        return false;
    });
    return row?.type(row.props).props;
}
const claimFee = () => find(n => n.type === 'DetailsRow' && n.props.label === 'Network fee')?.value;
function editIdentity(value = 'Updated name') {
    find(n => n.type?.name === 'IdentityField').onChangeText(value);
    mockHarness.render();
}
function deferred() {
    let resolve!: (value: any) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}
beforeEach(() => {
    jest.clearAllMocks();
    mockLedgerBegin.mockReset();
    mockEligibility.mockReset().mockResolvedValue(true);
    mockOwnedSubnets.mockReset().mockResolvedValue([]);
    mockGeneration = 1;
    mockSign.mockReset();
    mockBuild.mockReset();
    mockSubmit.mockReset();
    mockWatch.mockReset();
    mockReadIdentity.mockReset();
    mockCheck.mockReset();
    mockEstimate.mockReset().mockResolvedValue(85_668n);
    mockWallet = {
        address: ADDRESS,
        activeWallet: { id: 'local', source: 'local', address: ADDRESS },
        signTransaction: mockSign,
    };
    mockRoute = { params: { target: 'coldkey' } };
    mockReadIdentity.mockResolvedValue(EMPTY_COLDKEY_IDENTITY);
    mockBuild.mockResolvedValue({ blockNumber: '0x01' });
    mockSignDirect.mockReset().mockImplementation(async input => {
        await input.check();
        input.assertCurrent();
        const payload = await mockBuild(mockWallet.address, input.method, input.signingProfile);
        // As the pipeline does: what was reviewed is still current, or nothing is signed.
        input.assertCurrent();
        input.onStatus('signing');
        const signed = await mockSign(payload);
        input.assertCurrent();
        input.onStatus('submitting');
        await mockSubmit(signed);
        input.onStatus('accepted');
        const outcome = await mockWatch({});
        if (outcome.status === 'included' && outcome.dispatchSuccess === true)
            return { status: 'success', receipt: {}, settlement: { verdict: 'confirmed' } };
        if (outcome.status === 'included')
            return {
                status: 'failed',
                landed: true,
                message: outcome.message,
                settlement: { verdict: 'did_not_happen', reason: outcome.message },
            };
        // Absent or unknown inside the live window is not a verdict: the journal chases it.
        return { status: 'timeout' };
    });
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('Identity confirmation', () => {
    it.each(['coldkey', 'subnet'])(
        'advances every %s field to the next text end, without an accessory or transaction',
        async target => {
            mockRoute = { params: { target, netuid: 1 } };
            const empty = target === 'subnet' ? EMPTY_SUBNET_IDENTITY : EMPTY_COLDKEY_IDENTITY;
            const loaded = Object.fromEntries(
                Object.entries(empty).map(([key, value]) => [
                    key,
                    key === 'additionalHex' ? value : 'Text 🦉',
                ])
            );
            mockReadIdentity.mockResolvedValue(loaded);
            mockHarness.render(IdentityEditScreen);
            await mockHarness.flush();
            const fields: any[] = [];
            find(node => {
                if (node.type?.name === 'IdentityField')
                    fields.push({ props: node.props, render: node.type });
                return false;
            });
            const inputs = fields.map(() => ({ focus: jest.fn(), setSelection: jest.fn() }));
            fields.forEach((field, i) => field.props.registerInputRef(inputs[i]));
            fields.forEach((field, i) => {
                const input = find(node => node.type === 'Input', field.render(field.props));
                expect(input.inputAccessoryViewID).toBeUndefined();
                expect(input.submitBehavior).toBe('submit');
                expect(input.returnKeyType).toBe(i === fields.length - 1 ? 'done' : 'next');
                input.onSubmitEditing();
                if (i < fields.length - 1) {
                    expect(inputs[i + 1].focus).toHaveBeenCalledTimes(1);
                    expect(inputs[i + 1].setSelection).toHaveBeenCalledWith(
                        'Text 🦉'.length,
                        'Text 🦉'.length
                    );
                }
            });
            expect(require('react-native').Keyboard.dismiss).toHaveBeenCalledTimes(1);
            expect(mockSign).not.toHaveBeenCalled();
            expect(identitySlider()).toMatchObject({
                disabled: true,
                slideLabel: 'No changes to save',
            });
        }
    );

    it.each(['coldkey', 'subnet'])(
        'puts %s validation and submission errors on the slider and clears obsolete errors on edit',
        async target => {
            mockRoute = { params: { target, netuid: 1 } };
            mockReadIdentity.mockResolvedValue(
                target === 'subnet' ? EMPTY_SUBNET_IDENTITY : EMPTY_COLDKEY_IDENTITY
            );
            mockHarness.render(IdentityEditScreen);
            await mockHarness.flush();
            const field = find(n => n.type?.name === 'IdentityField');
            editIdentity('x'.repeat(field.spec.limit + 1));
            // The limit is the slider's own red word; nothing stands above it.
            expect(identitySlider()).toMatchObject({
                disabled: true,
                slideLabel: `${field.spec.label}: max ${field.spec.limit} bytes`,
                labelTone: 'error',
            });
            expect(find(n => n.props?.testID === 'identity-issue-notice')).toBeUndefined();
            editIdentity();
            const message =
                'The signer could not complete this update. Review the connection before trying again.';
            mockSign.mockRejectedValueOnce(new Error(message));
            identitySlider().onConfirm();
            await mockHarness.flush();
            expect(identitySlider()).toMatchObject({
                disabled: false,
                slideLabel: 'Update failed',
                labelTone: 'error',
            });
            expect(find(n => n.type === 'Text' && n.props.children === message)).toBeUndefined();
            editIdentity('Another name');
            expect(identitySlider()).toMatchObject({
                disabled: false,
                slideLabel: 'Slide to update',
                labelTone: undefined,
            });
        }
    );

    it.each(['coldkey', 'subnet'])(
        'keeps %s edits gated and invalidates a gesture when edits or signer change',
        async target => {
            mockRoute = { params: { target, netuid: 1 } };
            mockReadIdentity.mockResolvedValue(
                target === 'subnet' ? EMPTY_SUBNET_IDENTITY : EMPTY_COLDKEY_IDENTITY
            );
            mockHarness.render(IdentityEditScreen);
            await mockHarness.flush();
            expect(identitySlider().disabled).toBe(true);
            identitySlider().onConfirm();
            await mockHarness.flush();
            expect(mockBuild).not.toHaveBeenCalled();
            const initial = identitySlider().resetToken;
            editIdentity();
            expect(identitySlider().disabled).toBe(false);
            expect(identitySlider().resetToken).not.toBe(initial);
            const edited = identitySlider().resetToken;
            mockWallet.activeWallet = { id: 'watch', source: 'viewonly' };
            mockHarness.render();
            expect(identitySlider().disabled).toBe(true);
            expect(identitySlider().resetToken).not.toBe(edited);
            identitySlider().onConfirm();
            await mockHarness.flush();
            expect(mockSign).not.toHaveBeenCalled();
        }
    );

    it.each(['coldkey', 'subnet'])(
        'runs one %s transaction, reports each stage and permits retry after rejection',
        async target => {
            mockRoute = { params: { target, netuid: 1 } };
            mockReadIdentity.mockResolvedValue(
                target === 'subnet' ? EMPTY_SUBNET_IDENTITY : EMPTY_COLDKEY_IDENTITY
            );
            mockHarness.render(IdentityEditScreen);
            await mockHarness.flush();
            editIdentity();
            const signing = deferred(),
                submitting = deferred(),
                confirming = deferred();
            mockSign.mockReturnValue(signing.promise);
            mockSubmit.mockReturnValue(submitting.promise);
            mockWatch.mockReturnValue(confirming.promise);
            const confirm = identitySlider().onConfirm;
            confirm();
            confirm();
            await mockHarness.flush();
            expect(mockBuild).toHaveBeenCalledTimes(1);
            expect(mockBuild.mock.calls[0][1].callName).toBe(
                target === 'subnet' ? 'set_subnet_identity' : 'set_identity'
            );
            expect(mockSign).toHaveBeenCalledTimes(1);
            expect(identitySlider()).toMatchObject({
                disabled: true,
                status: 'signing',
                statusLabel: 'Signing…',
            });
            signing.resolve('signed');
            await mockHarness.flush();
            expect(identitySlider()).toMatchObject({
                status: 'submitting',
                statusLabel: 'Submitting…',
            });
            submitting.resolve('hash');
            await mockHarness.flush();
            expect(identitySlider()).toMatchObject({
                status: 'submitting',
                statusLabel: 'Confirming…',
            });
            confirming.resolve({
                status: 'included',
                dispatchSuccess: false,
                message: 'The chain refused this update.',
            });
            await mockHarness.flush();
            expect(identitySlider()).toMatchObject({ disabled: false, status: 'idle' });
            mockSign.mockRejectedValueOnce(new Error('Rejected by signer'));
            identitySlider().onConfirm();
            await mockHarness.flush();
            expect(mockSign).toHaveBeenCalledTimes(2);
            expect(identitySlider()).toMatchObject({ disabled: false, status: 'idle' });
        }
    );
});

describe('Identity network fee', () => {
    const feeRow = () => find(n => n.props?.testID === 'identity-fee-row');
    const feeFigure = () => find(n => n.type === 'DetailsRow').value;
    const settle = async () => {
        // The fee is priced once typing settles.
        await new Promise(resolve => setTimeout(resolve, 450));
        await mockHarness.flush();
    };

    it.each(['coldkey', 'subnet'])(
        'prices the %s call it signs from the moment the form is read, and again as it changes',
        async target => {
            mockRoute = { params: { target, netuid: 1 } };
            mockReadIdentity.mockResolvedValue(
                target === 'subnet' ? EMPTY_SUBNET_IDENTITY : EMPTY_COLDKEY_IDENTITY
            );
            mockHarness.render(IdentityEditScreen);
            await mockHarness.flush();
            // Shown at once, before anything is edited or the slider can sign.
            expect(feeRow()).toBeDefined();
            expect(feeFigure()).toBe('Estimating…');
            await settle();
            expect(mockEstimate).toHaveBeenCalledTimes(1);
            expect(feeFigure()).toBe(formatFeeAmount(85_668n));

            editIdentity();
            expect(feeFigure()).toBe('Estimating…');
            await settle();
            expect(mockEstimate).toHaveBeenCalledTimes(2);
            expect(feeFigure()).toBe(formatFeeAmount(85_668n));

            identitySlider().onConfirm();
            await mockHarness.flush();
            expect(mockBuild).toHaveBeenCalledTimes(1);
            const [estimatedSigner, estimatedMethod, estimatedProfile] = mockEstimate.mock.calls[1];
            const [signer, signedMethod, profile] = mockBuild.mock.calls[0];
            expect(estimatedSigner).toBe(signer);
            expect(estimatedProfile).toBe(profile);
            expect(estimatedMethod).toEqual(signedMethod);
        }
    );

    it('stops before signing when only the About payload moved on chain', async () => {
        mockReadIdentity
            .mockResolvedValueOnce(EMPTY_COLDKEY_IDENTITY)
            .mockResolvedValue({ ...EMPTY_COLDKEY_IDENTITY, additionalHex: '0x01' });
        mockHarness.render(IdentityEditScreen);
        await mockHarness.flush();
        editIdentity();
        identitySlider().onConfirm();
        await mockHarness.flush();
        expect(mockBuild).not.toHaveBeenCalled();
        expect(mockSign).not.toHaveBeenCalled();
        // Read again and priced anew: the page shows it, and waits for a new slide.
        expect(identitySlider()).toMatchObject({
            disabled: false,
            slideLabel: 'Slide to update',
            labelTone: undefined,
        });
        // It moved again by the next slide: said this time, not read again in silence.
        mockReadIdentity.mockResolvedValue({ ...EMPTY_COLDKEY_IDENTITY, additionalHex: '0x02' });
        identitySlider().onConfirm();
        await mockHarness.flush();
        expect(mockSign).not.toHaveBeenCalled();
        // A review that moved is a failed attempt: red, and sliding again retries.
        expect(identitySlider()).toMatchObject({
            slideLabel: 'Review again',
            labelTone: 'error',
        });
        expect(find(n => n.props?.testID === 'identity-issue-notice')).toBeUndefined();
    });
});

it.each(['account', 'network'])(
    'releases Identity confirmation after Ledger %s cancellation',
    async scope => {
        mockWallet.activeWallet = { id: 'ledger', source: 'ledger' };
        const signing = deferred();
        // The Ledger branch lives inside the one pipeline now (`useDirectSigning`, covered by
        // its own suite); the screen only sees the signature's promise and its rejection.
        mockSignDirect.mockImplementation(async input => {
            input.onStatus('signing');
            await signing.promise;
            return { status: 'timeout' };
        });
        mockHarness.render(IdentityEditScreen);
        await mockHarness.flush();
        editIdentity();
        identitySlider().onConfirm();
        await mockHarness.flush();
        expect(identitySlider().status).toBe('signing');
        if (scope === 'network') mockGeneration += 1;
        else mockWallet.activeWallet = { id: 'other', source: 'local' };
        mockHarness.render();
        signing.reject(new Error('Cancelled'));
        await mockHarness.flush();
        expect(mockSubmit).not.toHaveBeenCalled();
        expect(identitySlider().status).toBe('idle');
    }
);

describe('Root claim confirmation', () => {
    beforeEach(async () => {
        const preview = {
            hotkey: HOTKEY,
            accruedRao: '2000000',
            redeemableRao: '2000000',
            forfeitedRao: '0',
            rows: 1,
            dustRows: 0,
        };
        mockFeed = {
            key: 'network:account',
            refresh: jest.fn(),
            // A snapshot as the chain feed stores it (schema 3): one counted fund per
            // validator, this chain's subnet limit, and the claim-all admission.
            data: {
                kind: 'ready',
                coldkey: ADDRESS,
                previews: [preview, { ...preview, hotkey: ADDRESS }],
                funds: [
                    { hotkey: HOTKEY, rows: 1, legacyRows: 0, pending: 0 },
                    { hotkey: ADDRESS, rows: 1, legacyRows: 0, pending: 0 },
                ],
                subnetLimit: FINNEY_SUBNET_LIMIT,
                thresholdRao: '500000',
                claimFeeRao: '1000',
                claimAll: { fits: true, work: 4, feeRao: '1500' },
            },
        };
        expect(isRootClaimSnapshot(mockFeed.data)).toBe(true);
        mockCheck.mockResolvedValue({
            preview,
            feeRao: 1000n,
            thresholdRao: 500000n,
            fund: { hotkey: HOTKEY, rows: 1, legacyRows: 0, pending: 0 },
            subnetLimit: FINNEY_SUBNET_LIMIT,
        });
        mockEstimate.mockImplementation(async (_signer: string, method: any) =>
            method.callName === 'claim_root' ? 1500n : 1000n
        );
        mockHarness.render(ClaimRootScreen);
        await mockHarness.flush();
    });

    it('opens on every paying validator, priced as the one call that claims them all', () => {
        expect(claimRow(HOTKEY).accessibilityState).toEqual({ checked: true, disabled: false });
        expect(claimRow(ADDRESS).accessibilityState).toEqual({ checked: true, disabled: false });
        expect(claimSlider()).toMatchObject({ disabled: false, slideLabel: 'Slide to claim all' });
        expect(mockEstimate).toHaveBeenLastCalledWith(
            ADDRESS,
            { moduleName: 'SubtensorModule', callName: 'claim_root', args: { subnets: [] } },
            'standard'
        );
        expect(claimFee()).toBe('≤ 0.000001500 τ');
    });

    it('warns beside the fee when the claim would cost more than it pays', async () => {
        const feeRow = () => find(n => n.type === 'DetailsRow' && n.props.label === 'Network fee');
        expect(feeRow().warning).toBeUndefined();
        // A page opened while claim_root costs more than the 4,000,000 rao both pay together.
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockEstimate.mockResolvedValue(5_000_000n);
        mockHarness.render(ClaimRootScreen);
        await mockHarness.flush();
        expect(feeRow().warning).toBe('root-claim-fee');
    });

    it('selects one validator or none — never a set in between', async () => {
        claimRow(HOTKEY).onPress();
        mockHarness.render();
        await mockHarness.flush();
        expect(claimRow(HOTKEY).accessibilityState.checked).toBe(true);
        expect(claimRow(ADDRESS).accessibilityState.checked).toBe(false);
        expect(claimSlider()).toMatchObject({ disabled: false, slideLabel: 'Slide to claim' });
        expect(mockEstimate.mock.calls.at(-1)[1].callName).toBe('claim_root_with_hotkey');
        expect(claimFee()).toBe('≤ 0.000001000 τ');

        claimRow(ADDRESS).onPress();
        mockHarness.render();
        expect(claimRow(HOTKEY).accessibilityState.checked).toBe(false);
        expect(claimRow(ADDRESS).accessibilityState.checked).toBe(true);

        claimRow(ADDRESS).onPress();
        mockHarness.render();
        expect(claimSlider()).toMatchObject({ disabled: true, slideLabel: 'Select one or all' });
        expect(find(n => n.props?.testID === 'ClaimRootSummary').accessibilityElementsHidden).toBe(
            true
        );

        find(n => n.props?.testID === 'ClaimRootSelectAll').onPress();
        mockHarness.render();
        expect(claimSlider().slideLabel).toBe('Slide to claim all');
    });

    it('opens on the largest validator and says why there is no all when the chain refuses it', async () => {
        mockFeed.data = { ...mockFeed.data, claimAll: { fits: false, work: 300, feeRao: null } };
        mockHarness.render();
        await mockHarness.flush();
        expect(claimRow(HOTKEY).accessibilityState.checked).toBe(true);
        expect(claimRow(ADDRESS).accessibilityState.checked).toBe(false);
        expect(claimSlider()).toMatchObject({ disabled: false, slideLabel: 'Slide to claim' });
        expect(find(n => n.props?.testID === 'ClaimRootSelectAll')).toBeUndefined();
        const tooMany = find(n => n.props?.testID === 'ClaimRootTooMany');
        expect(tooMany.children[0].props.children).toBe('Too many for one claim');
        expect(tooMany.children[1].props.topic).toBe('root-claim-all');
        // The row's own tap clears the one selected.
        claimRow(HOTKEY).onPress();
        mockHarness.render();
        expect(claimRow(HOTKEY).accessibilityState.checked).toBe(false);
        expect(claimSlider()).toMatchObject({ disabled: true, slideLabel: 'Select one or all' });
    });

    it('claims a validator too large alone only together with all, by this chain’s subnet limit', async () => {
        const heavy = (subnetLimit: number, rows: number) => ({
            ...mockFeed.data,
            funds: [
                { hotkey: HOTKEY, rows, legacyRows: 0, pending: 0 },
                { hotkey: ADDRESS, rows: 1, legacyRows: 0, pending: 0 },
            ],
            subnetLimit,
        });
        // Testnet, 135 escrow rows: past a single claim's budget, inside claim_root's walk.
        mockFeed.data = heavy(TESTNET_SUBNET_LIMIT, 135);
        mockHarness.render();
        await mockHarness.flush();
        expect(claimRow(HOTKEY).accessibilityState).toEqual({ checked: true, disabled: false });
        expect(claimSlider().slideLabel).toBe('Slide to claim all');
        claimRow(HOTKEY).onPress();
        mockHarness.render();
        expect(claimSlider()).toMatchObject({
            disabled: true,
            slideLabel: 'Too large · claim all',
        });
        // Finney: a full fund of 129 rows — every subnet and the root slot — is its own claim.
        mockFeed.data = heavy(FINNEY_SUBNET_LIMIT, 129);
        mockHarness.render();
        await mockHarness.flush();
        expect(claimSlider()).toMatchObject({ disabled: false, slideLabel: 'Slide to claim' });
    });

    it('says nothing is claimable yet when no validator pays, with no count of nothing', async () => {
        mockFeed.data.previews[0].redeemableRao = '1';
        mockFeed.data.previews[1].redeemableRao = '1';
        mockHarness.render();
        await mockHarness.flush();
        expect(claimSlider()).toMatchObject({ disabled: true, slideLabel: 'Nothing to claim yet' });
        expect(find(n => n.props?.testID === 'ClaimRootSelectedCount')).toBeUndefined();
        expect(find(n => n.props?.testID === 'ClaimRootSelectAll')).toBeUndefined();
    });

    it('prices the fee again after a re-check found it higher', async () => {
        const signing = deferred();
        mockSign.mockReturnValue(signing.promise);
        const pricings = mockEstimate.mock.calls.length;
        // Right before signing, claim_root reads at more than the fee on screen.
        mockRootFeed.read = () => ({
            data: { ...mockFeed.data, claimAll: { fits: true, work: 4, feeRao: '1600' } },
        });
        mockEstimate.mockImplementation(async () => 1600n);
        claimSlider().onConfirm();
        await mockHarness.flush();
        mockHarness.render();
        await mockHarness.flush();
        expect(mockSign).not.toHaveBeenCalled();
        // A failure is the slider's red word; nothing stands above it.
        expect(find(n => n.props?.testID === 'ClaimRootMessage')).toBeUndefined();
        expect(claimSlider()).toMatchObject({ slideLabel: 'Review again', labelTone: 'error' });
        expect(mockEstimate.mock.calls.length).toBe(pricings + 1);
        expect(claimFee()).toBe('≤ 0.000001600 τ');
        mockRootFeed.read = () => ({ data: mockFeed.data });
    });

    it('switches accounts from the pinned row, and holds it while a claim is under way', async () => {
        const accountRow = () => find(n => n.type === 'AccountRow');
        expect(accountRow().disabled).toBe(false);
        // The account signs here: the header draws a Ledger’s state in its badge.
        expect(accountRow().signing).toBe(true);
        accountRow().onPress();
        expect(mockOpenAccountSheet).toHaveBeenCalledWith({ view: 'switcher' });
        const signing = deferred();
        mockSign.mockReturnValue(signing.promise);
        claimSlider().onConfirm();
        await mockHarness.flush();
        expect(accountRow().disabled).toBe(true);
        accountRow().onPress();
        expect(mockOpenAccountSheet).toHaveBeenCalledTimes(1);
        signing.reject(new Error('Rejected by signer'));
        await mockHarness.flush();
        expect(accountRow().disabled).toBe(false);
    });

    it('invalidates a pending gesture when amounts, selection or network identity change', () => {
        const initial = claimSlider().resetToken;
        mockFeed.data = { ...mockFeed.data, claimFeeRao: '1001' };
        mockHarness.render();
        expect(claimSlider().resetToken).not.toBe(initial);
        const amounts = claimSlider().resetToken;
        claimRow(HOTKEY).onPress();
        mockHarness.render();
        expect(claimSlider().resetToken).not.toBe(amounts);
        const selected = claimSlider().resetToken;
        mockFeed.key = 'another-network:account';
        mockHarness.render();
        expect(claimSlider().resetToken).not.toBe(selected);
    });

    it('blocks watch-only accounts and rows below the minimum', () => {
        mockWallet.activeWallet.source = 'viewonly';
        mockHarness.render();
        expect(claimSlider()).toMatchObject({
            disabled: true,
            slideLabel: 'Watch-only account',
            labelTone: 'error',
        });
        mockWallet.activeWallet.source = 'local';
        mockFeed.data.previews[0].redeemableRao = '1';
        mockHarness.render();
        expect(claimRow(HOTKEY).accessibilityState).toEqual({ checked: false, disabled: true });
    });

    it('signs no second claim while the last one of this account can still land', async () => {
        const { AccountSettlingError } = jest.requireMock('@/src/lib/pending-transactions');
        mockAccountFree.mockRejectedValueOnce(
            new AccountSettlingError(
                'The last transaction from this account is still being checked on chain.'
            )
        );
        claimSlider().onConfirm();
        await mockHarness.flush();
        // The shared hold stopped it before anything was built or signed, and it is not a failure.
        expect(mockSignDirect).not.toHaveBeenCalled();
        expect(claimSlider()).toMatchObject({ slideLabel: 'Checking on chain…' });
    });

    it.each([HOTKEY, 'all'])(
        'signs exactly the priced call, locks the page and unlocks after cancellation: %s',
        async target => {
            if (target !== 'all') {
                claimRow(target).onPress();
                mockHarness.render();
                await mockHarness.flush();
            }
            const signing = deferred();
            mockSign.mockReturnValue(signing.promise);
            const confirm = claimSlider().onConfirm;
            confirm();
            confirm();
            await mockHarness.flush();
            expect(mockSign).toHaveBeenCalledTimes(1);
            const [estimatedSigner, estimatedMethod, estimatedProfile] =
                mockEstimate.mock.calls.at(-1);
            const [signer, signedMethod, profile] = mockBuild.mock.calls[0];
            expect(signedMethod.callName).toBe(
                target === 'all' ? 'claim_root' : 'claim_root_with_hotkey'
            );
            expect(estimatedMethod).toEqual(signedMethod);
            expect(estimatedSigner).toBe(signer);
            expect(estimatedProfile).toBe(profile);
            expect(claimSlider()).toMatchObject({ disabled: true, status: 'signing' });
            expect(claimRow(ADDRESS).disabled).toBe(true);
            signing.reject(new Error('Rejected by signer'));
            await mockHarness.flush();
            expect(claimSlider()).toMatchObject({ disabled: false, status: 'idle' });
            expect(claimRow(ADDRESS).disabled).toBe(false);
        }
    );
});

describe('Coldkey identity eligibility', () => {
    it('blocks while checking and shows ineligibility on the slider, with retry', async () => {
        const pending = deferred();
        mockEligibility.mockReturnValueOnce(pending.promise);
        mockHarness.render(IdentityEditScreen);
        await mockHarness.flush();
        // The account signs here: the header draws a Ledger’s state in its badge.
        expect(find(n => n.type === 'AccountRow').signing).toBe(true);
        editIdentity();
        expect(identitySlider()).toMatchObject({
            disabled: true,
            slideLabel: 'Checking hotkey…',
        });
        identitySlider().onConfirm();
        expect(mockBuild).not.toHaveBeenCalled();
        pending.resolve(false);
        await mockHarness.flush();
        expect(identitySlider()).toMatchObject({
            disabled: true,
            slideLabel: 'Needs a registered hotkey',
        });
        identitySlider().onBlockedPress();
        await mockHarness.flush();
        expect(identitySlider().disabled).toBe(false);
    });

    it('fails closed and retries a failed RPC without discarding edited fields', async () => {
        mockEligibility.mockRejectedValueOnce(new Error('offline'));
        mockHarness.render(IdentityEditScreen);
        await mockHarness.flush();
        editIdentity();
        expect(identitySlider()).toMatchObject({
            disabled: true,
            slideLabel: "Couldn't check hotkey",
        });
        identitySlider().onBlockedPress();
        await mockHarness.flush();
        expect(identitySlider().disabled).toBe(false);
        expect(find(n => n.type?.name === 'IdentityField').value).toBe('Updated name');
    });

    it.each([false, 'error'])('rechecks before signing and blocks on %s', async result => {
        mockHarness.render(IdentityEditScreen);
        await mockHarness.flush();
        editIdentity();
        if (result === false) mockEligibility.mockResolvedValueOnce(false);
        else mockEligibility.mockRejectedValueOnce(new Error('offline'));
        identitySlider().onConfirm();
        await mockHarness.flush();
        expect(mockEligibility).toHaveBeenCalledTimes(2);
        expect(mockBuild).not.toHaveBeenCalled();
        expect(mockSign).not.toHaveBeenCalled();
        expect(identitySlider().disabled).toBe(true);
    });

    it.each(['account', 'network'])(
        'ignores a late eligibility response after changing %s',
        async change => {
            const old = deferred(),
                fresh = deferred();
            mockEligibility.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
            mockHarness.render(IdentityEditScreen);
            await mockHarness.flush();
            if (change === 'account') mockWallet.address = HOTKEY;
            else mockGeneration++;
            mockHarness.render();
            await mockHarness.flush();
            editIdentity();
            old.resolve(true);
            await mockHarness.flush();
            expect(identitySlider()).toMatchObject({
                disabled: true,
                slideLabel: 'Checking hotkey…',
            });
            fresh.resolve(false);
            await mockHarness.flush();
            expect(identitySlider().disabled).toBe(true);
        }
    );

    it.each(['account', 'network', 'unmount'])(
        'does not sign a prepared payload after %s changes',
        async change => {
            mockHarness.render(IdentityEditScreen);
            await mockHarness.flush();
            editIdentity();
            const payload = deferred();
            mockBuild.mockReturnValueOnce(payload.promise);
            identitySlider().onConfirm();
            await mockHarness.flush();
            expect(mockBuild).toHaveBeenCalledTimes(1);
            if (change === 'unmount') mockHarness.unmount();
            else {
                if (change === 'account') mockWallet.address = HOTKEY;
                else mockGeneration++;
                mockHarness.render();
                await mockHarness.flush();
            }
            payload.resolve({ blockNumber: '0x01' });
            await new Promise(resolve => setImmediate(resolve));
            expect(mockSign).not.toHaveBeenCalled();
            expect(mockSubmit).not.toHaveBeenCalled();
        }
    );
});

describe('Identity confirmation ownership', () => {
    it('does not close another account editor after the old transaction confirms', async () => {
        const confirmation = deferred();
        mockSign.mockResolvedValue('0xsigned');
        mockSubmit.mockResolvedValue('0xhash');
        mockWatch.mockReturnValue(confirmation.promise);
        mockHarness.render(IdentityEditScreen);
        await mockHarness.flush();
        editIdentity();
        identitySlider().onConfirm();
        await mockHarness.flush();
        expect(mockWatch).toHaveBeenCalledTimes(1);
        mockWallet.address = HOTKEY;
        mockHarness.render();
        await mockHarness.flush();
        confirmation.resolve({ status: 'included', dispatchSuccess: true });
        await mockHarness.flush();
        expect(mockNavigation.goBack).not.toHaveBeenCalled();
    });
});

describe('Subnet Admin routing', () => {
    it('reads the account its row shows while a switch is still connecting', async () => {
        // The switch has set the new account; the key's adapter has not given its address yet.
        mockWallet.address = 'the-previous-account';
        mockHarness.render(SubnetAdminScreen);
        await mockHarness.flush();
        expect(mockOwnedSubnets).toHaveBeenCalledWith(ADDRESS);
        expect(mockOwnedSubnets).not.toHaveBeenCalledWith('the-previous-account');
    });
    it('shows an empty state without an identity door for an account with no subnets', async () => {
        mockHarness.render(SubnetAdminScreen);
        await mockHarness.flush();
        expect(
            find(n => n.type === 'Text' && n.props.children === 'This account owns no subnets.')
        ).toBeDefined();
        expect(find(n => n.props?.testID === 'coldkey-identity-door')).toBeUndefined();
        // Nothing is signed from this list: its header shows the account's kind only.
        expect(find(n => n.type === 'AccountRow')).toBeDefined();
        expect(find(n => n.type === 'AccountRow').signing).toBeUndefined();
        expect(mockReadIdentity).not.toHaveBeenCalled();
        expect(mockNavigation.replace).not.toHaveBeenCalled();
    });
    it('replaces itself with the only owned subnet editor, preventing a Back redirect loop', async () => {
        mockOwnedSubnets.mockResolvedValue([7]);
        mockHarness.render(SubnetAdminScreen);
        await mockHarness.flush();
        expect(mockNavigation.replace).toHaveBeenCalledWith('IdentityEdit', {
            target: 'subnet',
            netuid: 7,
        });
        expect(mockNavigation.navigate).not.toHaveBeenCalled();
    });
    it('offers a choice for multiple subnets', async () => {
        mockOwnedSubnets.mockResolvedValue([7, 12]);
        mockHarness.render(SubnetAdminScreen);
        await mockHarness.flush();
        expect(mockNavigation.replace).not.toHaveBeenCalled();
        find(n => n.props?.testID === 'subnet-identity-door-12').onPress();
        expect(mockNavigation.navigate).toHaveBeenCalledWith('IdentityEdit', {
            target: 'subnet',
            netuid: 12,
        });
    });
    it.each(['account', 'network', 'unmount'])(
        'never redirects from an old ownership read after %s',
        async change => {
            const old = deferred();
            mockOwnedSubnets.mockReturnValueOnce(old.promise);
            mockHarness.render(SubnetAdminScreen);
            if (change === 'unmount') mockHarness.unmount();
            else {
                if (change === 'account')
                    mockWallet.activeWallet = { ...mockWallet.activeWallet, address: HOTKEY };
                else mockGeneration++;
                mockHarness.render();
                await mockHarness.flush();
            }
            old.resolve([7]);
            await new Promise(resolve => setImmediate(resolve));
            expect(mockNavigation.replace).not.toHaveBeenCalled();
        }
    );
    it('retries an ownership read failure', async () => {
        mockOwnedSubnets.mockRejectedValueOnce(new Error('offline'));
        mockHarness.render(SubnetAdminScreen);
        await mockHarness.flush();
        expect(find(n => n.type === 'Loading').status).toBe('failed');
        find(n => n.type === 'Loading').onRetry();
        await mockHarness.flush();
        expect(
            find(n => n.type === 'Text' && n.props.children === 'This account owns no subnets.')
        ).toBeDefined();
    });
});
