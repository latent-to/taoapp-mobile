/**
 * The password field starts masked and reveals what was typed only while asked to, and the
 * keyboard never rewrites it in either state: autocorrect, capitals and spelling stay off.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { spacing } from '@/src/theme';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: { text: {}, accent: {}, background: {} } }),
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

const { PasswordField } = require('../PasswordField') as typeof import('../PasswordField');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const find = (type: string) => walk(mockHarness.output).find(node => node.type === type)!.props;
const onChangeText = jest.fn();
const render = () =>
    mockHarness.render(() =>
        PasswordField({
            value: 'correct horse',
            onChangeText,
            placeholder: 'Backup password',
            testID: 'backup-password',
        })
    );

beforeEach(() => {
    mockAppStyles = false;
    mockHarness = new ReactHookHarness();
    onChangeText.mockClear();
});
afterEach(() => mockHarness.unmount());

describe('the password field', () => {
    it('lets every backup password be revealed while it is typed, and masked again', () => {
        render();
        expect(find('Input')).toMatchObject({ secureTextEntry: true, value: 'correct horse' });
        expect(find('Touch')).toMatchObject({
            accessibilityLabel: 'Show password',
            accessibilityState: { selected: false },
            testID: 'backup-password-reveal',
        });

        find('Touch').onPress();
        mockHarness.render();
        expect(find('Input')).toMatchObject({ secureTextEntry: false, value: 'correct horse' });
        expect(find('Touch')).toMatchObject({
            accessibilityLabel: 'Hide password',
            accessibilityState: { selected: true },
        });

        find('Touch').onPress();
        mockHarness.render();
        expect(find('Input').secureTextEntry).toBe(true);
        expect(find('Touch').accessibilityLabel).toBe('Show password');
    });

    it('never lets the keyboard rewrite the password, masked or revealed', () => {
        render();
        for (const revealed of [false, true]) {
            expect(find('Input')).toMatchObject({
                autoCorrect: false,
                autoCapitalize: 'none',
                spellCheck: false,
            });
            find('Input').onChangeText('typed');
            expect(onChangeText).toHaveBeenLastCalledWith('typed');
            if (!revealed) {
                find('Touch').onPress();
                mockHarness.render();
            }
        }
    });

    it('keeps what is typed off its own edges, inside its fill', () => {
        mockAppStyles = true;
        render();
        const field = walk(mockHarness.output)[0];
        expect(field.type).toBe('View');
        const style = Object.assign({}, ...[field.props.style].flat(Infinity));
        expect(style.paddingHorizontal).toBe(spacing.base);
        for (const side of ['paddingLeft', 'paddingRight', 'paddingStart', 'paddingEnd'])
            expect(style[side]).toBeUndefined();
    });
});
