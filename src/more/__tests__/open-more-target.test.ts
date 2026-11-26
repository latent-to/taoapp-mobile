import { openMoreTarget } from '@/src/more/open';

const navigate = jest.fn();
const navigation = { navigate } as unknown as Parameters<typeof openMoreTarget>[0];

describe('opening a More door', () => {
    afterEach(() => navigate.mockClear());

    it('opens Settings in the tab, over the hub, from anywhere', () => {
        openMoreTarget(navigation, { kind: 'more', route: 'Settings' });
        expect(navigate).toHaveBeenCalledWith('Main', {
            screen: 'More',
            params: { screen: 'Settings', initial: false },
        });
    });

    it('opens a group of doors in the tab, over the hub', () => {
        openMoreTarget(navigation, { kind: 'group', group: 'root' });
        expect(navigate).toHaveBeenCalledWith('Main', {
            screen: 'More',
            params: { screen: 'MoreGroup', params: { group: 'root' }, initial: false },
        });
    });

    it('opens a root door with its params, or without', () => {
        openMoreTarget(navigation, { kind: 'root', route: 'Accounts' });
        openMoreTarget(navigation, {
            kind: 'root',
            route: 'SettingsPage',
            params: { page: 'Ledger' },
        });
        openMoreTarget(navigation, {
            kind: 'root',
            route: 'IdentityEdit',
            params: { target: 'coldkey' },
        });
        expect(navigate.mock.calls).toEqual([
            ['Accounts'],
            ['SettingsPage', { page: 'Ledger' }],
            ['IdentityEdit', { target: 'coldkey' }],
        ]);
    });
});
