import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
const mockAccount = {
    id: 'alice',
    label: 'Alice',
    source: 'in-app',
    address: '5CP3CtfAcgL82pyioPNP8jWxt6obRVri24CjVWqhTL5rkFrh',
};
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'ScreenWrapper' }));
jest.mock('@/src/components/ui/ScreenFooter', () => ({ ScreenFooter: 'ScreenFooter' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'ScreenHeader' }));
// Android's back, as the pane hears it.
let mockBack: (() => boolean) | null = null;
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    BackHandler: {
        addEventListener: (_event: string, listener: () => boolean) => {
            mockBack = listener;
            return {
                remove: () => {
                    if (mockBack === listener) mockBack = null;
                },
            };
        },
    },
    Text: 'Text',
    View: 'View',
}));
// The polyfill reads native Platform constants this unit's react-native mock does not have.
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
// Copied as every value the app copies; a copy that fails says so.
const mockCopy = jest.fn((_value: string) => Promise.resolve());
jest.mock('@/src/hooks/useCopyValue', () => ({ useCopyValue: () => mockCopy }));
// The account's routes, as its host or the sheet reads them.
let mockReach = 'routes';
jest.mock('@/src/hooks/useSigningRouteReach', () => ({
    useSigningRouteReach: () => mockReach,
}));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/SettingsRow', () => ({
    SettingsRow: 'Row',
    SettingsSection: 'Section',
}));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'Button' }));
jest.mock('@/src/components/proxy/PureMetadataActions', () => ({
    PureMetadataActions: 'MetadataActions',
}));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/ui/SubstrateIdenticon', () => ({
    SubstrateIdenticon: 'Identicon',
    identiconInset: (size: number) => Math.round(size * 0.08),
}));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'Notice' }));
jest.mock('@/src/components/ui/SegmentedControl', () => ({ SegmentedControl: 'Segments' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
// What the menu's read says of a pure's rows: gone, its transfer closed or open, or not known.
let mockHandOverBlock: { gone: boolean; blocks: string[] } | undefined;
const mockHandOverRead = jest.fn();
jest.mock('@/src/hooks/useHandOverBlock', () => ({
    useHandOverBlock: (input: { address: string | null }) => {
        mockHandOverRead(input.address);
        return mockHandOverBlock;
    },
}));
let mockCapabilities: Record<string, boolean> = {
    directProxyFilters: true,
    directSend: true,
    directStake: true,
    directTrade: true,
};
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: mockCapabilities }),
}));
let mockRemovalKind = 'key';
// What the facts read: why its chain step cannot run, by its page's rule, when known.
let mockChainBlocks: string[] | undefined;
let mockChainAnnouncement: unknown;
let mockFactsRead = true;
jest.mock('@/src/hooks/useRemovalFacts', () => ({
    useRemovalFacts: () => ({
        kind: mockRemovalKind,
        network: 'Finney',
        facts: mockFactsRead
            ? {
                  isLastAccount: true,
                  network: 'Finney',
                  ...(mockChainBlocks !== undefined ? { chainBlocks: mockChainBlocks } : {}),
                  ...(mockChainAnnouncement ? { chainAnnouncement: mockChainAnnouncement } : {}),
              }
            : null,
        failed: false,
    }),
}));
jest.mock('@/src/components/ui/KeyboardDoneBar', () => ({
    useFocusAfterMount: () => null,
    useKeyboardDone: () => ({}),
}));
const mockToast = jest.fn();
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));
// The dev accounts' switches: what Disable account writes.
const mockSetDevAccount = jest.fn();
jest.mock('@/src/hooks/useDevAccounts', () => ({
    useDevAccountSwitches: () => ({ enabled: ['alice'], loaded: true, set: mockSetDevAccount }),
}));
// The live list the sheet finds its account in: emptied when it is removed elsewhere.
let mockWalletList: { id: string; label: string; source: string; address: string }[] = [
    mockAccount,
];
let mockActiveWallet: (typeof mockWalletList)[number] = mockAccount;
// The stored rows: a dev account is never stored, so they are the rest of the list, unless a
// test holds them apart from it.
let mockWalletsDurable: typeof mockWalletList | undefined;
const mockRemoveWallet = jest.fn();
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        wallets: mockWalletList,
        walletsDurable:
            mockWalletsDurable ??
            mockWalletList.filter((wallet: { source: string }) => wallet.source !== 'dev'),
        activeWallet: mockActiveWallet,
        isConnected: true,
        removeWallet: mockRemoveWallet,
    }),
}));
// A row that acts through others (a pure, a multisig): what "No access here" is said of.
let mockDescriptor: unknown = null;
jest.mock('@/src/lib/signer-descriptor', () => ({
    ...jest.requireActual('@/src/lib/signer-descriptor'),
    signerDescriptorOf: () => mockDescriptor,
}));
// The network in view, by its genesis: the creation point is the one kept for it.
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => ({ genesisHash: '0xG1' }),
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { AccountActionsSheet } from '../AccountActionsSheet';
import { textStyles, spacing } from '@/src/theme';
import { truncateAddress } from '@/src/lib/address-format';
import { removalWarning } from '@/src/lib/account-actions';

/** The package read, with nothing kept: a pure's rows are drawn, without Export metadata. */
const READ = { pkg: { schema: 1, accounts: {}, networks: {} } as any, failed: false };

function sheet(props: Record<string, unknown> = {}) {
    return () =>
        AccountActionsSheet({
            walletId: mockAccount.id,
            host: 'manage',
            onClose: jest.fn(),
            onLead: jest.fn(),
            recovery: READ,
            ...props,
        } as any);
}

function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    // The sheet's pinned footer is a prop of its own: its buttons are walked too.
    return [node, ...elements(node.props?.children), ...elements(node.props?.footer)];
}
/** The reason lines under the removal's tabs, by their test ids. */
function reasons(): string[] {
    return elements(mockHarness.output)
        .map(node => node.props?.testID)
        .filter(
            (id): id is string =>
                typeof id === 'string' && id.startsWith('account-action-remove-chain-reason')
        );
}
function expectTitle() {
    const modal = mockHarness.output.props;
    expect(modal.subtitle).toBeUndefined();
    const title = modal.title;
    expect(title.props.style.flexDirection).toBe('row');
    const [icon, identity] = title.props.children;
    expect(icon.type).toBe('Identicon');
    expect(icon.props.value).toBe(mockAccount.address);
    expect(identity.type).toBe('View');
    expect(identity.props.style.flexDirection ?? 'column').toBe('column');
    expect(identity.props.style.gap).toBe(spacing.xs);
    const [name, address] = identity.props.children;
    expect(name.props.children).toBe(mockAccount.label);
    expect(name.props.style).toMatchObject(
        textStyles(jest.requireActual('@/src/theme').default).h2
    );
    expect(address.props.children).toBe(truncateAddress(mockAccount.address));
    expect(address.props.numberOfLines).toBe(1);
}

it('keeps the address under the name in the menu and Remove account view', () => {
    mockHarness = new ReactHookHarness();
    mockHarness.render(sheet());
    expectTitle();
    const remove = elements(mockHarness.output).find(
        node => node.props?.testID === 'account-action-remove'
    );
    remove.props.onPress();
    mockHarness.render();
    expect(
        elements(mockHarness.output).some(
            node => node.props?.testID === 'account-action-remove-confirm'
        )
    ).toBe(true);
    expectTitle();
    mockHarness.unmount();
});

it('reviews a pure proxy’s removal from the chain as it, once the sheet has closed', () => {
    mockRemovalKind = 'pure';
    const onReviewAs = jest.fn();
    const onClose = jest.fn();
    mockHarness = new ReactHookHarness();
    mockHarness.render(sheet({ onClose, onLead: onReviewAs }));
    const find = (testID: string) =>
        elements(mockHarness.output).find(node => node.props?.testID === testID);
    find('account-action-remove').props.onPress();
    mockHarness.render();
    const where = elements(mockHarness.output).find(node => node.type === 'Segments');
    // Its tabs name no network.
    expect(where.props.tabs.map((tab: { label: string }) => tab.label)).toEqual([
        'This phone',
        'This phone and chain',
    ]);
    where.props.onValueChange('chain');
    mockHarness.render();
    // Its notice names no network either.
    expect(elements(mockHarness.output).find(node => node.type === 'Notice').props.text).toBe(
        'Removes it from the chain for good. It goes from this phone once that is final.'
    );
    expect(find('account-action-remove-confirm')).toBeUndefined();
    const review = find('account-action-remove-review');
    expect(review.props.label).toBe('Review as Alice');
    review.props.onPress();
    expect(onClose).toHaveBeenCalled();
    expect(onReviewAs).not.toHaveBeenCalled();
    mockHarness.output.props.onCloseComplete();
    expect(onReviewAs).toHaveBeenCalledWith('alice', { kind: 'review', op: 'kill-pure' });
    mockHarness.unmount();
    mockRemovalKind = 'key';
});

it('keeps the chain tab, inactive, for a pure the chain holds nothing for', () => {
    mockRemovalKind = 'pure';
    mockChainBlocks = ['gone'];
    mockHarness = new ReactHookHarness();
    mockHarness.render(sheet());
    const find = (testID: string) =>
        elements(mockHarness.output).find(node => node.props?.testID === testID);
    find('account-action-remove').props.onPress();
    mockHarness.render();
    const where = () => elements(mockHarness.output).find(node => node.type === 'Segments');
    expect(where().props.tabs[1]).toMatchObject({ label: 'This phone and chain', disabled: true });
    // A gone pure's own removal line says why: no second sentence under the tabs.
    expect(reasons()).toEqual([]);
    where().props.onValueChange('chain');
    mockHarness.render();
    // Picked while the read ran, then found gone: the choice stays, its Review closed and said
    // why — never a remove button swapped in under the finger (2026-10-30).
    expect(where().props.activeValue).toBe('chain');
    expect(find('account-action-remove-review').props.disabled).toBe(true);
    expect(find('account-action-remove-confirm')).toBeUndefined();
    expect(
        elements(mockHarness.output).some(
            node => node.props?.text === 'The chain no longer holds any proxy for it.'
        )
    ).toBe(true);
    where().props.onValueChange('phone');
    mockHarness.render();
    expect(find('account-action-remove-confirm')).toBeDefined();
    mockHarness.unmount();
    mockRemovalKind = 'key';
    mockChainBlocks = undefined;
});

it('says why a proxy account’s chain tab is inactive: no key here is its proxy', () => {
    mockRemovalKind = 'proxy';
    mockChainBlocks = ['nothing-to-end'];
    mockHarness = new ReactHookHarness();
    mockHarness.render(sheet());
    const find = (testID: string) =>
        elements(mockHarness.output).find(node => node.props?.testID === testID);
    find('account-action-remove').props.onPress();
    mockHarness.render();
    expect(find('account-action-remove-chain-reason-nothing-to-end').props.children).toBe(
        'No key on this phone is its proxy on the chain.'
    );
    mockHarness.unmount();
    mockRemovalKind = 'key';
    mockChainBlocks = undefined;
});

it('closes the chain tab where its page would refuse it, in the page’s words (Relay)', () => {
    for (const [kind, block, words, topic] of [
        [
            'proxy',
            'last-controller',
            'It would be left with no full-control proxy.',
            'remove-last-controller',
        ],
        ['proxy', 'owner-only', 'Only Alice’s owner can end this proxy.', undefined],
        ['pure', 'balance', 'It still holds TAO.', 'kill-holds-balance'],
    ] as const) {
        mockRemovalKind = kind;
        mockChainBlocks = [block];
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet());
        const find = (testID: string) =>
            elements(mockHarness.output).find(node => node.props?.testID === testID);
        find('account-action-remove').props.onPress();
        mockHarness.render();
        const where = elements(mockHarness.output).find(node => node.type === 'Segments');
        expect(where.props.tabs[1]).toMatchObject({ disabled: true });
        expect(find(`account-action-remove-chain-reason-${block}`).props.children).toBe(words);
        const hint = elements(mockHarness.output).find(node => node.type === 'HelpHint');
        expect(hint?.props.topic).toBe(topic);
        // Picked while it was read, its Review stays closed: no review of a step its page
        // refuses, and no remove button in its place.
        where.props.onValueChange('chain');
        mockHarness.render();
        expect(find('account-action-remove-review').props.disabled).toBe(true);
        expect(find('account-action-remove-confirm')).toBeUndefined();
        mockHarness.unmount();
    }
    mockRemovalKind = 'key';
    mockChainBlocks = undefined;
});

it('says every reason with its page’s way out, which leads there once the sheet has closed', () => {
    mockRemovalKind = 'pure';
    mockChainBlocks = ['balance', 'stake', 'controls'];
    const onWayOut = jest.fn();
    const onClose = jest.fn();
    mockHarness = new ReactHookHarness();
    mockHarness.render(sheet({ onClose, onLead: onWayOut }));
    const find = (testID: string) =>
        elements(mockHarness.output).find(node => node.props?.testID === testID);
    find('account-action-remove').props.onPress();
    mockHarness.render();
    expect(reasons()).toEqual([
        'account-action-remove-chain-reason-balance',
        'account-action-remove-chain-reason-stake',
        'account-action-remove-chain-reason-controls',
    ]);
    expect(
        elements(mockHarness.output)
            .filter(node => node.type === 'HelpHint')
            .map(node => node.props.topic)
    ).toEqual(expect.arrayContaining(['kill-holds-balance', 'kill-holds-stake', 'kill-controls']));
    expect(find('account-action-remove-way-send').props.label).toBe('Send its TAO');
    expect(find('account-action-remove-way-stake').props.label).toBe('Open its stake');
    // A block with no way out of its own on its page has no button here either.
    expect(
        elements(mockHarness.output).filter(node =>
            String(node.props?.testID).startsWith('account-action-remove-way-')
        )
    ).toHaveLength(2);
    // Removing it from this phone alone stays, whatever keeps the chain's step closed.
    expect(find('account-action-remove-confirm')).toBeDefined();
    find('account-action-remove-way-stake').props.onPress();
    expect(onClose).toHaveBeenCalled();
    expect(onWayOut).not.toHaveBeenCalled();
    mockHarness.output.props.onCloseComplete();
    expect(onWayOut).toHaveBeenCalledWith('alice', { kind: 'way-out', way: 'stake' });
    mockHarness.unmount();
    mockRemovalKind = 'key';
    mockChainBlocks = undefined;
});

it('names what clears an open announcement and opens that very item, as its page does', () => {
    mockRemovalKind = 'proxy';
    mockChainBlocks = ['announcing'];
    mockChainAnnouncement = { link: { kind: 'item', key: 'ann:1' }, verb: 'reject' };
    const onWayOut = jest.fn();
    mockHarness = new ReactHookHarness();
    mockHarness.render(sheet({ onLead: onWayOut }));
    const find = (testID: string) =>
        elements(mockHarness.output).find(node => node.props?.testID === testID);
    find('account-action-remove').props.onPress();
    mockHarness.render();
    expect(find('account-action-remove-chain-reason-announcing').props.children).toBe(
        'An announcement through it is still open. Reject it first.'
    );
    expect(find('account-action-remove-way-pending').props.label).toBe('Open announcement');
    find('account-action-remove-way-pending').props.onPress();
    mockHarness.output.props.onCloseComplete();
    expect(onWayOut).toHaveBeenCalledWith('alice', {
        kind: 'way-out',
        way: 'pending',
        key: 'ann:1',
    });
    mockHarness.unmount();
    mockRemovalKind = 'key';
    mockChainBlocks = undefined;
    mockChainAnnouncement = undefined;
});

it('confirms a removal of any kind only once what this phone holds of it is read', () => {
    for (const kind of ['key', 'proxy', 'watched']) {
        mockRemovalKind = kind;
        mockFactsRead = false;
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet());
        const find = (testID: string) =>
            elements(mockHarness.output).find(node => node.props?.testID === testID);
        find('account-action-remove').props.onPress();
        mockHarness.render();
        // Inactive, and said why: the one condition for both.
        expect(find('account-action-remove-confirm').props.disabled).toBe(true);
        expect(
            elements(mockHarness.output).some(
                node => node.props?.children === 'Checking what depends on it…'
            )
        ).toBe(true);
        mockHarness.unmount();
    }
    mockFactsRead = true;
    mockRemovalKind = 'key';
});

it('pins the removal’s buttons under what it says, so nothing read late moves them', () => {
    mockHarness = new ReactHookHarness();
    mockHarness.render(sheet());
    elements(mockHarness.output)
        .find(node => node.props?.testID === 'account-action-remove')
        .props.onPress();
    mockHarness.render();
    const footer = elements(mockHarness.output.props.footer).map(node => node.props?.testID);
    expect(footer).toEqual(
        expect.arrayContaining(['account-action-remove-confirm', 'account-action-remove-cancel'])
    );
    const body = elements(mockHarness.output.props.children).map(node => node.props?.testID);
    expect(body).not.toContain('account-action-remove-confirm');
    mockHarness.unmount();
});

it('keeps the chain tab open where its page signs it, and while that is not known', () => {
    for (const blocks of [[], undefined]) {
        mockRemovalKind = 'proxy';
        mockChainBlocks = blocks;
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet());
        const find = (testID: string) =>
            elements(mockHarness.output).find(node => node.props?.testID === testID);
        find('account-action-remove').props.onPress();
        mockHarness.render();
        const where = elements(mockHarness.output).find(node => node.type === 'Segments');
        expect(where.props.tabs[1].disabled).toBe(false);
        expect(reasons()).toEqual([]);
        mockHarness.unmount();
    }
    mockRemovalKind = 'key';
    mockChainBlocks = undefined;
});

it('hands a pure over as it, once the sheet has closed — and offers no proxy to add', () => {
    for (const [kind, handsOver] of [
        ['key', false],
        ['pure', true],
    ] as const) {
        mockRemovalKind = kind;
        const onReviewAs = jest.fn();
        const onClose = jest.fn();
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet({ onClose, onLead: onReviewAs }));
        const find = (testID: string) =>
            elements(mockHarness.output).find(node => node.props?.testID === testID);
        // Adding a proxy and creating a pure live in Add account alone (2026-10-30).
        for (const gone of ['proxies', 'add-proxy', 'create-pure']) {
            expect(find(`account-action-${gone}`)).toBeUndefined();
        }
        const handOver = find('account-action-hand-over');
        if (!handsOver) expect(handOver).toBeUndefined();
        else {
            handOver.props.onPress();
            expect(onClose).toHaveBeenCalled();
            expect(onReviewAs).not.toHaveBeenCalled();
            mockHarness.output.props.onCloseComplete();
            expect(onReviewAs).toHaveBeenCalledWith('alice', { kind: 'review', op: 'hand-over' });
        }
        mockHarness.unmount();
    }
    mockRemovalKind = 'key';
});

it('closes a gone pure’s Transfer ownership in its page’s words, and opens one it can do', () => {
    mockRemovalKind = 'pure';
    for (const [blocked, closed] of [
        [['no-controller'], true],
        [[], false],
        [undefined, false],
    ] as const) {
        mockHandOverBlock = blocked && { gone: false, blocks: [...blocked] };
        mockHandOverRead.mockClear();
        const onReviewAs = jest.fn();
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet({ onLead: onReviewAs }));
        // Read for the pure whose menu is open.
        expect(mockHandOverRead).toHaveBeenCalledWith(mockAccount.address);
        const row = elements(mockHarness.output).find(
            node => node.props?.testID === 'account-action-hand-over'
        );
        expect(row.props.disabled).toBe(closed);
        expect(row.props.description).toBe(
            closed ? 'It has no full-control proxy to transfer ownership from.' : undefined
        );
        expect(row.props.descriptionIsState ?? false).toBe(closed);
        mockHarness.unmount();
    }
    mockRemovalKind = 'key';
    mockHandOverBlock = undefined;
});

it('reads no hand-over for an account that is no pure', () => {
    mockHandOverRead.mockClear();
    mockHarness = new ReactHookHarness();
    mockHarness.render(sheet());
    expect(mockHandOverRead).toHaveBeenLastCalledWith(null);
    mockHarness.unmount();
});

it('offers no chain step for a key', () => {
    mockHarness = new ReactHookHarness();
    mockHarness.render(sheet());
    elements(mockHarness.output)
        .find(node => node.props?.testID === 'account-action-remove')
        .props.onPress();
    mockHarness.render();
    expect(elements(mockHarness.output).some(node => node.type === 'Segments')).toBe(false);
    mockHarness.unmount();
});

describe('the kind’s own rows', () => {
    const find = (testID: string) =>
        elements(mockHarness.output).find(node => node.props?.testID === testID);
    const ids = () =>
        elements(mockHarness.output)
            .map(node => node.props?.testID)
            .filter(
                (id): id is string => typeof id === 'string' && id.startsWith('account-action-')
            );
    afterEach(() => {
        mockHarness.unmount();
        mockRemovalKind = 'key';
        mockReach = 'routes';
        mockHandOverBlock = undefined;
        mockDescriptor = null;
        mockCapabilities = {
            directProxyFilters: true,
            directSend: true,
            directStake: true,
            directTrade: true,
        };
    });

    it('leads to the page from Manage alone: on its own page it is already open', () => {
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet({ host: 'page' }));
        expect(find('account-action-details')).toBeUndefined();
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet());
        expect(find('account-action-details')).toBeDefined();
    });

    it('waits for the package before a pure’s rows, so none appears under the finger', () => {
        mockRemovalKind = 'pure';
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet({ recovery: { pkg: undefined, failed: false } }));
        expect(find('account-action-withdraw')).toBeUndefined();
        expect(find('account-action-hand-over')).toBeUndefined();
        mockHarness.unmount();
        // Failed: drawn, without Export metadata.
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet({ recovery: { pkg: undefined, failed: true } }));
        expect(ids()).toEqual(
            expect.arrayContaining(['account-action-withdraw', 'account-action-hand-over'])
        );
        expect(find('account-action-export-metadata')).toBeUndefined();
    });

    it('exports a pure’s verified creation point through the system share, once closed', () => {
        mockRemovalKind = 'pure';
        const onLead = jest.fn();
        const meta = {
            address: mockAccount.address,
            spawner: mockAccount.address,
            proxyType: 'Any',
            index: 0,
            height: 12,
            extIndex: 3,
            status: 'verified',
        };
        const pkg = { schema: 1, accounts: {}, networks: { '0xg1': { pureMetas: { a: meta } } } };
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet({ onLead, recovery: { pkg, failed: false } }));
        expect(ids().indexOf('account-action-export-metadata')).toBeGreaterThan(
            ids().indexOf('account-action-withdraw')
        );
        expect(ids().indexOf('account-action-export-metadata')).toBeLessThan(
            ids().indexOf('account-action-hand-over')
        );
        find('account-action-export-metadata').props.onPress();
        expect(onLead).not.toHaveBeenCalled();
        mockHarness.output.props.onCloseComplete();
        expect(onLead).toHaveBeenCalledWith('alice', {
            kind: 'export-metadata',
            metadata: expect.stringContaining('"creationHeight": 12'),
        });
    });

    it('closes what signs as a pure gone from the chain, in its page’s words', () => {
        mockRemovalKind = 'pure';
        mockHandOverBlock = { gone: true, blocks: [] };
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet());
        for (const id of ['account-action-withdraw', 'account-action-hand-over']) {
            expect(find(id).props.disabled).toBe(true);
            expect(find(id).props.description).toBe('The chain no longer holds any proxy for it.');
        }
    });

    it('closes Withdraw where no route reaches it; a read under way or failed stays a choice', () => {
        mockRemovalKind = 'pure';
        mockDescriptor = { kind: 'pure_proxy' };
        for (const [reach, words] of [
            ['none', 'No access here'],
            ['unproven', 'Could not prove access'],
            ['unknown', undefined],
            ['unread', undefined],
        ] as const) {
            mockReach = reach;
            mockHarness = new ReactHookHarness();
            mockHarness.render(sheet());
            expect(find('account-action-withdraw').props.description).toBe(words);
            expect(find('account-action-withdraw').props.disabled).toBe(words !== undefined);
            mockHarness.unmount();
        }
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet());
    });

    it('says why a transfer is closed by the first of its page’s blocks', () => {
        mockRemovalKind = 'pure';
        mockHandOverBlock = { gone: false, blocks: ['not-here', 'announcing'] };
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet());
        expect(find('account-action-hand-over').props.description).toBe(
            'No full-control route reaches it.'
        );
    });

    it('opens a multisig’s new operation in the sheet: Send or Swap as it, Cancel back', () => {
        mockRemovalKind = 'multisig';
        const onLead = jest.fn();
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet({ onLead }));
        expect(ids()).toEqual(
            expect.arrayContaining([
                'account-action-new-operation',
                'account-action-share-setup',
                'account-action-import-setup',
            ])
        );
        find('account-action-new-operation').props.onPress();
        mockHarness.render();
        expect(find('account-action-operation-send')).toBeDefined();
        expect(find('account-action-operation-swap')).toBeDefined();
        elements(mockHarness.output.props.footer)
            .find(node => node.props?.testID === 'account-action-operation-cancel')
            .props.onPress();
        mockHarness.render();
        expect(find('account-action-operation-send')).toBeUndefined();
        find('account-action-new-operation').props.onPress();
        mockHarness.render();
        find('account-action-operation-swap').props.onPress();
        mockHarness.output.props.onCloseComplete();
        expect(onLead).toHaveBeenCalledWith('alice', { kind: 'swap' });
    });

    it('offers no step a network does not carry', () => {
        mockRemovalKind = 'multisig';
        mockCapabilities = { directProxyFilters: true, directSend: false };
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet());
        expect(find('account-action-new-operation').props.description).toBe(
            'Unavailable on this network'
        );
    });

    it('copies the address as the app copies a value, and says a copy that failed', async () => {
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet());
        find('account-action-copy').props.onPress();
        expect(mockCopy).toHaveBeenCalledWith(mockAccount.address);
        mockCopy.mockImplementationOnce(() => Promise.reject(new Error('no clipboard')));
        find('account-action-copy').props.onPress();
        await Promise.resolve();
        await Promise.resolve();
        expect(mockToast).toHaveBeenCalledWith('Failed to copy address', { type: 'error' });
    });
});

describe('the sheet’s close, and where a row leads', () => {
    const find = (testID: string) =>
        elements(mockHarness.output).find(node => node.props?.testID === testID);
    const order: string[] = [];
    const onClose = jest.fn(() => order.push('close'));
    const onLead = jest.fn((_id: string, lead: { kind: string }) => order.push(lead.kind));
    const onClosed = jest.fn(() => order.push('closed'));

    beforeEach(() => {
        order.length = 0;
        jest.clearAllMocks();
        mockWalletList = [mockAccount];
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet({ onClose, onLead, onClosed }));
    });
    afterEach(() => {
        mockHarness.unmount();
        mockWalletList = [mockAccount];
        mockWalletsDurable = undefined;
    });

    it('leads where the last tapped row does, and only once the sheet has gone', () => {
        find('account-action-details').props.onPress();
        find('account-action-rename').props.onPress();
        expect(onClose).toHaveBeenCalledTimes(2);
        expect(onLead).not.toHaveBeenCalled();
        mockHarness.output.props.onCloseComplete();
        // One slot, the last tap's: the host forgets the account, follows the row, then hears
        // that the sheet is gone.
        expect(onLead).toHaveBeenCalledTimes(1);
        expect(onLead).toHaveBeenCalledWith('alice', { kind: 'rename' });
        expect(order).toEqual(['close', 'close', 'close', 'rename', 'closed']);
    });

    it('follows no row after a close from outside, and leaves the host no account', () => {
        mockHarness.output.props.onCloseComplete();
        expect(onLead).not.toHaveBeenCalled();
        expect(order).toEqual(['close', 'closed']);
    });

    it('forgets a row tapped before the sheet opened again', () => {
        find('account-action-rename').props.onPress();
        mockHarness.output.props.onOpen();
        mockHarness.output.props.onCloseComplete();
        expect(onLead).not.toHaveBeenCalled();
    });

    it.each([
        [
            'the account removed elsewhere',
            () => {
                mockWalletsDurable = [mockAccount];
                mockWalletList = [];
                mockHarness.render();
            },
        ],
        [
            'its host letting it go',
            () => mockHarness.render(sheet({ walletId: null, onClose, onLead, onClosed })),
        ],
    ])('keeps the account it was about while it closes, closed by %s', (_cause, close) => {
        expect(mockHarness.output.props.visible).toBe(true);
        close();
        expect(mockHarness.output).not.toBeNull();
        expect(mockHarness.output.props.visible).toBe(false);
        expectTitle();
    });
});

describe('the actions as the page beside Manage accounts’ list', () => {
    const find = (testID: string) =>
        elements(mockHarness.output).find(node => node.props?.testID === testID);
    const header = () => elements(mockHarness.output).find(node => node.type === 'ScreenHeader');
    const onClose = jest.fn();
    const onLead = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();
        mockWalletList = [mockAccount];
        mockHarness = new ReactHookHarness();
        mockHarness.render(sheet({ presentation: 'pane', onClose, onLead }));
    });
    afterEach(() => {
        mockHarness.unmount();
        mockWalletList = [mockAccount];
    });

    it('stands as a page, its title the account, with no sheet around it', () => {
        expect(mockHarness.output.type).toBe('ScreenWrapper');
        // The list's own title beside it: one line, so the two stand level.
        expect(header().props.title).toBe(mockAccount.label);
        expect(header().props.subtitle).toBeUndefined();
        // On its menu there is nowhere to go back to.
        expect(header().props.onBack).toBeUndefined();
    });

    it('leads at once: there is no sheet to close first', () => {
        find('account-action-rename').props.onPress();
        expect(onLead).toHaveBeenCalledWith('alice', { kind: 'rename' });
        expect(onClose).not.toHaveBeenCalled();
    });

    it('steps back to its menu on Android’s back, and lets back through on the menu', () => {
        expect(mockBack).toBeNull();
        find('account-action-remove').props.onPress();
        mockHarness.render();
        expect(header().props.onBack).toBeDefined();
        expect(mockBack!()).toBe(true);
        mockHarness.render();
        expect(header().props.onBack).toBeUndefined();
        expect(mockBack).toBeNull();
    });

    it('draws nothing once the account has gone, so the host shows its empty line', () => {
        mockWalletList = [];
        mockHarness.render();
        expect(mockHarness.output).toBeNull();
    });
});

describe('a dev account, and the stored accounts beside it', () => {
    const mockDevAccount = {
        id: 'dev-alice',
        label: 'Alice',
        source: 'dev',
        address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    };
    const mockOther = { ...mockDevAccount, id: 'kept', label: 'Kept', source: 'imported' };
    const testIDs = () =>
        elements(mockHarness.output)
            .map(node => node.props?.testID)
            .filter((id): id is string => typeof id === 'string');
    const byTestID = (id: string) =>
        elements(mockHarness.output).find(node => node.props?.testID === id);
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));

    function render(walletId = mockDevAccount.id) {
        mockHarness = new ReactHookHarness();
        mockHarness.render(() =>
            AccountActionsSheet({
                walletId,
                host: 'page',
                onClose: jest.fn(),
                onLead: jest.fn(),
                recovery: { pkg: undefined, failed: false },
            })
        );
    }

    beforeEach(() => {
        mockWalletList = [mockOther, mockDevAccount];
        mockActiveWallet = mockOther;
        // No facts read from chain: the sheet falls back to counting the stored accounts itself.
        mockFactsRead = false;
        mockReach = 'none';
        mockCapabilities = { directProxyFilters: true };
        mockSetDevAccount.mockReset().mockResolvedValue(true);
        mockRemoveWallet.mockReset();
    });

    afterEach(() => {
        mockHarness.unmount();
        mockWalletList = [mockAccount];
        mockActiveWallet = mockAccount;
        mockFactsRead = true;
        mockReach = 'routes';
        mockCapabilities = {
            directProxyFilters: true,
            directSend: true,
            directStake: true,
            directTrade: true,
        };
    });

    describe("a dev account's actions sheet", () => {
        it('offers copy and disable — never a switch, rename, the seed phrase or removal', () => {
            render();
            expect(testIDs()).toEqual(['account-action-copy', 'account-action-disable']);
            const disable = byTestID('account-action-disable');
            expect(disable.props.title).toBe('Disable account');
            expect(disable.props.accessibilityLabel).toBe('Disable Alice');
            // Harmless: it reads as any action, not as removal.
            expect(disable.props.tone).toBeUndefined();
        });

        it('switches the account off at once, with no warning and no confirmation', async () => {
            render();
            byTestID('account-action-disable').props.onPress();
            await flush();
            expect(mockSetDevAccount).toHaveBeenCalledWith('alice', false);
            expect(mockRemoveWallet).not.toHaveBeenCalled();
            mockHarness.render();
            expect(elements(mockHarness.output).some(node => node.type === 'Notice')).toBe(false);
            expect(testIDs()).not.toContain('account-action-remove-confirm');
        });

        it('says so when it could not be switched off', async () => {
            mockSetDevAccount.mockResolvedValue(false);
            render();
            byTestID('account-action-disable').props.onPress();
            await flush();
            mockHarness.render();
            const texts = elements(mockHarness.output)
                .filter(node => node.type === 'Text')
                .map(node => node.props.children);
            expect(texts).toContain('Could not save. Try again.');
        });
    });

    describe('removing the one stored account beside dev accounts', () => {
        const warningOnRemove = () => {
            render(mockOther.id);
            byTestID('account-action-remove').props.onPress();
            mockHarness.render();
            return elements(mockHarness.output).find(node => node.type === 'Notice').props.text;
        };

        it('warns that it is the last account: a dev account listed beside it is not stored', () => {
            expect(warningOnRemove()).toBe(removalWarning('imported', true));
        });

        it('does not, with a second stored account beside it', () => {
            mockWalletList = [
                mockOther,
                { ...mockOther, id: 'second', label: 'Second' },
                mockDevAccount,
            ];
            expect(warningOnRemove()).toBe(removalWarning('imported', false));
        });
    });

    describe('the seed phrase row', () => {
        const renderFor = (source: string, onLead = jest.fn(), onClose = jest.fn()) => {
            const account = { ...mockOther, id: `acc-${source}`, label: source, source };
            mockWalletList = [mockOther, account];
            mockHarness = new ReactHookHarness();
            mockHarness.render(() =>
                AccountActionsSheet({
                    walletId: account.id,
                    host: 'manage',
                    onClose,
                    onLead,
                    recovery: { pkg: undefined, failed: false },
                })
            );
            return account;
        };

        it('is offered to an account whose keys live on this device, and to no other', () => {
            for (const source of ['created', 'imported']) {
                renderFor(source);
                expect(testIDs()).toContain('account-action-reveal');
                mockHarness.unmount();
            }
            for (const source of ['ledger', 'viewonly']) {
                renderFor(source);
                expect(testIDs()).not.toContain('account-action-reveal');
                mockHarness.unmount();
            }
        });

        it('leads to the phrase only once the sheet has fully gone', () => {
            const onLead = jest.fn();
            const onClose = jest.fn();
            const account = renderFor('created', onLead, onClose);
            byTestID('account-action-reveal').props.onPress();
            // The sheet is asked to close; the reveal screen waits for it to be gone.
            expect(onClose).toHaveBeenCalled();
            expect(onLead).not.toHaveBeenCalled();
            elements(mockHarness.output)
                .find(node => node.type === 'BottomModal')
                .props.onCloseComplete();
            expect(onLead).toHaveBeenCalledWith(account.id, { kind: 'reveal' });
        });
    });
});
