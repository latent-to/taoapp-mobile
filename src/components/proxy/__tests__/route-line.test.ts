jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    View: 'View',
    TouchableOpacity: 'TouchableOpacity',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Feather' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/AccountInline', () => ({ AccountInline: 'AccountInline' }));
jest.mock('@/src/components/ui/AccountBadge', () => ({ BadgePill: 'BadgePill' }));
const mockColors = {
    text: { primary: '#1', secondary: '#2', tertiary: '#4' },
    accent: { subtle: '#3' },
};
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));

import {
    RouteCollapsed,
    RouteLine,
    RoutePath,
    routeSpoken,
} from '@/src/components/proxy/RouteLine';
import type { RouteHop } from '@/src/lib/route-preferences';

const hops: RouteHop[] = [
    { kind: 'proxy', real: 'T', delegate: 'M', proxyType: 'Staking', delay: 7_200 },
    { kind: 'multisig', multisig: 'M', signatory: 'P' },
];
const names: Record<string, string> = { T: 'Treasury', M: 'Board', P: 'Phone' };

describe('the route line', () => {
    it('reads from the account down to the phone, and says so to a screen reader', () => {
        const root = RouteLine({
            hops,
            accounts: ['T', 'M', 'P'],
            labelOf: account => names[account],
        }) as unknown as { props: { children: any[] } };
        const [line, hint] = root.props.children;
        expect(line.props.accessibilityLabel).toBe(
            'Treasury, through Board, Staking proxy, delay 7,200 blocks, through Phone, multisig'
        );
        expect(hint.props.topic).toBe('route');
    });

    it('draws the account first, each link pointing back to the account it signs for', () => {
        const root = RoutePath({
            hops,
            accounts: ['T', 'M', 'P'],
            labelOf: account => names[account],
        }) as unknown as { props: { children: any[] } };
        const steps = root.props.children.map(step => step.props.children);
        expect(steps.map(([, name]) => name.props.children)).toEqual([
            'Treasury',
            'Board',
            'Phone',
        ]);
        expect(steps[0][0]).toBe(false);
        const links = steps.slice(1).map(([edge]) => edge.props.children);
        expect(links.map(([, label]) => label.props.children)).toEqual([
            'Staking proxy · delay 7,200 blk',
            'multisig',
        ]);
        for (const [before, , after] of links) {
            expect([before.props.name, after.props.name]).toEqual(['signs-for', 'signs-for']);
        }
    });

    it('says the own key by the account alone', () => {
        expect(routeSpoken([], ['P'], account => names[account])).toBe('Phone, with its own key');
    });

    it('folds a route to one line: the account, how many it passes, the one that signs', () => {
        const T = '0x' + '11'.repeat(32);
        const M = '0x' + '22'.repeat(32);
        const P = '0x' + '33'.repeat(32);
        const label: Record<string, string> = { [T]: 'Treasury', [M]: 'Board', [P]: 'Phone' };
        const root = RouteCollapsed({
            accounts: [T, M, P],
            labelOf: account => label[account],
        }) as unknown as { props: { children: any[] } };
        const flat: any[] = [];
        const walk = (node: any): void => {
            if (Array.isArray(node)) return node.forEach(walk);
            if (!node || typeof node !== 'object') return;
            flat.push(node);
            walk(node.props?.children);
        };
        walk(root);
        expect(
            flat
                .filter((node: any) => node.type === 'AccountInline')
                .map((node: any) => node.props.label)
        ).toEqual(['Treasury', 'Phone']);
        expect(flat.find((node: any) => node.type === 'BadgePill')?.props.label).toBe('+1');
    });
});
