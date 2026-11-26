/**
 * The two segmented controls (`SegmentedControl`, `InlineSegmented`), drawn: what a segment is
 * called aloud, how one there is nothing to choose for now looks and answers, and how their
 * labels keep to one line at large system font sizes.
 */
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Touchable',
    View: 'View',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { alpha, chromeLabelProps, chromeMaxFontMultiplier, colorPalettes } from '@/src/theme';
import type { ColorPalette } from '@/src/theme';
import { disabledSegmentLook } from '../ui/segment-look';
import { SegmentedControl } from '../ui/SegmentedControl';
import { InlineSegmented } from '../ui/InlineSegmented';

const colors: ColorPalette = jest.requireActual('@/src/theme').default;

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const flat = (style: unknown): Record<string, unknown> =>
    Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
const segmentsOf = (tree: unknown) => walk(tree).filter(node => node.type === 'Touchable');
const labelOf = (segment: any) => walk(segment.props.children).find(node => node.type === 'Text');

const onValueChange = jest.fn();
const drawControl = (tabs: any[], activeValue = 'social') =>
    SegmentedControl({ tabs, activeValue, onValueChange }) as any;
const drawInline = (props: Record<string, unknown> = {}) =>
    InlineSegmented({
        options: [
            { value: 'tao', label: 'TAO' },
            { value: 'usd', label: 'USD', accessibilityLabel: 'US dollars' },
        ],
        value: 'tao',
        onChange: onValueChange,
        ...props,
    }) as any;

beforeEach(() => onValueChange.mockClear());

describe('a segment shortened to fit', () => {
    it('is spoken by its full name, and by its label where it has no other', () => {
        const [social, vals] = segmentsOf(
            drawControl([
                { label: 'Social', value: 'social' },
                { label: 'Vals', value: 'validators', accessibilityLabel: 'Validators' },
            ])
        );
        expect(social.props.accessibilityLabel).toBe('Social');
        expect(vals.props.accessibilityLabel).toBe('Validators');
        expect(labelOf(vals).props.children).toBe('Vals');
        // The inline control names the group before each value, by the value's full name.
        const [tao, usd] = segmentsOf(drawInline({ accessibilityLabel: 'Currency' }));
        expect(tao.props.accessibilityLabel).toBe('Currency, TAO');
        expect(usd.props.accessibilityLabel).toBe('Currency, US dollars');
    });
});

describe('a segment there is nothing to choose for now', () => {
    it('stays in place, stepped back, said and kept from a tap as disabled', () => {
        const tabs = [
            { label: 'Social', value: 'social' },
            { label: 'Holders', value: 'holders', disabled: true },
            { label: 'Swaps', value: 'swaps' },
        ];
        const drawn = segmentsOf(drawControl(tabs));
        // Still there, in its place among the others.
        expect(drawn.map(segment => labelOf(segment).props.children)).toEqual([
            'Social',
            'Holders',
            'Swaps',
        ]);
        const [social, holders] = drawn;
        expect(holders.props.disabled).toBe(true);
        expect(holders.props.accessibilityState).toEqual({ selected: false, disabled: true });
        expect(social.props.accessibilityState).toEqual({ selected: true, disabled: false });
        // Muted by its surface and ink, never by opacity.
        const muted = disabledSegmentLook(colors, false);
        expect(flat(holders.props.style)).toMatchObject({ backgroundColor: muted.fill });
        expect(flat(holders.props.style).opacity).toBeUndefined();
        expect(flat(labelOf(holders).props.style).color).toBe(muted.ink);
        // The chosen one disabled keeps reading as chosen, in the same look in both controls.
        const chosen = disabledSegmentLook(colors, true);
        const [disabledSocial] = segmentsOf(
            drawControl([{ label: 'Social', value: 'social', disabled: true }])
        );
        expect(flat(disabledSocial.props.style).backgroundColor).toBe(chosen.fill);
        expect(flat(labelOf(disabledSocial).props.style).color).toBe(chosen.ink);

        const [tao, usd] = segmentsOf(drawInline({ disabled: true }));
        for (const [segment, look, selected] of [
            [tao, chosen, true],
            [usd, muted, false],
        ] as const) {
            expect(segment.props.disabled).toBe(true);
            expect(segment.props.accessibilityState).toEqual({ selected, disabled: true });
            expect(flat(segment.props.style).backgroundColor).toBe(look.fill);
            expect(flat(segment.props.style).opacity).toBeUndefined();
            expect(flat(labelOf(segment).props.style).color).toBe(look.ink);
        }
    });

    it('keeps the chosen one reading as chosen, on a muted plate with its full ink', () => {
        for (const palette of [colorPalettes.light, colorPalettes.dark]) {
            expect(disabledSegmentLook(palette, true)).toEqual({
                fill: palette.text.primary + alpha.soft,
                ink: palette.text.primary,
            });
            expect(disabledSegmentLook(palette, false)).toEqual({
                fill: palette.background.tertiary,
                ink: palette.text.tertiary,
            });
        }
    });
});

describe('a segment at large system font sizes', () => {
    it('keeps its label on one line, capped, and caps its count', () => {
        const [segment] = segmentsOf(
            drawControl([{ label: 'Pending', value: 'social', badge: 120 }])
        );
        const [label, count] = walk(segment.props.children).filter(node => node.type === 'Text');
        expect(label.props).toMatchObject(chromeLabelProps);
        expect(count.props.children).toBe('99+');
        expect(count.props.maxFontSizeMultiplier).toBe(chromeMaxFontMultiplier);
        expect(count.props.numberOfLines).toBeUndefined();
    });

    it('sizes every inline segment to the widest by unseen labels under the same cap', () => {
        const [tao] = segmentsOf(drawInline());
        const [label, ...ghosts] = walk(tao.props.children).filter(node => node.type === 'Text');
        expect(label.props).toMatchObject(chromeLabelProps);
        expect(ghosts.map(ghost => ghost.props.children)).toEqual(['USD']);
        expect(ghosts[0].props).toMatchObject({
            maxFontSizeMultiplier: chromeMaxFontMultiplier,
            numberOfLines: 1,
            accessibilityElementsHidden: true,
        });
        // A ghost does not shrink to fit: it holds the widest label's full width.
        expect(ghosts[0].props.adjustsFontSizeToFit).toBeUndefined();
    });
});
