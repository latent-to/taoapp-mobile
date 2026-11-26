/**
 * The More hub, drawn: its doors open as every other way into them opens them, as tiles or as
 * rows, and its grid starts one title gap under the pinned band.
 */
jest.mock('@/src/components/savant/savant-dock-state', () => ({
    useSavantFootPadding: (rest: number) => rest,
}));
jest.mock('react-native', () => ({
    RefreshControl: 'RefreshControl',
    ScrollView: 'Scroll',
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Touchable',
    View: 'View',
}));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
const mockPending = { total: 0, yours: 0, pull: undefined, pulling: false };
jest.mock('@/src/contexts/PendingTotalsContext', () => ({ usePendingTotals: () => mockPending }));
jest.mock('@/src/settings/schema', () => ({ isShown: () => true }));
jest.mock('@/src/backendless/features', () => ({ offers: () => true }));
jest.mock('@/src/components/ui/PinnedHeaderBand', () => ({ PinnedHeaderBand: 'Band' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'ScreenHeader' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/settings/SettingsPageSections', () => ({ useSettingsContext: () => ({}) }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
let mockView: 'tiles' | 'list' = 'tiles';
const mockSetView = jest.fn(async (_view: string) => true);
const mockShowToast = jest.fn();
jest.mock('@/src/contexts/ToastContext', () => ({
    useToast: () => ({ showToast: mockShowToast }),
}));
jest.mock('@/src/lib/preference-store', () => ({ usePreference: () => mockView }));
jest.mock('@/src/more/view-preference', () => ({
    moreViewStore: { set: (view: string) => mockSetView(view), getCached: () => mockView },
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { appLayout, componentSizes, dataListRow, spacing } from '@/src/theme';
import { MORE_SECTIONS } from '@/src/more/tree';
import { MoreScreen } from '../MoreScreen';

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    if (typeof node.type === 'function') return walk(node.type(node.props));
    return [node, ...walk(node.props?.children)];
}
const draw = () => walk(MoreScreen());
const flat = (style: unknown): Record<string, unknown> =>
    Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

beforeEach(() => {
    mockNavigate.mockClear();
    mockSetView.mockClear();
    mockShowToast.mockClear();
    mockView = 'tiles';
    mockPending.total = 0;
    mockPending.yours = 0;
});

describe('a door on the More hub', () => {
    /** Where a door's target leads, spelled out: the More tab's own page, its group page, or a
     *  root screen with the params the row carries. The Ask Savant bar is held to the same
     *  routes (ask-savant-bar, "opens a More door exactly as the hub opens it"). */
    const expectedCall = (target: any): unknown[] =>
        target.kind === 'more'
            ? ['Main', { screen: 'More', params: { screen: target.route, initial: false } }]
            : target.kind === 'group'
              ? [
                    'Main',
                    {
                        screen: 'More',
                        params: {
                            screen: 'MoreGroup',
                            params: { group: target.group },
                            initial: false,
                        },
                    },
                ]
              : target.params
                ? [target.route, target.params]
                : [target.route];

    it.each(['tiles', 'list'] as const)(
        'opens each door on the route its row in the More tree names, as %s',
        view => {
            mockView = view;
            mockPending.total = 2;
            const doors = draw().filter(node => node.type === 'Touchable');
            const rows = [
                { testID: 'pending-door', target: { kind: 'root', route: 'Pending' } },
                ...MORE_SECTIONS.flatMap(section => section.rows),
            ];
            expect(doors.map(door => door.props.testID)).toEqual(rows.map(row => row.testID));
            for (const door of doors) door.props.onPress();
            expect(mockNavigate.mock.calls).toEqual(rows.map(row => expectedCall(row.target)));
            // Every kind of door is among them.
            expect(mockNavigate.mock.calls).toEqual(
                expect.arrayContaining([
                    ['Main', { screen: 'More', params: { screen: 'Settings', initial: false } }],
                    [
                        'Main',
                        {
                            screen: 'More',
                            params: {
                                screen: 'MoreGroup',
                                params: { group: 'root' },
                                initial: false,
                            },
                        },
                    ],
                    ['SettingsPage', { page: 'Ledger' }],
                    ['IdentityEdit', { target: 'coldkey' }],
                    ['Pending'],
                ])
            );
        }
    );
});

describe('the More hub’s view switch', () => {
    const toggle = () => draw().find(node => node.type === 'ScreenHeader').props.actions.props;

    it.each([
        ['tiles', 'view-tiles', 'Show as list', 'list'],
        ['list', 'view-list', 'Show as tiles', 'tiles'],
    ] as const)(
        'shows %s by its own icon and switches to the other view',
        (view, icon, label, next) => {
            mockView = view;
            expect(toggle()).toMatchObject({ icon, label, testID: 'more-view-toggle' });
            // Neither view is on: the switch never wears the accent.
            expect(toggle().active).toBeUndefined();
            toggle().onPress();
            expect(mockSetView).toHaveBeenCalledWith(next);
        }
    );

    it('says so when the disk refuses the switch', async () => {
        mockSetView.mockResolvedValueOnce(false);
        await toggle().onPress();
        expect(mockShowToast).toHaveBeenCalledWith('The view could not be changed', {
            type: 'error',
            position: 'bottom',
        });
    });

    it('lays every door, Pending too, on the app’s one list row as rows', () => {
        mockPending.total = 2;
        mockView = 'list';
        const doors = draw().filter(node => node.type === 'Touchable');
        for (const door of doors) {
            expect(flat(door.props.style)).toEqual({
                ...dataListRow,
                minHeight: componentSizes.touchTarget + spacing.sm,
                paddingLeft: spacing.sm,
            });
        }
    });

    it('draws every mark at the hub size as tiles and at the control size as rows', () => {
        mockPending.total = 2;
        const roles = () =>
            draw()
                .filter(node => node.type === 'Icon' && node.props.name !== 'open')
                .map(node => node.props.role);
        expect(new Set(roles())).toEqual(new Set(['hub']));
        mockView = 'list';
        expect(new Set(roles())).toEqual(new Set(['control']));
    });

    it('stands the Pending mark in the rows’ icon column as rows, not in a tile’s', () => {
        mockPending.total = 2;
        const pendingMark = () =>
            draw().find(node => node.type === 'Touchable' && node.props.testID === 'pending-door')
                .props.children[0];
        expect(flat(pendingMark().props.style).width).toBe('25%');
        mockView = 'list';
        expect(flat(pendingMark().props.style).width).toBeUndefined();
    });
});

describe('the More hub’s first block', () => {
    it('starts one title gap under the pinned band', () => {
        const nodes = draw();
        expect(nodes.find(node => node.type === 'Band')).toBeDefined();
        const scroll = nodes.find(node => node.type === 'Scroll');
        expect(flat(scroll.props.contentContainerStyle).paddingTop).toBe(appLayout.titleGap);
        // Nothing above the first group adds to it: no line over the first group.
        const firstSection = scroll.props.children.flat(Infinity).filter(Boolean)[0];
        expect(walk(firstSection).some(node => node.type === 'Divider')).toBe(false);
        expect(flat(firstSection.props.style).marginTop).toBeUndefined();
        expect(flat(firstSection.props.style).paddingTop).toBeUndefined();
    });
});
