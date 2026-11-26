import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockSnapshot: { sessions: any[] };
const mockStart = jest.fn();
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useEffect: (effect: () => void | (() => void), deps: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
    useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    View: 'View',
    Text: 'Text',
}));
jest.mock('@/src/theme', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/SettingsRow', () => ({ SettingsRow: 'Row' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'Help' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'Load' }));
jest.mock('@/src/components/dapp/DappSiteSheet', () => ({ DappSiteSheet: 'Manage' }));
jest.mock('@/src/components/dapp/DappSiteHeader', () => ({ SiteMark: 'SiteMark' }));
jest.mock('@/src/components/ui/AccountBadge', () => ({ BadgePill: 'Badge' }));
jest.mock('@/src/lib/walletconnect/dapp-wallet-service', () => ({
    readmitDappRequests: () => undefined,
    requestLeftToSheet: () => null,
    getDappWalletState: () => mockSnapshot,
    subscribeDappWallet: jest.fn(),
    startDappWallet: () => mockStart(),
}));
const { SettingsConnectedSitesSection } = require('../SettingsConnectedSitesSection');

function nodes(value: any): any[] {
    if (Array.isArray(value)) return value.flatMap(nodes);
    if (!value || typeof value !== 'object') return [];
    return [value, ...nodes(value.props?.children)];
}
const of = (type: string) => nodes(mockHarness.output).filter(node => node.type === type);
const empty = () => of('Text').some(node => node.props.children === 'No sites connected');
const render = () => mockHarness.render(() => SettingsConnectedSitesSection());
beforeEach(() => {
    mockStart.mockReset();
    mockSnapshot = { sessions: [] };
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

it('distinguishes pending, failed, retried empty and abandoned reads without a connect shortcut', async () => {
    const first = Promise.withResolvers<void>();
    const retry = Promise.withResolvers<void>();
    mockStart.mockReturnValueOnce(first.promise).mockReturnValueOnce(retry.promise);
    render();
    expect(of('Row')).toHaveLength(0);
    expect(empty()).toBe(false);
    expect(of('Load')[0].props.status).toBe('loading');
    first.reject(new Error('client unavailable'));
    await mockHarness.flush();
    expect(empty()).toBe(false);
    expect(of('Load')[0].props.status).toBe('failed');
    of('Load')[0].props.onRetry();
    render();
    expect(mockStart).toHaveBeenCalledTimes(2);
    expect(of('Load')[0].props.status).toBe('loading');
    retry.resolve();
    await mockHarness.flush();
    expect(of('Load')).toHaveLength(0);
    expect(empty()).toBe(true);
    expect(of('Divider')).toHaveLength(0);
    expect(of('Row')).toHaveLength(0);

    mockHarness.unmount();
    mockHarness = new ReactHookHarness();
    const abandoned = Promise.withResolvers<void>();
    mockStart.mockReturnValueOnce(abandoned.promise);
    render();
    mockHarness.unmount();
    abandoned.reject(new Error('late failure'));
    await expect(mockHarness.flush()).resolves.toBeDefined();
});

it('keeps known sessions usable during a failed refresh and preserves verification and management', async () => {
    const pending = Promise.withResolvers<void>();
    mockStart.mockReturnValueOnce(pending.promise);
    mockSnapshot.sessions = [
        {
            topic: 'first',
            peer: { url: 'https://one.example', name: 'One' },
            verify: { validation: 'VALID', origin: 'https://one.example' },
            addresses: ['test-account'],
        },
        {
            topic: 'second',
            peer: { url: 'https://two.example', name: 'Two' },
            verify: { validation: 'UNKNOWN', origin: null },
            addresses: ['test-account', 'other-test-account'],
        },
    ];
    render();
    expect(of('Load')).toHaveLength(0);
    expect(of('Row')).toHaveLength(2);
    expect(of('Divider')).toHaveLength(1);
    expect(of('Row').map(node => node.props.title)).toEqual(['one.example', 'two.example']);
    expect(of('Row')[0].props.help).toBeUndefined();
    expect(of('Row')[1].props.help).toBe('dapp-unverified-site');
    expect(of('Row')[1].props.description).toBe('Address not confirmed · Two');
    // Named as the request's head names it: a confirmed other site wears "Domain verified" and a
    // globe — never its own icon; one not confirmed wears nothing.
    // The site's mark, two lines tall: a globe, since the site is not ours.
    expect(of('Row')[0].props.icon({ size: 0, color: '' }).props.icon).toBeNull();
    // On the right: the badge, if any, over how many accounts the site sees.
    const status = (row: number) => nodes(of('Row')[row].props.badge);
    expect(status(0).find(node => node.type === 'Badge')?.props.label).toBe('Domain verified');
    expect(status(0).some(node => node.props?.children === '1 account')).toBe(true);
    expect(status(1).some(node => node.type === 'Badge')).toBe(false);
    expect(status(1).some(node => node.props?.children === '2 accounts')).toBe(true);
    expect(of('Row')[0].props.accessibilityLabel).toBe(
        'one.example, domain verified. Calls itself One, 1 account, connected'
    );
    // The label says the site whole: the line under it is not said again, only its warning.
    expect(of('Row')[0].props.spokenDescription).toBeNull();
    expect(of('Row')[1].props.spokenDescription).toBe('Address not confirmed');
    pending.reject(new Error('refresh failed'));
    await mockHarness.flush();
    expect(of('Load')[0].props.status).toBe('failed');
    expect(of('Row')).toHaveLength(2);
    expect(empty()).toBe(false);
    of('Row')[1].props.onPress();
    render();
    expect(of('Manage')[0].props.session).toBe(mockSnapshot.sessions[1]);
    of('Manage')[0].props.onClose();
    render();
    expect(of('Manage')).toHaveLength(0);
    expect(mockStart).toHaveBeenCalledTimes(1);
});
