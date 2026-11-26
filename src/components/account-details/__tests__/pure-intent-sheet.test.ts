/** The creation's sheet: where its rows lead, and stopping confirmed inside the one sheet. */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    View: 'View',
}));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/SettingsRow', () => ({
    SettingsRow: 'SettingsRow',
    SettingsSection: 'SettingsSection',
}));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'InlineNotice' }));
jest.mock('@/src/theme', () => ({ spacing: { md: 12 } }));

const { PureIntentSheet } = require('../PureIntentSheet') as typeof import('../PureIntentSheet');

const row = {
    id: 'int_a',
    label: 'Vault',
    note: 'Waiting for the chain',
    shareNeeded: false,
    opens: true,
    addable: true,
};

/** Every element under the sheet with a testID, by it. */
function byId(node: any, found: Record<string, any> = {}) {
    if (!node || typeof node !== 'object') return found;
    if (node.props?.testID) found[node.props.testID] = node.props;
    const children = node.props?.children;
    (Array.isArray(children) ? children : [children]).forEach(child => byId(child, found));
    return found;
}

describe('a creation’s sheet', () => {
    const handlers = {
        onClose: jest.fn(),
        onCloseComplete: jest.fn(),
        onImportShare: jest.fn(),
        onAddExisting: jest.fn(),
        onStopFollowing: jest.fn(async () => undefined),
    };
    const open = (intent: typeof row | null = row) => {
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => PureIntentSheet({ intent, ...handlers }));
        return () => byId(mockHarness.output);
    };

    beforeEach(() => jest.clearAllMocks());
    afterEach(() => mockHarness.unmount());

    it('says where it stands, and offers a share only when one is what it needs', () => {
        expect(open()()['pure-intent-state'].title).toBe(row.note);
        expect(byId(mockHarness.output)['pure-intent-import-share']).toBeUndefined();
        mockHarness.unmount();
        const rows = open({ ...row, shareNeeded: true, note: 'Import a signatory’s share' })();
        expect(rows['pure-intent-state']).toBeUndefined();
        rows['pure-intent-import-share'].onPress();
        expect(handlers.onImportShare).toHaveBeenCalledTimes(1);
    });

    it('offers Add existing only for a pure that can be added', () => {
        expect(open()()['pure-intent-add-existing']).toBeDefined();
        mockHarness.unmount();
        expect(open({ ...row, addable: false })()['pure-intent-add-existing']).toBeUndefined();
    });

    it('stops only once confirmed, and closes when it has', async () => {
        const rows = open();
        expect(handlers.onStopFollowing).not.toHaveBeenCalled();
        rows()['pure-intent-stop'].onPress();
        mockHarness.render();
        rows()['pure-intent-stop-confirm'].onPress();
        // While it is written the sheet cannot be swiped away from under its answer.
        mockHarness.render();
        expect(mockHarness.output.props.dismissBlocked).toBe(true);
        await mockHarness.flush();
        expect(handlers.onStopFollowing).toHaveBeenCalledWith('int_a');
        expect(handlers.onClose).toHaveBeenCalledTimes(1);
    });

    it('stays open and says so when the write fails; Cancel goes back with nothing done', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        handlers.onStopFollowing.mockRejectedValueOnce(new Error('disk full'));
        const rows = open();
        rows()['pure-intent-stop'].onPress();
        mockHarness.render();
        rows()['pure-intent-stop-confirm'].onPress();
        await mockHarness.flush();
        expect(handlers.onClose).not.toHaveBeenCalled();
        expect(rows()['pure-intent-confirm'].children[0].props.tone).toBe('error');
        rows()['pure-intent-stop-cancel'].onPress();
        mockHarness.render();
        expect(rows()['pure-intent-state']).toBeDefined();
        rows()['pure-intent-stop'].onPress();
        mockHarness.render();
        expect(rows()['pure-intent-confirm'].children[0].props.tone).toBe('warning');
        warn.mockRestore();
    });
});
