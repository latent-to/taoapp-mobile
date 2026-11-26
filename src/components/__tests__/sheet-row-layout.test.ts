import React from 'react';
const { renderToStaticMarkup } = require('react-dom/server');

const mockNodes: Array<{ kind: string; props: any }> = [];
const mockWithTiming = jest.fn((value: unknown) => value);
jest.mock('react-native', () => {
    const React = jest.requireActual('react');
    const node = (kind: string) => (props: any) => {
        mockNodes.push({ kind, props });
        return React.createElement('div', null, props.children);
    };
    return {
        StyleSheet: { create: (styles: unknown) => styles },
        View: node('View'),
        Text: node('Text'),
        TouchableOpacity: node('Button'),
        TouchableWithoutFeedback: node('Backdrop'),
        ScrollView: node('Scroll'),
        KeyboardAvoidingView: node('Keyboard'),
        useWindowDimensions: () => ({ width: 390, height: 800, fontScale: 1 }),
        Platform: { OS: 'ios' },
        I18nManager: { isRTL: false },
    };
});
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: {
        View: (props: any) =>
            jest.requireActual('react').createElement(require('react-native').View, props),
    },
    FadeIn: { duration: () => undefined },
    useAnimatedStyle: (read: () => unknown) => read(),
    useReducedMotion: () => true,
    useSharedValue: (value: unknown) => ({ value }),
    withTiming: (...args: unknown[]) => mockWithTiming(args[0]),
}));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('react-native-gesture-handler', () => ({
    Gesture: {
        Pan: () => {
            const pan: any = {};
            for (const name of ['enabled', 'onStart', 'onUpdate', 'onEnd']) pan[name] = () => pan;
            return pan;
        },
        Native: () => {
            const native: any = {};
            for (const name of ['onBegin', 'onFinalize']) native[name] = () => native;
            return native;
        },
    },
    GestureDetector: (props: any) => props.children,
    GestureHandlerRootView: (props: any) => props.children,
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: () => null, Line: () => null }));
jest.mock('@/src/components/icons', () => ({ Icon: () => null }));
jest.mock('@/src/components/ui/SubstrateIdenticon', () => ({ SubstrateIdenticon: () => null }));
jest.mock('@/src/components/ui/HeaderIconButton', () => ({ HeaderIconButton: () => null }));
jest.mock('@react-navigation/native', () => ({
    NavigationContext: {},
    NavigationRouteContext: {},
}));
jest.mock('@/src/components/SheetHost', () => ({
    SheetLayerContext: jest.requireActual('react').createContext({ covered: false }),
}));
jest.mock('@/src/contexts/HelpContext', () => ({
    HelpProvider: (props: any) => props.children,
    useHelp: () => ({ showHelp: jest.fn() }),
}));
const mockFold = { loupe: 'Loupe', onTrailingLayout: jest.fn() };
const mockFoldingSearch = jest.fn();
jest.mock('@/src/components/ui/FoldingSearch', () => ({
    FoldingSearch: (props: any) => {
        mockFoldingSearch(props);
        return jest.requireActual('react').createElement('div', null, props.children(mockFold));
    },
}));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: () => null }));
jest.mock('@/src/components/ui/AppSwitch', () => ({ AppSwitch: () => null }));
jest.mock('@/src/components/ui/InlineSegmented', () => ({ InlineSegmented: () => null }));
/** The layout the app hands out, or one with another control radius where a test asks. */
let mockLayout: any = null;
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => mockLayout ?? jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { SheetView } from '../BottomModal';
import { SettingsRow, SettingsSection, SettingsChoiceRow, SettingsValueRow } from '../SettingsRow';
import { AccountListRow } from '../ui/AccountListRow';
import { Divider } from '../ui/Divider';
import { AccountListDivider } from '../ui/AccountListDivider';
import { SocialCard } from '../subnet-detail/SocialCard';
import { appLayout, componentSizes, listRowHeight, spacing } from '@/src/theme';

const flatten = (style: any): any =>
    Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : style || {};
const propsFor = (id: string) => mockNodes.find(node => node.props.testID === id)!.props;
const rowProps = { title: 'Setting', onPress: jest.fn(), accessibilityLabel: 'Setting' };
function Rows() {
    return React.createElement(SettingsSection, {
        title: 'Section',
        children: [
            React.createElement(SettingsRow, {
                ...rowProps,
                trailing: 'chevron',
                testID: 'setting',
                key: 'setting',
            }),
            React.createElement(SettingsRow, {
                ...rowProps,
                trailing: 'switch',
                value: true,
                testID: 'toggle',
                key: 'toggle',
            }),
            React.createElement(SettingsValueRow, {
                title: 'Value',
                value: 'One',
                testID: 'value',
                key: 'value',
            }),
            React.createElement(SettingsChoiceRow, {
                title: 'Choice',
                value: 'one',
                options: [{ value: 'one', label: 'One' }],
                onChange: jest.fn(),
                testID: 'choice',
                key: 'choice',
            }),
            React.createElement(AccountListRow, {
                label: 'Alice',
                address: '5Alice',
                testID: 'account',
                key: 'account',
            }),
        ],
    });
}

beforeEach(() => {
    mockLayout = null;
    mockNodes.length = 0;
    mockWithTiming.mockClear();
});
it.each([false, true])('keeps rows, captions and dots aligned (inside sheet: %s)', inside => {
    const rows = React.createElement(Rows);
    renderToStaticMarkup(
        inside
            ? React.createElement(SheetView, {
                  sheetId: 'sheet',
                  visible: true,
                  title: 'Sheet',
                  onClose: jest.fn(),
                  header: rows,
              })
            : rows
    );
    for (const id of ['setting', 'toggle', 'value', 'choice']) {
        expect(flatten(propsFor(id).style).paddingHorizontal ?? 0).toBe(0);
    }
    // The account row keeps its inset inside, so its selection fill stays within the gutter.
    const account = flatten(propsFor('account').style);
    expect(account.paddingHorizontal).toBe(spacing.md);
    expect(account.marginHorizontal ?? 0).toBe(0);
    expect(propsFor('toggle').accessibilityState.checked).toBe(true);
    const caption = mockNodes.find(
        node => node.kind === 'Text' && node.props.children === 'Section'
    )!;
    expect(flatten(caption.props.style).paddingHorizontal ?? 0).toBe(0);
    const dots = mockNodes.filter(node => node.props.importantForAccessibility === 'no');
    expect(dots.length).toBe(4);
    for (const dot of dots) expect(flatten(dot.props.style).marginHorizontal).toBe(0);
    if (inside) {
        const header = mockNodes.find(node => node.props.children?.type === Rows)!;
        expect(flatten(header.props.style).paddingHorizontal).toBe(appLayout.screenPadding);
    }
});
function Pinned() {
    return null;
}
it.each([
    ['a lone search under the title', undefined],
    ['a search stacked under a row', spacing.sm],
])('sets %s as far from the list as from what is above it', (_case, headerGap) => {
    renderToStaticMarkup(
        React.createElement(SheetView, {
            sheetId: 'sheet',
            visible: true,
            title: 'Sheet',
            onClose: jest.fn(),
            header: React.createElement(Pinned),
            headerGap,
        })
    );
    const header = flatten(
        mockNodes.find(node => node.props.children?.type === Pinned)!.props.style
    );
    const holds = (element: any, text: string): boolean =>
        element?.props?.children === text ||
        React.Children.toArray(element?.props?.children).some(child => holds(child, text));
    const title = flatten(
        mockNodes.find(
            node =>
                node.kind === 'View' &&
                flatten(node.props.style).marginBottom !== undefined &&
                holds(node, 'Sheet')
        )!.props.style
    );
    if (headerGap === undefined) {
        // Above a lone search is the title's own gap; below it, the same.
        expect(header.gap).toBeUndefined();
        expect(header.paddingBottom).toBe(title.marginBottom);
    } else {
        // Above the last item is the gap the items are stacked with; below it, the same.
        expect(header.gap).toBe(headerGap);
        expect(header.paddingBottom).toBe(headerGap);
    }
});

describe('a search in the sheet title row', () => {
    const closeRow = () =>
        mockNodes.find(
            node =>
                node.kind === 'View' &&
                React.Children.toArray(node.props.children).some(
                    (child: any) => child?.props?.testID === 'sheet-close'
                )
        )!;
    const titleText = () =>
        mockNodes.find(node => node.kind === 'Text' && node.props.children === 'Accounts')!;
    const render = (titleSearch?: any, closeHidden?: boolean) => {
        mockNodes.length = 0;
        mockFoldingSearch.mockClear();
        renderToStaticMarkup(
            React.createElement(SheetView, {
                sheetId: 'sheet',
                visible: true,
                title: 'Accounts',
                onClose: jest.fn(),
                titleSearch,
                ...(closeHidden ? { closeHidden } : {}),
            })
        );
    };

    it('draws no ✕ on an inner page that carries its own back', () => {
        render(undefined, true);
        expect(
            mockNodes.some(node =>
                React.Children.toArray(node.props.children).some(
                    (child: any) => child?.props?.testID === 'sheet-close'
                )
            )
        ).toBe(false);
    });

    it('leaves every other sheet its title row: the ✕ alone, no fold', () => {
        render();
        expect(mockFoldingSearch).not.toHaveBeenCalled();
        const close = closeRow();
        expect(React.Children.toArray(close.props.children)).toHaveLength(1);
        expect(close.props.onLayout).toBeUndefined();
        expect(flatten(titleText().props.style).paddingRight).toBe(componentSizes.touchTarget);
    });

    it('sets the loupe left of the ✕ and folds the field over the band they share', () => {
        const search = {
            query: '',
            onQueryChange: jest.fn(),
            placeholder: 'Search accounts',
            loupeLabel: 'Search accounts',
        };
        render(search);
        const props = mockFoldingSearch.mock.calls[0][0];
        expect(props).toMatchObject(search);
        expect(flatten(props.fieldBand)).toEqual({
            top: -spacing.sm,
            height: componentSizes.touchTarget,
        });
        const close = closeRow();
        // The ✕ is drawn by the fold, so the open field covers it and takes it out of reach.
        expect(close.props.onLayout).toBe(mockFold.onTrailingLayout);
        const [loupe, x] = React.Children.toArray(close.props.children) as any[];
        expect(loupe).toBe('Loupe');
        expect(x.props.testID).toBe('sheet-close');
        expect(flatten(close.props.style)).toMatchObject({
            position: 'absolute',
            top: -spacing.sm,
            right: 0,
            flexDirection: 'row',
        });
        // A hair apart: a lit one's fill never runs into its neighbour's.
        expect(flatten(close.props.style).gap).toBe(spacing.xxs);
        // The title leaves room for both buttons.
        expect(flatten(titleText().props.style).paddingRight).toBe(
            componentSizes.touchTarget + spacing.xxs + componentSizes.touchTarget
        );
    });
});

it.each(['start', 'end'] as const)('keeps the open %s of a split divider open', ends => {
    renderToStaticMarkup(React.createElement(Divider, { ends }));
    const style = flatten(mockNodes[0].props.style);
    expect(style[ends === 'start' ? 'marginRight' : 'marginLeft']).toBe(0);
    expect(style.marginHorizontal).toBe(0);
});

it.each(['both', 'start', 'end'] as const)(
    'adds no inset of its own to a %s line: the frame owns both edges',
    ends => {
        renderToStaticMarkup(React.createElement(Divider, { ends }));
        const style = flatten(mockNodes[0].props.style);
        for (const side of [
            'margin',
            'marginHorizontal',
            'marginLeft',
            'marginRight',
            'marginStart',
            'marginEnd',
            'padding',
            'paddingHorizontal',
            'paddingLeft',
            'paddingRight',
        ])
            expect(style[side] ?? 0).toBe(0);
    }
);

it('starts a section, and its caption, right where it stands: nothing added on top', () => {
    renderToStaticMarkup(
        React.createElement(SettingsSection, {
            title: 'Devices',
            testID: 'section',
            children: React.createElement(SettingsRow, { ...rowProps, testID: 'row' }),
        })
    );
    const caption = mockNodes.find(
        node => node.kind === 'View' && node.props.children?.props?.title === 'Devices'
    )!;
    for (const style of [flatten(propsFor('section').style), flatten(caption.props.style)])
        for (const side of [
            'paddingTop',
            'marginTop',
            'paddingVertical',
            'marginVertical',
            'padding',
            'margin',
        ])
            expect(style[side] ?? 0).toBe(0);
});

it('stands a discussion row flat on the content edges', () => {
    renderToStaticMarkup(
        React.createElement(SocialCard, {
            mark: null,
            top: 'Subnet · Today',
            footer: 'Discussion activity',
            children: 'Discussion headline',
        })
    );
    const row = flatten(mockNodes[0].props.style);
    expect(row.paddingHorizontal).toBeUndefined();
    expect(row.paddingVertical).toBe(spacing.md);
    expect(row.backgroundColor).toBeUndefined();
    expect(row.borderRadius).toBeUndefined();
});

it.each(['none', 'chevron', 'external', 'copy'] as const)(
    'omits disclosure state from an ordinary %s row and preserves its action',
    trailing => {
        const onPress = jest.fn();
        renderToStaticMarkup(
            React.createElement(SettingsRow, {
                ...rowProps,
                trailing,
                onPress,
                testID: 'ordinary',
            })
        );
        const row = propsFor('ordinary');
        expect(row.accessibilityState).not.toHaveProperty('expanded');
        expect(row.accessibilityRole).toBe(trailing === 'external' ? 'link' : 'button');
        row.onPress();
        expect(onPress).toHaveBeenCalledTimes(1);
    }
);
it.each([false, true])('retains an explicitly supplied disclosure state: %s', expanded => {
    renderToStaticMarkup(
        React.createElement(SettingsRow, {
            ...rowProps,
            expanded,
            disabled: true,
            busy: true,
            testID: 'disclosure',
        })
    );
    expect(propsFor('disclosure').accessibilityState).toEqual({
        expanded,
        disabled: true,
        busy: true,
    });
    expect(propsFor('disclosure').disabled).toBe(true);
});
it.each(['switch', 'check'] as const)(
    'keeps %s selection semantics without disclosure state',
    trailing => {
        renderToStaticMarkup(
            React.createElement(SettingsRow, {
                ...rowProps,
                trailing,
                value: true,
                testID: 'choice-state',
            })
        );
        const row = propsFor('choice-state');
        expect(row.accessibilityState).not.toHaveProperty('expanded');
        expect(row.accessibilityState[trailing === 'switch' ? 'checked' : 'selected']).toBe(true);
    }
);
describe('an account row and the line between rows', () => {
    const drawRow = (props: Record<string, unknown> = {}) => {
        mockNodes.length = 0;
        renderToStaticMarkup(
            React.createElement(AccountListRow, {
                label: 'Alice',
                address: '5Alice',
                testID: 'account',
                onPress: jest.fn(),
                ...props,
            })
        );
        return flatten(propsFor('account').style);
    };
    const drawLine = (props: Record<string, unknown> = {}) => {
        mockNodes.length = 0;
        renderToStaticMarkup(React.createElement(AccountListDivider, props));
        return mockNodes.map(node => flatten(node.props.style));
    };
    const geometry = ({ backgroundColor, borderColor, color, ...rest }: Record<string, any>) =>
        rest;

    it('keeps its geometry when chosen: only the plate is recoloured', () => {
        const normal = drawRow();
        expect(normal).toMatchObject({
            paddingHorizontal: spacing.md,
            borderRadius: appLayout.radius.control,
            minHeight: listRowHeight,
        });
        expect(normal.marginHorizontal ?? 0).toBe(0);
        const chosen = drawRow({ selected: true });
        expect(chosen.backgroundColor).toBeDefined();
        expect(chosen.backgroundColor).not.toBe(normal.backgroundColor);
        expect(geometry(chosen)).toEqual(geometry(normal));
    });

    it('insets a row only for its selection fill; a flush row gives the inset up', () => {
        expect(drawRow().paddingHorizontal).toBe(spacing.md);
        // `start`: its mark on the left edge, its checkbox keeping the inset off the right one.
        const start = drawRow({ flush: 'start' });
        expect(start).toMatchObject({ paddingHorizontal: spacing.md, paddingLeft: 0 });
        // `both`: a row shown, not chosen, on both edges.
        const both = drawRow({ flush: 'both' });
        expect(both.paddingHorizontal).toBe(0);
        expect(both.paddingLeft ?? 0).toBe(0);
        for (const row of [start, both]) expect(row.marginHorizontal ?? 0).toBe(0);
    });

    it.each([8, 16, 24])(
        'ends its dots where the row’s rounded fill turns straight, at radius %s',
        radius => {
            mockLayout = {
                ...jest.requireActual('@/src/theme').appLayout,
                radius: { ...appLayout.radius, control: radius },
            };
            const [inset, dots] = drawLine();
            expect(inset).toEqual({ marginHorizontal: radius });
            expect(inset.marginHorizontal).toBe(drawRow().borderRadius);
            expect(dots.marginHorizontal).toBe(0);
        }
    );

    it('runs the line edge to edge between flush rows, and never hides it itself', () => {
        const [dots, ...rest] = drawLine({ flush: true });
        expect(rest).toEqual([]);
        expect(dots.marginHorizontal).toBe(0);
        for (const style of [...drawLine(), ...drawLine({ flush: true })]) {
            expect(style.opacity).toBeUndefined();
            expect(style.display).toBeUndefined();
        }
    });
});
