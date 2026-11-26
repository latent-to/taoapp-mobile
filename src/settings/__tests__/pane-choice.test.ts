/**
 * Settings beside its chosen page: which page the pane
 * shows, which one a fold hands over, and how a door of the map behaves beside it.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { SettingsContext, SettingsPage } from '@/src/settings/schema';

let mockHarness: ReactHookHarness<any>;
let mockPane: { chosen: string; choose: (page: string) => void; beside: boolean } | null = null;
const mockNavigate = jest.fn();

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        // The pane's choice where a test draws the map beside its page; every other context
        // keeps its default.
        useContext: (context: { _currentValue: unknown }) =>
            context === jest.requireActual('@/src/settings/page-context').SettingsPaneChoiceContext
                ? mockPane
                : context._currentValue,
    };
});
jest.mock('react-native', () => ({ Platform: { OS: 'ios' }, View: 'View' }));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: (...args: unknown[]) => mockNavigate(...args) }),
}));
jest.mock('@/src/components/SettingsRow', () => ({
    SettingsRow: 'Row',
    SettingsChoiceRow: 'ChoiceRow',
    SettingsValueRow: 'ValueRow',
    scrollSettingsRowIntoView: jest.fn(),
    settingsSectionStyles: () => ({}),
}));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: {}, profile: { id: 'finney' } }),
}));
jest.mock('@/src/hooks/useDevAccounts', () => ({ useDevAccountsShown: () => false }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/theme', () => ({ useTheme: () => ({ colors: {} }) }));

const { mapDoors, paneChoice } = require('../pane-choice') as typeof import('../pane-choice');
const { SettingsPageSections } =
    require('../SettingsPageSections') as typeof import('../SettingsPageSections');

const context = { platformOS: 'ios' } as unknown as SettingsContext;
const root: SettingsPage = {
    title: 'Settings',
    sections: [
        {
            title: 'Wallet',
            items: [
                {
                    kind: 'page',
                    id: 'security-door',
                    title: 'Security',
                    page: 'Security',
                    summary: true,
                    description: 'PIN on',
                },
                { kind: 'page', id: 'ledger-door', title: 'Ledger', page: 'Ledger' },
            ],
        },
        {
            title: 'Hidden here',
            visible: () => false,
            items: [{ kind: 'page', id: 'mev-door', title: 'MEV Shield', page: 'MevShield' }],
        },
        {
            title: 'App',
            items: [
                {
                    kind: 'page',
                    id: 'savant-door',
                    title: 'Savant',
                    page: 'Savant',
                    visible: () => false,
                },
                { kind: 'page', id: 'start-door', title: 'Start page', page: 'StartPage' },
            ],
        },
    ],
};

describe('which page stands beside the map', () => {
    it('lists the map’s doors in order, without the ones this network hides', () => {
        expect(mapDoors(root, context)).toEqual(['Security', 'Ledger', 'StartPage']);
    });

    it('shows the first page until one is chosen, and hands over only a chosen one', () => {
        const doors = mapDoors(root, context);
        expect(paneChoice(doors, null)).toEqual({ chosen: null, shown: 'Security' });
        expect(paneChoice(doors, 'StartPage')).toEqual({ chosen: 'StartPage', shown: 'StartPage' });
    });

    it('drops a chosen page the map no longer opens', () => {
        expect(paneChoice(['Security', 'Ledger'], 'MevShield')).toEqual({
            chosen: null,
            shown: 'Security',
        });
        expect(paneChoice([], null)).toEqual({ chosen: null, shown: undefined });
    });
});

describe('a door of the map beside its page', () => {
    // Draws the map, every component of it called in place, its hooks on the one harness.
    const expand = (node: any): any => {
        if (!node || typeof node !== 'object') return node;
        if (Array.isArray(node)) return node.map(expand);
        if (typeof node.type === 'function') return expand(node.type(node.props));
        return { ...node, props: { ...node.props, children: expand(node.props?.children) } };
    };
    const rows = (): any[] => {
        const found: any[] = [];
        const visit = (node: any) => {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) return node.forEach(visit);
            if (node.type === 'Row') found.push(node.props);
            visit(node.props?.children);
        };
        visit(mockHarness.output);
        return found;
    };

    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockNavigate.mockClear();
        mockPane = null;
    });

    it('opens its page over the map on one pane, with its state on the trailing edge', () => {
        mockHarness.render(() => expand(SettingsPageSections({ page: root })));
        const security = rows().find(row => row.testID === 'security-door');
        expect(security.valueLabel).toBe('PIN on');
        expect(security.selected).toBeUndefined();
        security.onPress();
        expect(mockNavigate).toHaveBeenCalledWith('SettingsPage', { page: 'Security' });
    });

    it('on the map on one pane, chooses its page with its state on the trailing edge', () => {
        const choose = jest.fn();
        mockPane = { chosen: 'Security', choose, beside: false };
        mockHarness.render(() => expand(SettingsPageSections({ page: root })));
        const security = rows().find(row => row.testID === 'security-door');
        expect(security.valueLabel).toBe('PIN on');
        expect(security.selected).toBeUndefined();
        security.onPress();
        expect(choose).toHaveBeenCalledWith('Security');
        expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('chooses instead beside its page, names only, the shown one filled', () => {
        const choose = jest.fn();
        mockPane = { chosen: 'Security', choose, beside: true };
        mockHarness.render(() => expand(SettingsPageSections({ page: root })));
        const [security, ledger] = rows();
        expect(security.valueLabel).toBeUndefined();
        expect([security.selected, ledger.selected]).toEqual([true, false]);
        ledger.onPress();
        expect(choose).toHaveBeenCalledWith('Ledger');
        expect(mockNavigate).not.toHaveBeenCalled();
    });
});
