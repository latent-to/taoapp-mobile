/**
 * A pill on a screen's wash (the account's colour on Wallet, Swap and Send) is laid on the page's
 * own colour, its tint over it: its ink keeps the contrast it has on the page, whatever the wash.
 * Off a wash — a sheet, a plain page — it is drawn as it always was.
 */
let mockOnWash = false;
jest.mock('@/src/components/ui/screen-ground-context', () => ({
    useOnScreenWash: () => mockOnWash,
}));
jest.mock('react-native', () => {
    const flatten = (style: unknown): Record<string, unknown> =>
        Array.isArray(style)
            ? Object.assign({}, ...style.map(flatten))
            : style && typeof style === 'object'
              ? (style as Record<string, unknown>)
              : {};
    return {
        StyleSheet: {
            create: (styles: unknown) => styles,
            flatten,
            absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
        },
        Text: 'Text',
        View: 'View',
        Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios },
    };
});
// The polyfill reads native Platform constants this unit's react-native mock does not have.
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/ArcSpinner', () => ({ ArcSpinner: 'Spinner' }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => ({ radius: { pill: 9999 } }),
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').colorPalettes.dark }),
}));

import { StyleSheet } from 'react-native';
import { BadgePill } from '@/src/components/ui/AccountBadge';
import { chromeLabelProps, colorPalettes } from '@/src/theme';

const dark = colorPalettes.dark;
type Node = { props: { style: unknown; children?: unknown } };
const draw = () =>
    BadgePill({
        label: 'Pure proxy',
        kind: 'pure',
        glyph: 'pure-proxy',
        count: 3,
    }) as unknown as Node;

it('lays a pill on the page’s colour on a wash, its own tint over it', () => {
    mockOnWash = true;
    const pill = draw();
    expect(
        (StyleSheet.flatten(pill.props.style as never) as { backgroundColor?: string })
            .backgroundColor
    ).toBe(dark.background.primary);
    const [underTint] = ([] as unknown[]).concat(pill.props.children) as Node[];
    expect(StyleSheet.flatten(underTint.props.style as never)).toMatchObject({
        position: 'absolute',
        backgroundColor: dark.badge.kind.pure.background,
        borderRadius: 9999,
    });
});

it('draws it as before off a wash', () => {
    mockOnWash = false;
    const pill = draw();
    expect(
        (StyleSheet.flatten(pill.props.style as never) as { backgroundColor?: string })
            .backgroundColor
    ).toBe(dark.badge.kind.pure.background);
    const [first] = ([] as unknown[]).concat(pill.props.children).filter(Boolean) as Node[];
    expect(
        (StyleSheet.flatten(first.props.style as never) as { position?: string } | undefined)
            ?.position
    ).not.toBe('absolute');
});

it('is drawn only where what holds it says its words: one element, never said twice', () => {
    mockOnWash = false;
    const said = draw() as unknown as { props: Record<string, unknown> };
    expect(said.props.accessible).toBe(true);
    expect(said.props.accessibilityLabel).toBe('Pure proxy');
    const drawn = BadgePill({
        label: 'Pure proxy',
        kind: 'pure',
        glyph: 'pure-proxy',
        count: 3,
        decorative: true,
    }) as unknown as { props: Record<string, unknown> };
    expect(drawn.props).toMatchObject({
        accessible: false,
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no-hide-descendants',
    });
    expect(drawn.props.accessibilityLabel).toBeUndefined();
});

it('keeps its words, and the proxies counted beside its glyph, to one capped line', () => {
    mockOnWash = false;
    const textsOf = (pill: unknown) =>
        ([] as any[])
            .concat((pill as Node).props.children)
            .filter(child => child && child.type === 'Text');
    const [count] = textsOf(draw());
    expect(count.props.children).toBe(3);
    expect(count.props).toMatchObject(chromeLabelProps);
    const [words] = textsOf(BadgePill({ label: 'Watch', kind: 'watch' }));
    expect(words.props.children).toBe('Watch');
    expect(words.props).toMatchObject(chromeLabelProps);
});
