/**
 * A row's icon is 20 on one line and the 44 mark on two (2026-10-28) — but a second line
 * that only says why the row cannot act right now does not make it two-line: "Show amounts in"
 * reads "Unavailable on Testnet" off Finney and must stay in the column of the rows around it.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    View: 'View',
    Text: 'Text',
    TouchableOpacity: 'Touchable',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/AppSwitch', () => ({ AppSwitch: 'AppSwitch', SWITCH_WIDTH: 51 }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/InlineSegmented', () => ({ InlineSegmented: 'InlineSegmented' }));
jest.mock('@/src/contexts/HelpContext', () => ({ useHelp: () => ({ showHelp: jest.fn() }) }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

const { SettingsRow, SettingsChoiceRow } =
    require('../SettingsRow') as typeof import('../SettingsRow');
const { iconSizes } = jest.requireActual('@/src/theme');

function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
}
const render = (component: () => unknown) => {
    mockHarness = new ReactHookHarness();
    return mockHarness.render(component);
};
/** The role the row's named icon is drawn at. */
const iconRole = (props: object) =>
    elements(render(() => SettingsRow({ title: 'Row', icon: 'settings', ...props } as never))).find(
        node => node.type === 'Icon' && node.props.name === 'settings'
    ).props.role;
/** The size a drawn glyph is handed. */
const glyphSize = (props: object) => {
    const Glyph = () => null;
    return elements(
        render(() => SettingsRow({ title: 'Row', icon: Glyph, ...props } as never))
    ).find(node => node.type === Glyph).props.size;
};

afterEach(() => mockHarness.unmount());

it('wears the mark on a real two-line row and the control size on one line', () => {
    expect(iconRole({})).toBe('control');
    expect(iconRole({ description: '3 accounts' })).toBe('mark');
    expect(glyphSize({})).toBe(iconSizes.control);
    expect(glyphSize({ description: '3 accounts' })).toBe(iconSizes.mark);
    expect([iconSizes.control, iconSizes.mark]).toEqual([20, 44]);
    // A value of a list stands in the column of the others whatever it says under it.
    expect(iconRole({ description: 'Default', trailing: 'check' })).toBe('control');
});

it('keeps a row whose second line is a passing state at the one-line size', () => {
    expect(iconRole({ description: 'Unavailable on Testnet', descriptionIsState: true })).toBe(
        'control'
    );
    expect(glyphSize({ description: 'Unavailable on Testnet', descriptionIsState: true })).toBe(
        iconSizes.control
    );
    // A choice's line is always why it cannot be changed now.
    const choice = render(() =>
        SettingsChoiceRow({
            icon: 'settings',
            title: 'Show amounts in',
            description: 'Unavailable on Testnet',
            options: [
                { value: 'tao', label: 'TAO' },
                { value: 'usd', label: 'USD' },
            ],
            value: 'tao',
            onChange: jest.fn(),
            disabled: true,
            presentation: 'disclosure',
        })
    );
    const [row] = elements(choice).filter(node => node.type === SettingsRow);
    expect(row.props.description).toBe('Unavailable on Testnet');
    expect(iconRole(row.props)).toBe('control');
});
