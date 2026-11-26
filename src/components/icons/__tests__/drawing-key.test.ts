/**
 * A star unfilled in place turned black: react-native-svg paints a shape whose fill is taken
 * away black. Each drawing of an icon hangs its shapes from a key of its own, so switching the
 * drawing — the selected state, or another icon in the same place — builds the shapes anew.
 */
jest.mock('react', () => ({ ...jest.requireActual('react'), useId: () => ':r1:' }));
jest.mock('@/src/theme', () => ({
    iconSizes: { control: 20 },
    useTheme: () => ({ colors: { text: { tertiary: 'quiet' } } }),
}));
import { Icon, drawingKey, type IconProps } from '../Icon';

/** The keys of the shapes an icon draws, from the drawing it returns. */
const shapeKeys = (props: IconProps): string[] => {
    const svg = (Icon as unknown as { type: (p: IconProps) => any }).type(props);
    return [svg.props.children]
        .flat(Infinity)
        .filter((child: any) => child && typeof child === 'object' && child.key !== undefined)
        .flatMap((child: any) => [child, child.props?.children].flat(Infinity))
        .filter((node: any) => node && typeof node === 'object' && typeof node.key === 'string')
        .map((node: any) => node.key);
};

describe('the key of an icon drawing', () => {
    it('differs between an icon and its selected drawing', () => {
        expect(drawingKey('favorite', true)).not.toBe(drawingKey('favorite', false));
    });

    it('differs between two icons drawn in one place', () => {
        expect(drawingKey('notifications', false)).not.toBe(drawingKey('alerts-off', false));
        expect(drawingKey('notifications', true)).not.toBe(drawingKey('alerts-off', false));
    });

    it('is the key the drawn shapes hang from', () => {
        const off = shapeKeys({ name: 'favorite' });
        const on = shapeKeys({ name: 'favorite', selected: true });
        expect(off.length).toBeGreaterThan(0);
        expect(off.every(key => key.startsWith(drawingKey('favorite', false)))).toBe(true);
        expect(on.every(key => key.startsWith(drawingKey('favorite', true)))).toBe(true);
        // Not one shape of the unselected star is reused by the filled one.
        expect(on.filter(key => off.includes(key))).toEqual([]);
    });
});
