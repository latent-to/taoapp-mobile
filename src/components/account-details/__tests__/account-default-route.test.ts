/**
 * The default signer's row says, under the route, why a kept default does not sign now — its
 * words, its (?) and VoiceOver's Explain all name the one topic `standingLine` gives — and
 * says how it signs when it does.
 */
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { text: {} } }),
    componentSizes: {},
    spacing: {},
    textStyles: () => ({}),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/proxy/RouteLine', () => ({
    RouteCollapsed: 'RouteCollapsed',
    routeSpoken: () => 'Alice through Bob',
}));
const mockShowHelp = jest.fn();
jest.mock('@/src/contexts/HelpContext', () => ({ useHelp: () => ({ showHelp: mockShowHelp }) }));

const { AccountDefaultRoute } =
    require('../AccountDefaultRoute') as typeof import('../AccountDefaultRoute');

const kept = {
    kind: 'kept' as const,
    hops: [],
    accounts: [],
    preference: { v: 2 as const, prefix: [], mode: 'immediate' as const, updatedAt: 0 },
};

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

function draw(standing: 'blocked' | 'gone' | 'no-key' | 'signs') {
    const nodes = walk(
        AccountDefaultRoute({
            route: kept,
            read: true,
            standing,
            labelOf: account => account,
            onOpen: jest.fn(),
        })
    );
    const row = nodes.find(node => node.props?.testID === 'account-details-default-route').props;
    return {
        standing: nodes.find(node => node.props?.testID === 'account-details-default-standing')
            ?.props.children,
        hint: nodes.find(node => node.type === 'HelpHint')?.props.topic,
        row,
        explain: () => row.onAccessibilityAction({ nativeEvent: { actionName: 'explain' } }),
    };
}

beforeEach(() => mockShowHelp.mockClear());

describe('the default signer row', () => {
    it.each([
        ['blocked', 'Doesn’t sign now', 'default-signer-blocked'],
        ['gone', 'Its route is gone', 'default-signer-gone'],
        ['no-key', 'Its key isn’t on this phone', 'default-signer-no-key'],
    ] as const)(
        'says why a %s default does not sign, and explains it by its own topic',
        (standing, words, topic) => {
            const row = draw(standing);
            expect(row.standing).toBe(words);
            expect(row.hint).toBe(topic);
            expect(row.row.accessibilityLabel).toBe(`Alice through Bob, ${words}`);
            expect(row.row.accessibilityActions).toEqual([{ name: 'explain', label: 'Explain' }]);
            row.explain();
            expect(mockShowHelp.mock.calls).toEqual([[topic]]);
        }
    );

    it('says how a default that signs signs, with nothing to explain', () => {
        const row = draw('signs');
        expect(row.standing).toBeUndefined();
        expect(row.hint).toBeUndefined();
        expect(row.row.accessibilityLabel).toBe('Alice through Bob, Signs now');
        expect(row.row.accessibilityActions).toBeUndefined();
        expect(row.row.onAccessibilityAction).toBeUndefined();
    });
});
