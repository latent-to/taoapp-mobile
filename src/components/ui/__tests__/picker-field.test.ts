jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Touchable',
    View: 'View',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/FieldLabel', () => ({ FieldLabel: 'FieldLabel' }));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/theme', () => ({
    componentSizes: { icon: { md: 20 }, touchTarget: 44 },
    spacing: {},
    textStyles: () => ({}),
    useTheme: () => ({ colors: { text: { tertiary: '#3', secondary: '#2' }, background: {} } }),
}));

import { PickerField } from '../PickerField';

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

describe('a field chosen in a sheet', () => {
    const onPress = jest.fn();
    const render = (caption?: string | null) =>
        flat(
            PickerField({
                label: 'Delay (blocks)',
                help: 'proxy-delay',
                value: '7,200',
                caption,
                onPress,
                accessibilityHint: 'Opens the delays',
                testID: 'field',
            })
        );

    it('is its label, then one card with the value, its meaning under it, and ">"', () => {
        const nodes = render('≈ 1 d');
        expect(nodes.find(node => node.type === 'FieldLabel')!.props).toEqual({
            title: 'Delay (blocks)',
            help: 'proxy-delay',
        });
        const card = nodes.find(node => node.props.testID === 'field')!;
        expect(
            flat(card)
                .filter(node => node.type === 'Text')
                .map(node => node.props.children)
        ).toEqual(['7,200', '≈ 1 d']);
        expect(flat(card).find(node => node.type === 'Icon')!.props.name).toBe('open');
        expect(card.props.accessibilityLabel).toBe('Delay (blocks), 7,200, ≈ 1 d');
        card.props.onPress();
        expect(onPress).toHaveBeenCalled();
    });

    it('drops the second line when there is nothing to say', () => {
        const card = render(null).find(node => node.props.testID === 'field')!;
        expect(flat(card).filter(node => node.type === 'Text')).toHaveLength(1);
    });
});
