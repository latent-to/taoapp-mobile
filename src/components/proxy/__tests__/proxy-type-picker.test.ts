import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
}));
jest.mock('react-native', () => ({ View: 'View' }));
jest.mock('@/src/components/ui/PickerField', () => ({ PickerField: 'PickerField' }));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'Sheet' }));
jest.mock('@/src/components/SettingsRow', () => ({ SettingsRow: 'Row' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));

import { ProxyTypePicker } from '../ProxyTypePicker';

type Node = { type: unknown; props: Record<string, any> };
const flat = (node: any): Node[] =>
    node && typeof node === 'object'
        ? Array.isArray(node)
            ? node.flatMap(flat)
            : [
                  ...(node.type ? [node] : []),
                  ...[node.props?.children].flat(Infinity).flatMap(child => flat(child)),
              ]
        : [];

describe('the proxy type, chosen from one flat list', () => {
    const onChange = jest.fn();
    const render = () =>
        mockHarness.render(() =>
            ProxyTypePicker({
                types: ['Staking', 'Any', 'NewType', 'BasketTrading'],
                value: 'Staking',
                onChange,
            })
        );
    const rows = () =>
        flat(mockHarness.output).filter(
            node => node.type === 'Row' && node.props.trailing === 'check'
        );

    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        onChange.mockReset();
    });

    it('lists the types A to Z, each with what it lets its proxy do on one line', () => {
        render();
        expect(rows().map(row => row.props.title)).toEqual([
            'Any',
            'BasketTrading',
            'NewType',
            'Staking',
        ]);
        const any = rows()[0].props;
        expect(any.description).toBe('Full access — can perform any operation');
        expect(any.descriptionLines).toBe(1);
        // A type this app has no words for goes without a line.
        expect(rows()[2].props.description).toBeUndefined();
    });

    it('shows the chosen type as a form field: its label, the type, and what it allows', () => {
        render();
        const field = flat(mockHarness.output).find(node => node.type === 'PickerField')!.props;
        expect(field).toMatchObject({
            label: 'Proxy type',
            help: 'proxy-types',
            value: 'Staking',
            caption: 'Add, remove, swap, and move stake',
            testID: 'proxy-type',
        });
    });

    it('checks the chosen type, and a pick closes the sheet with it', () => {
        render();
        expect(rows().find(row => row.props.value)!.props.title).toBe('Staking');
        flat(mockHarness.output)
            .find(node => node.props.testID === 'proxy-type')!
            .props.onPress();
        render();
        expect(flat(mockHarness.output).find(node => node.type === 'Sheet')!.props.visible).toBe(
            true
        );
        rows()[0].props.onPress();
        expect(onChange).toHaveBeenCalledWith('Any');
        render();
        expect(flat(mockHarness.output).find(node => node.type === 'Sheet')!.props.visible).toBe(
            false
        );
    });
});
