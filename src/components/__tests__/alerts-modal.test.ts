/**
 * The alerts sheet, rendered.
 *
 * On a network with and without alerts: where the network has none, the sheet says so in the
 * module's own words and asks the backend for nothing.
 *
 * Deleting an alert is destructive: the row arms first, confirms second, rolls back to
 * its own place on failure, and every control in the row speaks to VoiceOver.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { MobileAlert } from '@/src/types/api';

let mockHarness: ReactHookHarness<any>;
const mockList = jest.fn();
const mockDelete = jest.fn();
const mockShowToast = jest.fn();
/** The features this network does not offer. */
let mockMissing: string[] = [];

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
// No Alert here: a confirmation in a second sheet would throw.
jest.mock('react-native', () => ({
    ScrollView: 'ScrollView',
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'TouchableOpacity',
    View: 'View',
}));
jest.mock('@/src/hooks/useAmountField', () => ({ useAmountField: () => ({}) }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'AppTextInput' }));
jest.mock('@/src/components/ui/FieldLabel', () => ({ FieldLabel: 'FieldLabel' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/theme', () => ({
    inputCentered: {},
    spacing: {},
    textStyles: () => ({}),
    typography: { fontSize: {}, fontFamily: {} },
    useTheme: () => ({ colors: { accent: {}, background: {}, status: {}, text: {} } }),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('../BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/backendless/NetworkUnavailable', () => ({ NetworkUnavailable: 'Unavailable' }));
jest.mock('@/src/backendless/features', () => ({
    offers: (_capabilities: unknown, feature: string) => !mockMissing.includes(feature),
}));
jest.mock('../SubnetLogo', () => ({ SubnetLogo: 'SubnetLogo' }));
jest.mock('../LoadingSpinner', () => ({ LoadingSpinner: 'Spinner' }));
jest.mock('@/src/contexts/ToastContext', () => ({
    useToast: () => ({ showToast: mockShowToast }),
}));
jest.mock('@/src/contexts/PushNotificationContext', () => ({
    usePushNotification: () => ({
        deviceId: 'device',
        permissionStatus: 'granted',
        canAskAgain: true,
        requestPermission: jest.fn(),
    }),
}));
jest.mock('@/src/lib/notification-permission', () => ({ openNotificationSettings: jest.fn() }));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ capabilities: {} }) }));
jest.mock('@/src/lib/tao-api-service', () => ({
    createMobileAlert: jest.fn(),
    listMobileAlerts: (...args: unknown[]) => mockList(...args),
    updateMobileAlert: jest.fn(),
    deleteMobileAlert: (...args: unknown[]) => mockDelete(...args),
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));

const { AlertsModal } = require('../AlertsModal') as typeof import('../AlertsModal');

const alertOn = (netuid: number, isEnabled = true): MobileAlert => ({
    id: `alert-${netuid}`,
    device_id: 'device',
    netuid,
    metric: 'price',
    condition: 'above',
    target_value: 1,
    is_enabled: isEnabled,
});
const ALERTS = [alertOn(2), alertOn(3, false), alertOn(4)];

let visible = true;
function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const labelled = (label: string) =>
    walk(mockHarness.output).find(node => node.props?.accessibilityLabel === label)?.props;
const press = (label: string) => labelled(label).onPress();
/** The subnets of the rows, top to bottom. */
const order = () =>
    walk(mockHarness.output)
        .filter(node => node.type === 'SubnetLogo')
        .map(node => node.props.netuid);

async function open() {
    mockHarness.render(() =>
        AlertsModal({ visible, onClose: jest.fn(), focusedNetuid: 1, focusedSubnetName: 'Apex' })
    );
    walk(mockHarness.output)
        .find(node => node.type === 'BottomModal')
        .props.onOpen();
    await mockHarness.flush();
}

beforeEach(() => {
    jest.clearAllMocks();
    visible = true;
    mockMissing = [];
    mockList.mockResolvedValue({ success: true, alerts: ALERTS });
    mockDelete.mockResolvedValue({ success: true });
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('the alerts sheet', () => {
    const drawn = () => walk(mockHarness.output);
    const sheet = () => mockHarness.output.props;
    const addButton = () =>
        drawn().find(node => node.props?.accessibilityLabel?.startsWith('Add alert for'));

    async function openSheet() {
        mockHarness.render(() =>
            AlertsModal({
                visible: true,
                onClose: jest.fn(),
                focusedNetuid: 5,
                focusedSubnetName: 'Apex',
                currentPrice: 0.25,
            })
        );
        sheet().onOpen();
        mockHarness.render();
        await mockHarness.flush();
    }

    beforeEach(() => {
        mockList.mockResolvedValue({ success: true, alerts: [] });
    });

    it('reads the device’s alerts on opening and offers to add one where alerts are offered', async () => {
        await openSheet();
        expect(mockList).toHaveBeenCalledWith('device');
        expect(drawn().some(node => node.type === 'Unavailable')).toBe(false);
        expect(addButton()).toBeDefined();
    });

    it('says alerts are unavailable on a network without them, and asks the backend nothing', async () => {
        mockMissing = ['alerts'];
        await openSheet();
        expect(drawn().filter(node => node.type === 'Unavailable')).toEqual([
            expect.objectContaining({ props: { feature: 'alerts' } }),
        ]);
        expect(mockList).not.toHaveBeenCalled();
        expect(addButton()).toBeUndefined();
    });
});

describe('alert deletion', () => {
    beforeEach(async () => {
        await open();
    });

    it('arms in the row, never in a second sheet, and deletes only on the confirmation', async () => {
        press('Delete alert for SN3');
        mockHarness.render();
        expect(mockDelete).not.toHaveBeenCalled();
        expect(labelled('Alert for SN3')).toBeUndefined();
        expect(labelled('Keep alert for SN3')).toBeDefined();
        // Only that row is armed.
        expect(labelled('Alert for SN2')).toBeDefined();

        press('Keep alert for SN3');
        mockHarness.render();
        expect(labelled('Alert for SN3')).toBeDefined();
        expect(mockDelete).not.toHaveBeenCalled();

        press('Delete alert for SN3');
        mockHarness.render();
        press('Confirm deleting the alert for SN3');
        await mockHarness.flush();
        expect(mockDelete).toHaveBeenCalledWith('alert-3', 'device');
        expect(order()).toEqual([2, 4]);
    });

    it('disarms on any open or close, and when the add form opens', () => {
        press('Delete alert for SN3');
        mockHarness.render();
        visible = false;
        mockHarness.render();
        expect(labelled('Keep alert for SN3')).toBeUndefined();

        // A row armed while the sheet slides away is disarmed by the next open itself.
        press('Delete alert for SN3');
        mockHarness.render();
        expect(labelled('Keep alert for SN3')).toBeDefined();
        visible = true;
        mockHarness.render();
        expect(labelled('Keep alert for SN3')).toBeUndefined();

        press('Delete alert for SN3');
        mockHarness.render();
        press('Add alert for Apex');
        mockHarness.render();
        expect(labelled('Keep alert for SN3')).toBeUndefined();
        expect(labelled('Delete alert for SN3')).toBeDefined();
    });

    it.each([
        ['the server refuses', () => mockDelete.mockResolvedValueOnce({ success: false })],
        ['the request fails', () => mockDelete.mockRejectedValueOnce(new Error('offline'))],
    ])('puts a failed delete back where the row stood when %s', async (_case, fail) => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        fail();
        press('Delete alert for SN3');
        mockHarness.render();
        press('Confirm deleting the alert for SN3');
        await mockHarness.flush();
        expect(order()).toEqual([2, 3, 4]);
        error.mockRestore();
    });

    it('does not put a row back twice when a reload brought it back first', async () => {
        let fail!: (result: { success: boolean }) => void;
        mockDelete.mockReturnValueOnce(new Promise(resolve => (fail = resolve)));
        press('Delete alert for SN3');
        mockHarness.render();
        press('Confirm deleting the alert for SN3');
        mockHarness.render();
        expect(order()).toEqual([2, 4]);
        await open();
        expect(order()).toEqual([2, 3, 4]);
        fail({ success: false });
        await mockHarness.flush();
        expect(order()).toEqual([2, 3, 4]);
    });

    it('speaks: switch with state, buttons with labels', () => {
        expect(labelled('Alert for SN2')).toMatchObject({
            accessibilityRole: 'switch',
            accessibilityState: { checked: true },
        });
        expect(labelled('Alert for SN3').accessibilityState).toEqual({ checked: false });
        expect(labelled('Delete alert for SN2').accessibilityRole).toBe('button');
        expect(labelled('Add alert for Apex').accessibilityRole).toBe('button');
        press('Delete alert for SN2');
        mockHarness.render();
        expect(labelled('Keep alert for SN2').accessibilityRole).toBe('button');
        expect(labelled('Confirm deleting the alert for SN2').accessibilityRole).toBe('button');
    });
});
