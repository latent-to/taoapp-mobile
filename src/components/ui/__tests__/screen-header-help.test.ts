import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
// One stable palette object: the style cache is keyed by its identity.
const mockColors = {
    text: { primary: 'ink' },
    background: { primary: 'ground' },
    accent: { primary: 'accent' },
};
const mockShowHelp = jest.fn();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Button',
    View: 'View',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/AccountInline', () => ({ AccountInline: 'AccountInline' }));
jest.mock('@/src/contexts/HelpContext', () => ({ useHelp: () => ({ showHelp: mockShowHelp }) }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));

import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import { ScreenHeader, ScreenBackButton } from '@/src/components/ui/ScreenHeader';
import { IdentityHeader } from '@/src/components/ui/IdentityHeader';
import { SheetTitle } from '@/src/components/ui/SheetTitle';
import { componentSizes, iconSizes, touchHitSlopIconButton } from '@/src/theme';

/** Every element of a rendered tree, depth first. */
function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
}

/** The header's own `(?)`: the element ScreenHeader draws for its `help`. */
function headerHelp(props: Parameters<typeof ScreenHeader>[0]) {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => ScreenHeader(props));
    const owner = elements(mockHarness.output).find(
        element => typeof element.type === 'function' && element.props?.topic === props.help
    );
    // The (?) is its own small component; drawn, it is the header button.
    return owner ? owner.type(owner.props) : undefined;
}

describe('a header’s (?)', () => {
    beforeEach(() => mockShowHelp.mockReset());

    it('is a header button, dressed and sized as the loupe beside it', () => {
        const help = headerHelp({ title: 'Baskets', help: 'basket' });
        expect(help?.type).toBe(HeaderIconButton);
        expect(help?.props.icon).toBe('help');
        expect(help?.props.label).toBe("About a validator's basket");
        expect(help?.props.testID).toBe('help-hint-basket');
    });

    it('opens its topic', () => {
        headerHelp({ title: 'Baskets', help: 'basket' })?.props.onPress();
        expect(mockShowHelp).toHaveBeenCalledWith('basket');
    });

    it('is drawn even when the header has no other action', () => {
        expect(headerHelp({ title: 'Metrics', help: 'backendless-metrics' })).toBeDefined();
    });

    it('takes the shared target width, including its active plate', () => {
        const help = headerHelp({ title: 'Baskets', help: 'basket' });
        expect(flatten(HeaderIconButton(help.props).props.style).width).toBe(
            componentSizes.touchTarget
        );
    });
});

// The frame owns the page gutter. Headers begin at local x=0; the glyph is
// centered inside a real touch target rather than borrowing space via hitSlop.
const flatten = (style: any): any =>
    Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : style || {};
function expectNoLeftOffset(node: any) {
    const style = flatten(node.props.style);
    for (const property of [
        'padding',
        'paddingHorizontal',
        'paddingLeft',
        'paddingStart',
        'margin',
        'marginHorizontal',
        'marginLeft',
        'marginStart',
        'left',
    ]) {
        expect(style[property] ?? 0).toBe(0);
    }
    expect(style.transform).toBeUndefined();
}

describe('the header edge', () => {
    it.each(['title', 'back', 'close'] as const)('adds no offset before the %s', mode => {
        mockHarness = new ReactHookHarness();
        mockHarness.render(() =>
            ScreenHeader({
                title: 'Page',
                onBack: mode === 'back' ? jest.fn() : undefined,
                onClose: mode === 'close' ? jest.fn() : undefined,
            })
        );
        const header = mockHarness.output;
        const row = header.props.children[0];
        expectNoLeftOffset(header);
        expectNoLeftOffset(row);
        const first = elements(row).find(
            node => node.type === ScreenBackButton || node.type === 'Text'
        )!;
        if (mode === 'title') expectNoLeftOffset(first);
        else {
            expect(first.type).toBe(ScreenBackButton);
            expectNoLeftOffset(ScreenBackButton(first.props));
        }
    });

    it('starts IdentityHeader with the same back target and no extra offset', () => {
        const header = IdentityHeader({
            onBack: jest.fn(),
            mark: null,
            title: 'Subnet',
            subtitle: 'SN 1',
        });
        expectNoLeftOffset(header);
        const first = header.props.children[0];
        expect(first.type).toBe(ScreenBackButton);
        expectNoLeftOffset(ScreenBackButton(first.props));
    });

    it('starts a sheet view’s title with the same back target and no extra offset', () => {
        const title = SheetTitle({ title: 'Relay accounts', onBack: jest.fn() });
        expectNoLeftOffset(title);
        const first = [title.props.children].flat()[0];
        expect(first.type).toBe(ScreenBackButton);
        expectNoLeftOffset(ScreenBackButton(first.props));
        // Without a back, its name stands on the sheet's edge itself.
        const standalone = SheetTitle({ title: 'Relay accounts' });
        expectNoLeftOffset(standalone);
        expect([standalone.props.children].flat().find(Boolean).type).toBe('Text');
    });

    it('draws IdentityHeader’s mark before the name, and the name over its line', () => {
        const mark = { type: 'Mark', props: {}, key: null };
        mockHarness = new ReactHookHarness();
        mockHarness.render(() =>
            IdentityHeader({
                onBack: jest.fn(),
                mark,
                title: 'A subnet with a very long name indeed',
                titleTestID: 'Title',
                subtitle: 'SN117',
            })
        );
        const kids = (node: any) =>
            [node.props.children]
                .flat(Infinity)
                .filter(child => child && typeof child === 'object');
        const row = kids(mockHarness.output);
        expect(row.map(child => child.type)).toEqual([ScreenBackButton, 'Mark', 'View']);
        const [title, line] = kids(row[2]);
        expect(title.props).toMatchObject({ testID: 'Title', numberOfLines: 1 });
        expect(title.props.children).toBe('A subnet with a very long name indeed');
        expect(line.props.children).toBe('SN117');
    });

    it.each([false, true])(
        'keeps a centered glyph and 44pt hit area without growing the row (close: %s)',
        close => {
            const target = ScreenBackButton({ onPress: jest.fn(), close });
            const style = flatten(target.props.style);
            const icon = target.props.children[0];
            expect(componentSizes.touchTarget).toBe(44);
            expect(style.width).toBe(componentSizes.touchTarget);
            expect(style.height).toBeUndefined();
            expect(
                iconSizes.control + target.props.hitSlop.top + target.props.hitSlop.bottom
            ).toBeGreaterThanOrEqual(componentSizes.touchTarget);
            expect(style.alignItems).toBe('center');
            expect(style.justifyContent).toBe('center');
            expectNoLeftOffset(target);
            expect(target.props.hitSlop.left).toBe(touchHitSlopIconButton.left);
            expect(icon.type).toBe('Icon');
            expect(icon.props.name).toBe(close ? 'close' : 'back');
            expect(icon.props.style).toBeUndefined();
            expect(target.props.accessibilityLabel).toBe(close ? 'Close' : 'Back');
        }
    );
});

it.each([false, true])(
    'centers a header glyph in its target, an active one filled in the accent (active: %s)',
    active => {
        const button = HeaderIconButton({
            icon: 'favorite',
            label: 'Watch',
            active,
            onPress: jest.fn(),
        });
        const style = flatten(button.props.style);
        expect(style.alignItems).toBe('center');
        expect(style.justifyContent).toBe('center');
        expect(style.width).toBe(componentSizes.touchTarget);
        // No plate under it: the glyph itself says the mode is on.
        expect(style.backgroundColor).toBeUndefined();
        const icon = elements(button).find(node => node.type === 'Icon');
        expect(icon.props.selected).toBe(active);
        if (active) expect(icon.props.color).toBe(mockColors.accent.primary);
    }
);
it('keeps the visible Back label inside one accessible touch target', () => {
    const onPress = jest.fn();
    const button = ScreenBackButton({ onPress, label: 'Back' });
    expect(button.props.children[1].props.children).toBe('Back');
    expect(button.props.accessibilityLabel).toBe('Back');
    button.props.onPress();
    expect(onPress).toHaveBeenCalledTimes(1);
});

it('reports the actual trailing row frame while reserving that width for the title', () => {
    const onActionsLayout = jest.fn();
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => ScreenHeader({ title: 'Page', help: 'basket', onActionsLayout }));
    const row = elements(mockHarness.output).find(node => node.props?.onLayout);
    const event = { nativeEvent: { layout: { x: 180, y: 0, width: 73, height: 44 } } };
    row.props.onLayout(event);
    mockHarness.render();
    expect(onActionsLayout).toHaveBeenCalledWith(event);
    expect(flatten(row.props.style).right).toBe(0);
    const title = elements(mockHarness.output).find(node => node.type === 'Text');
    expect(flatten(title.props.style).marginRight).toBeGreaterThan(73);
});

it('reports the native button frame for overlay anchoring', () => {
    const onLayout = jest.fn();
    const button = HeaderIconButton({
        icon: 'search',
        label: 'Search',
        onPress: jest.fn(),
        onLayout,
    });
    const event = { nativeEvent: { layout: { x: 7, y: 0, width: 44, height: 44 } } };
    button.props.onLayout?.(event as any);
    expect(onLayout).toHaveBeenCalledWith(event);
});

describe('the page title and the header’s trailing controls', () => {
    const { appLayout, chromeMaxFontMultiplier, labelMinimumFontScale, spacing, textStyles } =
        jest.requireActual('@/src/theme') as typeof import('@/src/theme');
    const drawHeader = (props: Parameters<typeof ScreenHeader>[0]) => {
        mockHarness = new ReactHookHarness();
        return mockHarness.render(() => ScreenHeader(props));
    };
    const titleOf = (header: any) =>
        elements(header).find(node => node.type === 'Text' && node.props.children === 'Page');
    const margins = ['margin', 'marginHorizontal', 'marginRight', 'marginEnd'];

    it('draws the title in the one title face, one gap above the page, on the wrapper’s gutter', () => {
        const header = drawHeader({ title: 'Page' });
        const style = flatten(titleOf(header).props.style);
        expect(style).toMatchObject({
            fontSize: textStyles(mockColors as never).h2.fontSize,
            fontFamily: textStyles(mockColors as never).h2.fontFamily,
        });
        const box = flatten(header.props.style);
        expect(box.paddingBottom).toBe(appLayout.titleGap);
        expect(appLayout.titleGap).toBe(spacing.sm);
        for (const key of ['padding', 'paddingHorizontal', 'paddingRight', 'paddingLeft'])
            expect(box[key] ?? 0).toBe(0);
    });

    it('shrinks a title on overflow only, and never caps it', () => {
        const props = titleOf(drawHeader({ title: 'Page' })).props;
        expect(props).toMatchObject({
            numberOfLines: 1,
            adjustsFontSizeToFit: true,
            minimumFontScale: labelMinimumFontScale,
        });
        expect(props.maxFontSizeMultiplier).toBeUndefined();
    });

    it('keeps the trailing controls on the page’s edge, never pulled past it', () => {
        const header = drawHeader({
            title: 'Page',
            actions: HeaderIconButton({ icon: 'search', label: 'Search', onPress: jest.fn() }),
        });
        const actions = elements(header).find(node => node.props?.onLayout && node.type === 'View');
        const style = flatten(actions.props.style);
        expect(style.right).toBe(0);
        for (const key of margins) expect(style[key] ?? 0).toBe(0);
        const identity = IdentityHeader({
            title: 'Apex',
            onBack: jest.fn(),
            actions: 'Star',
        } as never) as any;
        const identityActions = elements(identity).find(
            node => node.type === 'View' && node.props.children === 'Star'
        );
        const identityStyle = flatten(identityActions.props.style);
        expect(identityStyle.position).toBeUndefined();
        expect(identityStyle.right).toBeUndefined();
        for (const key of margins) expect(identityStyle[key] ?? 0).toBe(0);
    });

    it('gives every header button a whole touch target, its glyph capped at the chrome size', () => {
        const button = HeaderIconButton({ glyph: 'τ', label: 'Currency', onPress: jest.fn() });
        expect(flatten(button.props.style)).toMatchObject({
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        });
        const glyph = elements(button).find(node => node.type === 'Text');
        expect(glyph.props).toMatchObject({
            maxFontSizeMultiplier: chromeMaxFontMultiplier,
            numberOfLines: 1,
        });
        // A glyph keeps its size inside the fixed disc: it does not shrink to fit.
        expect(glyph.props.adjustsFontSizeToFit).toBeUndefined();
    });
});
