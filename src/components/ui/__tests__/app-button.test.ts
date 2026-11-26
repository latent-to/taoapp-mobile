jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Button',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Feather' }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
const mockColors = {
    text: { primary: 'ink-primary', tertiary: 'ink-tertiary' },
    background: { tertiary: 'ground-tertiary' },
    accent: { primary: 'accent', on: 'on-accent' },
    action: { buy: 'buy', sell: 'sell', label: 'label' },
};
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));

import { AppButton, variantColors } from '@/src/components/ui/AppButton';

const paint = (props: Partial<Parameters<typeof AppButton>[0]>) => {
    const button = AppButton({
        label: 'Cancel',
        onPress: () => undefined,
        variant: 'plain',
        ...props,
    });
    const ground = [button.props.style]
        .flat(2)
        .find(
            (style: { backgroundColor?: string } | undefined) =>
                style?.backgroundColor !== undefined
        ) as { backgroundColor: string };
    const label = (button.props.children as any[]).find((child: any) => child?.type === 'Text');
    const ink = [label.props.style].flat(2).find((style: any) => style?.color)?.color;
    return { ground: ground.backgroundColor, ink };
};

describe('a plain button', () => {
    it('is words alone, in the primary ink', () => {
        expect(variantColors(mockColors as never, 'plain')).toEqual({
            background: 'transparent',
            ink: 'ink-primary',
        });
        expect(paint({})).toEqual({ ground: 'transparent', ink: 'ink-primary' });
    });

    it('goes quiet by its ink alone when disabled; a filled one keeps its muted surface', () => {
        expect(paint({ disabled: true })).toEqual({ ground: 'transparent', ink: 'ink-tertiary' });
        expect(paint({ disabled: true, variant: 'accent' })).toEqual({
            ground: 'ground-tertiary',
            ink: 'ink-tertiary',
        });
    });
});
