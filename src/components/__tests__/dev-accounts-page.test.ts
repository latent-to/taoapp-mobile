import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockEnabled: string[] = [];
let mockLoaded = true;
const mockSet = jest.fn();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
}));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'AccountRow' }));
jest.mock('@/src/components/ui/CheckboxMark', () => ({ CheckboxMark: 'Checkbox' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/AccountListDivider', () => ({
    AccountListDivider: 'AccountListDivider',
}));
jest.mock('@/src/hooks/useDevAccounts', () => ({
    useDevAccountSwitches: () => ({ enabled: mockEnabled, loaded: mockLoaded, set: mockSet }),
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { SettingsDevAccounts } from '../SettingsDevAccounts';
import { DEV_ACCOUNTS, devAccountAddress } from '@/src/lib/dev-accounts';

function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
}
const rows = () => elements(mockHarness.output).filter(node => node.type === 'AccountRow');
const row = (name: string) => rows().find(node => node.props.testID === `dev-account-${name}`);
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function render() {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => SettingsDevAccounts({}));
}

beforeEach(() => {
    mockEnabled = [];
    mockLoaded = true;
    mockSet.mockReset().mockResolvedValue(true);
});

afterEach(() => mockHarness.unmount());

describe('the Dev accounts page', () => {
    it('lists every dev account by its icon, name and address, in the definition order', () => {
        render();
        expect(rows().map(node => node.props.testID)).toEqual(
            DEV_ACCOUNTS.map(account => `dev-account-${account.name}`)
        );
        for (const account of DEV_ACCOUNTS) {
            const props = row(account.name).props;
            // The row draws the identicon and the short address from the address it is given.
            expect(props.address).toBe(devAccountAddress(account.name));
            expect(props.label).toBe(account.label);
            expect(props.caption).toBeUndefined();
            // Chosen by its checkbox, with no fill to hold an inset: on the content's edges.
            expect(props.flush).toBe('start');
        }
        // The account list's dots between rows, edge to edge as the rows are; no line above the
        // first one when it heads its section.
        const nodes = elements(mockHarness.output);
        expect(nodes.filter(node => node.type === 'AccountListDivider')).toHaveLength(
            DEV_ACCOUNTS.length - 1
        );
        expect(nodes.filter(node => node.type === 'Divider')).toHaveLength(0);
    });

    it('draws its lines edge to edge, and a line over the first only when a row stands above it', () => {
        const lines = () =>
            elements(mockHarness.output)
                .filter(node => ['Divider', 'AccountListDivider', 'AccountRow'].includes(node.type))
                .map(node =>
                    node.type === 'AccountRow' ? 'row' : `${node.type}:${node.props.flush}`
                );
        render();
        const between = DEV_ACCOUNTS.slice(1).flatMap(() => ['AccountListDivider:true', 'row']);
        expect(lines()).toEqual(['row', ...between]);
        mockHarness.unmount();

        mockHarness = new ReactHookHarness();
        mockHarness.render(() => SettingsDevAccounts({ divided: true }));
        expect(lines()).toEqual(['Divider:undefined', 'row', ...between]);
    });

    it('draws each as a checkbox row, the whole row the control and the mark only decoration', () => {
        mockEnabled = ['bob'];
        render();
        for (const account of DEV_ACCOUNTS) {
            const checked = account.name === 'bob';
            const props = row(account.name).props;
            expect(props.accessibilityRole).toBe('checkbox');
            expect(props.accessibilityState).toEqual({ checked, disabled: false });
            expect(props.trailing.type).toBe('Checkbox');
            expect(props.trailing.props).toEqual({ checked, disabled: false });
            // A checked row is told apart by its mark alone: nothing about the row moves.
            expect(props.selected).toBeUndefined();
        }
    });

    it('waits for the saved choice before it answers a tap', () => {
        mockLoaded = false;
        render();
        const props = row('alice').props;
        expect(props.disabled).toBe(true);
        expect(props.accessibilityState).toEqual({ checked: false, disabled: true });
        expect(props.trailing.props).toEqual({ checked: false, disabled: true });
    });

    it('switches an account on with a tap, and off with another', async () => {
        mockEnabled = ['alice'];
        render();
        row('bob').props.onPress();
        await flush();
        expect(mockSet).toHaveBeenLastCalledWith('bob', true);
        mockHarness.render();
        row('alice').props.onPress();
        await flush();
        expect(mockSet).toHaveBeenLastCalledWith('alice', false);
    });

    it('takes one tap at a time', async () => {
        let finish: (saved: boolean) => void = () => undefined;
        mockSet.mockReturnValueOnce(new Promise<boolean>(resolve => (finish = resolve)));
        render();
        row('alice').props.onPress();
        mockHarness.render();
        row('bob').props.onPress();
        expect(mockSet).toHaveBeenCalledTimes(1);
        finish(true);
        await flush();
    });

    it('says so when the choice could not be saved', async () => {
        mockSet.mockResolvedValue(false);
        render();
        row('alice').props.onPress();
        await flush();
        mockHarness.render();
        const alert = elements(mockHarness.output).find(
            node => node.props?.accessibilityRole === 'alert'
        );
        expect(alert.props.children).toBe('Could not save. Try again.');
    });
});
