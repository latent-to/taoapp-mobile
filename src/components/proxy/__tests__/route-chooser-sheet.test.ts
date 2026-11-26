/** The route chooser's sheet: its rows, its footer, and what the primary hands the host. */
import React from 'react';
const { renderToStaticMarkup } = require('react-dom/server');

const mockNodes: Array<{ kind: string; props: any }> = [];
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
        AccessibilityInfo: { setAccessibilityFocus: jest.fn() },
        findNodeHandle: () => null,
        useWindowDimensions: () => ({ fontScale: 1 }),
    };
});
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: {
        View: (props: any) =>
            jest.requireActual('react').createElement('div', null, props.children),
    },
    FadeIn: { duration: () => undefined },
    SlideInRight: { duration: () => undefined },
    useReducedMotion: () => false,
}));
const record = (kind: string) => (props: any) => {
    mockNodes.push({ kind, props });
    return jest
        .requireActual('react')
        .createElement(
            'div',
            null,
            props.children,
            props.trailing,
            props.badge,
            props.labelContent
        );
};
jest.mock('@/src/components/icons', () => ({ Icon: () => null }));
// The view model's words alone: the chain's logic is not this unit's.
jest.mock('@/src/lib/route-chooser', () => ({
    optionNote: (option: { kind: string }) => (option.kind === 'delegate' ? 'Any proxy' : null),
    optionLink: (option: { kind: string }) =>
        option.kind === 'delegate'
            ? { type: 'Any proxy', delay: null }
            : { type: null, delay: null },
}));
jest.mock('@/src/lib/call-path', () => ({
    pathLinkWords: () => 'Any proxy',
    collapsedPath: (accounts: string[]) => ({
        first: accounts[0],
        last: accounts.length > 1 ? accounts[accounts.length - 1] : null,
        between: Math.max(0, accounts.length - 2),
    }),
}));
jest.mock('@/src/lib/proxy-type-descriptions', () => ({ proxyTypeDescription: () => null }));
jest.mock('@/src/lib/proxy-relations', () => ({ accountSs58: (account: string) => account }));
jest.mock('@/src/components/proxy/CallPath', () => ({ CallPath: () => null }));
jest.mock('@/src/components/ui/AccountBadge', () => ({
    AccountBadge: () => null,
    BadgePill: (props: any) => {
        mockNodes.push({ kind: 'Pill', props });
        return null;
    },
}));
jest.mock('@/src/components/ui/AccountInline', () => ({ AccountInline: () => null }));
jest.mock('@/src/components/ui/AccountListDivider', () => ({
    AccountListDivider: record('Divider'),
}));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: record('Row') }));
jest.mock('@/src/components/ui/InlineSegmented', () => ({ InlineSegmented: () => null }));
jest.mock('@/src/components/ui/ToggleRow', () => ({ ToggleRow: record('Toggle') }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: record('AppButton') }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: () => null }));
jest.mock('@/src/components/ui/SheetTitle', () => ({ SheetTitle: () => null }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: () => null }));
jest.mock('@/src/components/BottomModal', () => ({
    BottomModal: (props: any) =>
        jest.requireActual('react').createElement('div', null, props.children, props.footer),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
const mockColors = { text: {}, background: {}, accent: { primary: 'accent' }, status: {} };
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));

import { RouteChooserSheet } from '@/src/components/proxy/RouteChooserSheet';
import type { RouteDraft } from '@/src/hooks/useRouteDraft';

const T = '0x' + '11'.repeat(32);
const A = '0x' + '22'.repeat(32);
const B = '0x' + '33'.repeat(32);
const C = '0x' + '44'.repeat(32);
const hop = (delegate: string) => ({
    kind: 'proxy' as const,
    real: T,
    delegate,
    proxyType: 'Any',
    delay: 0,
});
const option = (account: string, selectable = true) =>
    ({
        key: account,
        account,
        kind: 'delegate',
        state: selectable ? 'live' : 'dead-end',
        selectable,
        retry: false,
        reason: selectable ? null : 'Its key isn’t on this phone.',
        types: [{ proxyType: 'Any', hop: hop(account), live: selectable }],
        typeIndex: 0,
        keyHere: true,
    }) as never;

const draftOf = (over: Partial<RouteDraft> = {}): RouteDraft =>
    ({
        ready: true,
        face: 'steps',
        steps: [],
        page: {
            level: 0,
            account: T,
            question: 'Who signs for Treasury?',
            subtitle: null,
            crumbs: [{ level: 0, account: T }],
            live: [option(A), option(B)],
            unavailable: [option(C, false)],
            taken: { key: A, type: 0 },
            defaultKey: B,
            next: null,
            fixed: null,
        },
        list: { available: [], unavailable: [], openUnavailable: false },
        route: {},
        outcome: { words: 'Signs now', waits: false, secondOperation: null, deposit: false },
        toggleShown: true,
        toggle: false,
        caption: null,
        primary: { label: 'Use once', disabled: false, destructive: false, writes: false },
        openRow: null,
        unavailableOpen: false,
        hasStored: true,
        pick: jest.fn(),
        pickRow: jest.fn(),
        showLevel: jest.fn(),
        setFace: jest.fn(),
        toggleRow: jest.fn(),
        toggleUnavailable: jest.fn(),
        setToggle: jest.fn(),
        result: () => ({ prefix: [hop(A)], route: {} as never, changed: true, keep: null }),
        ...over,
    }) as RouteDraft;

const render = (draft: RouteDraft, onUse = jest.fn(), onClose = jest.fn()) => {
    mockNodes.length = 0;
    renderToStaticMarkup(
        React.createElement(RouteChooserSheet, {
            visible: true,
            onClose,
            draft,
            target: T,
            labelOf: (account: string) => account.slice(0, 4),
            walletOf: () => null,
            proxyMarkOf: () => null,
            onUse,
        })
    );
    return { onUse, onClose };
};
const rows = () => mockNodes.filter(node => node.kind === 'Row').slice(1);
const button = (label: string) =>
    mockNodes.find(node => node.kind === 'AppButton' && node.props.label === label)!.props;

const listRowOf = (key: string, hops: number, reason: string | null = null) =>
    ({
        key,
        at: reason ? null : 0,
        hops: Array.from({ length: hops }, (_, at) => hop(`${key}${at}`)),
        accounts: Array.from({ length: hops + 1 }, () => T),
        collapsed: null,
        linkWords: null,
        outcome: null,
        selected: false,
        isDefault: false,
        reason,
        help: null,
        retry: false,
    }) as never;
const texts = () =>
    mockNodes
        .filter(node => node.kind === 'Text')
        .map(node => [node.props.children].flat().join(''));

describe('the route chooser sheet', () => {
    it('draws the live options as radios, the picked one checked, a line between every two', () => {
        render(draftOf());
        expect(rows().map(row => [row.props.accessibilityRole, row.props.selected])).toEqual([
            ['radio', true],
            ['radio', false],
        ]);
        expect(mockNodes.filter(node => node.kind === 'Divider')).toHaveLength(1);
        expect(mockNodes.some(node => node.kind === 'Pill' && node.props.label === 'Default')).toBe(
            true
        );
    });

    it('shows only who can sign: the steps carry no unavailable section', () => {
        render(draftOf({ unavailableOpen: true }));
        expect(rows()).toHaveLength(2);
        expect(mockNodes.some(node => node.props?.testID === 'route-chooser-unavailable')).toBe(
            false
        );
    });

    it('says the link in the card, on the right, and speaks it with the name', () => {
        render(draftOf());
        expect(rows()[0].props.note).toBeUndefined();
        expect(rows()[0].props.accessibilityLabel).toContain('Any proxy');
    });

    it('the list titles its sections when both stand, and opens only a route with steps hidden', () => {
        const list = {
            available: [listRowOf('long', 2), listRowOf('short', 1)],
            unavailable: [listRowOf('dead', 2, 'Its key isn’t on this phone.')],
            openUnavailable: false,
        };
        render(draftOf({ face: 'list', list }));
        expect(texts()).toEqual(expect.arrayContaining(['Available', 'Unavailable (1)']));
        const expands = mockNodes.filter(node =>
            String(node.props?.testID ?? '').startsWith('route-chooser-expand-')
        );
        expect(expands.map(node => node.props.testID)).toEqual(['route-chooser-expand-long']);
        render(draftOf({ face: 'list', list: { ...list, unavailable: [] } }));
        expect(texts()).not.toContain('Available');
    });

    it('an account with no key here leads to the next level instead of taking a check', () => {
        const pick = jest.fn();
        const showLevel = jest.fn();
        const draft = draftOf({ pick, showLevel });
        const leading = { ...(option(A) as object), keyHere: false } as never;
        render({ ...draft, page: { ...draft.page!, live: [leading] } } as RouteDraft);
        const row = rows()[0];
        expect(row.props.accessibilityRole).toBe('button');
        row.props.onPress();
        expect(pick).toHaveBeenCalledWith(0, leading);
        expect(showLevel).toHaveBeenCalledWith(1);
    });

    it('a level where nothing signs says so once and leads to the list', () => {
        const setFace = jest.fn();
        const draft = draftOf({ setFace });
        render({ ...draft, page: { ...draft.page!, live: [] } } as RouteDraft);
        const door = mockNodes.find(node => node.props?.testID === 'route-chooser-none-here');
        expect(door).toBeTruthy();
        door!.props.onPress();
        expect(setFace).toHaveBeenCalledWith('list');
    });

    it('names the primary by the draft, Cancel in words, the toggle only where it is shown', () => {
        render(draftOf());
        expect(button('Use once').variant).toBe('accent');
        expect(button('Cancel').variant).toBe('plain');
        expect(mockNodes.some(node => node.kind === 'Toggle')).toBe(true);
        render(draftOf({ toggleShown: false }));
        expect(mockNodes.some(node => node.kind === 'Toggle')).toBe(false);
        render(
            draftOf({
                primary: {
                    label: 'Remove default',
                    disabled: false,
                    destructive: true,
                    writes: true,
                },
            })
        );
        expect(button('Remove default').variant).toBe('danger');
    });

    it('hands the host the draft once on the primary and closes; Cancel only closes', () => {
        const use = render(draftOf());
        button('Use once').onPress();
        expect(use.onUse).toHaveBeenCalledTimes(1);
        expect(use.onUse.mock.calls[0][0].prefix).toEqual([hop(A)]);
        expect(use.onClose).toHaveBeenCalledTimes(1);
        const cancel = render(draftOf());
        button('Cancel').onPress();
        expect(cancel.onUse).not.toHaveBeenCalled();
        expect(cancel.onClose).toHaveBeenCalledTimes(1);
    });
});
