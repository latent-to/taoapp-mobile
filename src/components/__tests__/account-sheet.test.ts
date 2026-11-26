/**
 * The Accounts sheet, drawn with its hooks stood in: its search folds into the title row, the
 * line under Portfolio follows the list's scroll, the accounts are one flat list opening on the
 * active one, a row selects its account while its copy and details are buttons of their own,
 * and what it opens (Portfolio, Add account) opens only once the sheet has gone.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
/** Every value a state setter is handed, the ones that change nothing included. */
const mockSetStates: unknown[] = [];
let mockActiveIndex = 0;
const WALLETS = [
    // Full-length, so a caption shortened from one reads differently from it.
    { id: 'a', label: 'Alice', address: '5Alice'.padEnd(48, 'A') },
    { id: 'b', label: 'Bob', address: '5Bob'.padEnd(48, 'B') },
    { id: 'c', label: 'Charlie', address: '5Charlie'.padEnd(48, 'C') },
];
let mockWallets = WALLETS;
const mockCopy = jest.fn(async (_address: string) => undefined);
const mockNavigate = jest.fn();
// The Proxy marks come from the relations store, which is not this unit's.
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (wallet: { id: string }) => `mark of ${wallet.id}`,
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => {
        const [current, set] = mockHarness.useState(value);
        return [
            current,
            (next: unknown) => {
                mockSetStates.push(next);
                set(next);
            },
        ];
    },
    useRef: (value: unknown) => mockHarness.useRef(value),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    ScrollView: 'Scroll',
    View: 'View',
    Text: 'Text',
    TouchableOpacity: 'Button',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/hooks/useCopyValue', () => ({ useCopyValue: () => mockCopy }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        wallets: mockWallets,
        activeWallet: mockWallets[mockActiveIndex],
        isConnected: false,
        switchWallet: jest.fn(),
    }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/navigation/navigationRef', () => ({
    navigationRef: { isReady: () => true, navigate: (...args: unknown[]) => mockNavigate(...args) },
}));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/ui/AccountListDivider', () => ({
    AccountListDivider: 'AccountListDivider',
}));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/ui/AccountBadge', () => ({ AccountBadge: 'Badge' }));
// Drawn as a plain element, so an identicon the sheet drew itself would be seen in its tree.
jest.mock('@/src/components/ui/SubstrateIdenticon', () => ({
    SubstrateIdenticon: 'SubstrateIdenticon',
}));

const { AccountSheet } = require('../AccountSheet') as typeof import('../AccountSheet');
const { DeferredTail, FIRST_SCREEN_ROWS } =
    require('../ui/DeferredTail') as typeof import('../ui/DeferredTail');

function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
}
/** Every element in a tree, those handed down in any prop (an avatar, a badge) included. */
function everyElement(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(everyElement);
    if (!('type' in node && 'props' in node)) return [];
    return [node, ...Object.values(node.props ?? {}).flatMap(everyElement)];
}
const modal = () => mockHarness.output.props;
const header = () => elements(modal().header).filter(node => typeof node.type === 'string');
const listRows = () =>
    elements(modal().children)
        .filter(node => node.type === 'Row')
        .map(node => node.props.label);

/** Measured like the sheet measures itself: the list's viewport, then its content. */
function measure(content: number) {
    modal().onScrollViewLayout(400);
    modal().onContentHeightChange(content);
    mockHarness.render();
}

let visible: boolean;
const mockOnClose = jest.fn(() => {
    visible = false;
});

beforeEach(() => {
    jest.clearAllMocks();
    mockActiveIndex = 0;
    mockWallets = WALLETS;
    visible = true;
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => AccountSheet({ visible, onClose: mockOnClose }));
    modal().onOpen();
    mockHarness.render();
});
afterEach(() => mockHarness.unmount());

describe('the Accounts sheet search', () => {
    it('puts a loupe in the title row only when the list runs past the sheet', () => {
        measure(300);
        expect(modal().titleSearch).toBeUndefined();
        measure(900);
        expect(modal().titleSearch).toMatchObject({
            query: '',
            placeholder: 'Search accounts',
            loupeLabel: 'Search accounts',
            loupeTestID: 'account-sheet-search',
        });
        // The loupe takes nothing from the list, so showing it cannot hide it again.
        mockHarness.render();
        expect(modal().titleSearch).toBeDefined();
    });

    it('draws no search row: Portfolio and the divider under it are the head of the list', () => {
        measure(900);
        expect(header().map(node => node.type)).toEqual(['Row', 'View', 'AccountListDivider']);
        expect(header()[0].props.testID).toBe('account-sheet-portfolio');
        expect(modal().headerGap).toBe(0);
        expect(
            elements([modal().header, modal().children]).filter(node =>
                /Search/.test(String(node.type))
            )
        ).toEqual([]);
    });

    it('keeps Portfolio pinned above the list while the search filters the accounts alone', () => {
        measure(900);
        modal().titleSearch.onQueryChange('bob');
        mockHarness.render();
        expect(modal().titleSearch.query).toBe('bob');
        expect(header()[0].props.testID).toBe('account-sheet-portfolio');
        expect(listRows()).toEqual(['Bob']);
        // Portfolio is never a match: it is not an account.
        modal().titleSearch.onQueryChange('Portfolio');
        mockHarness.render();
        expect(header()[0].props.testID).toBe('account-sheet-portfolio');
        expect(listRows()).toEqual([]);
        expect(
            elements(modal().children).find(
                node => node.type === 'Text' && String(node.props.children).includes('No accounts')
            )
        ).toBeDefined();
        // A query in progress keeps the loupe's search, even on a list that now fits.
        measure(100);
        expect(modal().titleSearch).toBeDefined();
    });

    it('shows the matches from the first one, not from where the active row had scrolled', () => {
        measure(900);
        const scrollTo = jest.fn();
        modal().scrollViewRef.current = { scrollTo };
        modal().titleSearch.onQueryChange('a');
        mockHarness.render();
        expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
        // Same query with a trailing space: nothing new to read, the list stays put.
        scrollTo.mockClear();
        modal().titleSearch.onQueryChange('a ');
        mockHarness.render();
        expect(scrollTo).not.toHaveBeenCalled();
        // Clearing brings the active row back instead of the top.
        modal().titleSearch.onQueryChange('');
        mockHarness.render();
        expect(scrollTo).not.toHaveBeenCalled();
    });
});

describe('the line under Portfolio', () => {
    const line = () => header()[1];
    const scroll = (offsetY: number) => {
        modal().onScrollOffset(offsetY);
        mockHarness.render();
    };

    it('shows at the top, and hides, still in its place, once the list leaves it', () => {
        measure(900);
        expect(line().props.style).toBeFalsy();
        expect(header()[2].type).toBe('AccountListDivider');
        // Less than a point off the top is where iOS can rest a list: still the top.
        scroll(0.4);
        expect(line().props.style).toBeFalsy();
        scroll(1);
        expect(line().props.style).toEqual({ opacity: 0 });
        // Hidden, not removed: the line and its height stay under Portfolio.
        expect(header().map(node => node.type)).toEqual(['Row', 'View', 'AccountListDivider']);
        scroll(0);
        expect(line().props.style).toBeFalsy();
        // Pulled down past the top, iOS reads a negative offset: still the top.
        scroll(-40);
        expect(line().props.style).toBeFalsy();
    });

    it('hides the line by the box around it: the divider itself is left as it is', () => {
        measure(900);
        scroll(40);
        expect(line().props.style).toEqual({ opacity: 0 });
        expect(line().props.children).toEqual(header()[2]);
        expect(header()[2].props).toEqual({});
    });

    it('sets its state only when the list crosses the top, not on every scroll frame', () => {
        measure(900);
        mockSetStates.length = 0;
        for (const offsetY of [4, 12, 30, 200, 90]) modal().onScrollOffset(offsetY);
        expect(mockSetStates).toEqual([true]);
        mockSetStates.length = 0;
        for (const offsetY of [0, -12, -3, 0]) modal().onScrollOffset(offsetY);
        expect(mockSetStates).toEqual([false]);
    });

    it('shows again on every opening, wherever the list was left', () => {
        measure(900);
        scroll(300);
        expect(line().props.style).toEqual({ opacity: 0 });
        modal().onOpen();
        mockHarness.render();
        expect(line().props.style).toBeFalsy();
        // The next scroll still counts from the top.
        scroll(5);
        expect(line().props.style).toEqual({ opacity: 0 });
    });

    it('follows the scrolls the sheet makes itself, as a finger’s', () => {
        measure(900);
        const scrollTo = jest.fn();
        modal().scrollViewRef.current = { scrollTo };
        // Revealing the active account far down the list.
        const active = elements(modal().children).find(
            node => node.type === 'View' && typeof node.props.onLayout === 'function'
        );
        active.props.onLayout({ nativeEvent: { layout: { y: 600 } } });
        mockHarness.render();
        expect(scrollTo).toHaveBeenLastCalledWith({ y: expect.any(Number), animated: false });
        expect(line().props.style).toEqual({ opacity: 0 });
        // A new query reads from the top.
        modal().titleSearch.onQueryChange('b');
        mockHarness.render();
        expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
        expect(line().props.style).toBeFalsy();
    });

    it('stays at the top when the list fits, however far down the active row is', () => {
        mockActiveIndex = 2;
        mockHarness.render();
        measure(300);
        const scrollTo = jest.fn();
        modal().scrollViewRef.current = { scrollTo };
        const active = elements(modal().children).find(
            node => node.type === 'View' && typeof node.props.onLayout === 'function'
        );
        // The third row, 120pt down a list of 300 in a viewport of 400: nowhere to scroll to.
        active.props.onLayout({ nativeEvent: { layout: { y: 120 } } });
        mockHarness.render();
        expect(scrollTo).toHaveBeenCalled();
        expect(line().props.style).toBeFalsy();
    });

    it('takes a scroll asked for before the list was measured again once it is', () => {
        mockActiveIndex = 2;
        mockHarness.render();
        const scrollTo = jest.fn();
        modal().scrollViewRef.current = { scrollTo };
        const active = elements(modal().children).find(
            node => node.type === 'View' && typeof node.props.onLayout === 'function'
        );
        active.props.onLayout({ nativeEvent: { layout: { y: 120 } } });
        mockHarness.render();
        // Unmeasured, the asked offset stands for now.
        expect(line().props.style).toEqual({ opacity: 0 });
        measure(300);
        expect(line().props.style).toBeFalsy();
    });
});

describe('the Accounts sheet list', () => {
    it('orders the accounts by name, whatever order the wallet holds them in', () => {
        mockWallets = [WALLETS[2], WALLETS[0], WALLETS[1]];
        mockHarness.render();
        expect(listRows()).toEqual(['Alice', 'Bob', 'Charlie']);
    });

    // The shared row draws the badge before the address on its caption line
    // (account-list-row-a11y, "draws the badge before the address").
    it('hands each row its account’s badge, its Proxy mark included, and its short address', () => {
        const { truncateAddress } = jest.requireActual('@/src/lib/address-format');
        const badges = elements(modal().children)
            .filter(node => node.type === 'Row')
            .map(node => [node.props.badge?.type, node.props.badge?.props, node.props.caption]);
        expect(badges).toEqual(
            WALLETS.map(wallet => [
                'Badge',
                { wallet, proxyMark: `mark of ${wallet.id}` },
                truncateAddress(wallet.address),
            ])
        );
    });

    it('marks Portfolio with the shared round mark, in the accent', () => {
        const { AccountListMark } = jest.requireActual('../ui/AccountListMark');
        const portfolio = header()[0].props;
        expect(portfolio.avatar.type).toBe(AccountListMark);
        expect(portfolio.avatar.props).toEqual({ glyph: 'portfolio', tone: 'accent' });
    });

    it('draws the accounts flat: the shared row, one divider between rows', () => {
        const drawn = elements(modal().children).filter(
            node => node.type === 'Row' || node.type === 'AccountListDivider'
        );
        expect(drawn.map(node => node.type)).toEqual([
            'Row',
            'AccountListDivider',
            'Row',
            'AccountListDivider',
            'Row',
        ]);
        expect(drawn.every(node => node.props.variant === undefined)).toBe(true);
        // The identicon is the shared row's: each account row is handed the address and no
        // avatar of its own, and the sheet draws no identicon anywhere, in a prop or a child.
        const rows = drawn.filter(node => node.type === 'Row');
        expect(rows.map(node => [node.props.address, node.props.avatar])).toEqual(
            WALLETS.map(wallet => [wallet.address, undefined])
        );
        expect(
            everyElement(mockHarness.output).filter(node => node.type === 'SubstrateIdenticon')
        ).toEqual([]);
    });
});

describe('the Accounts sheet rows', () => {
    const row = (address: string) =>
        elements(modal().children).find(
            node => node.type === 'Row' && node.props.testID === `account-sheet-row-${address}`
        ).props;
    /** The row's own buttons, in the order drawn: each with the icon it wears. */
    const trailingButtons = (address: string) =>
        elements(row(address).trailing)
            .filter(node => node.type === 'Button')
            .map(node => ({
                icon: elements(node.props.children).find(child => child.type === 'Icon')?.props
                    .name,
                label: node.props.accessibilityLabel,
                onPress: node.props.onPress,
            }));

    // An account row selects the account; its details are a button of their own, the (i) iOS
    // stands last on such a row (Wi-Fi), after the copy (2026-10-28).
    it('puts copy first and the details button at the row’s edge', () => {
        for (const wallet of mockWallets) {
            const buttons = trailingButtons(wallet.address);
            expect(buttons.map(({ icon, label }) => [icon, label])).toEqual([
                ['copy', `Copy address of ${wallet.label}`],
                ['account-details', `Account details for ${wallet.label}`],
            ]);
            // The first copies this row's address; selecting is the row's own tap.
            buttons[0].onPress();
            expect(mockCopy).toHaveBeenLastCalledWith(wallet.address);
        }
    });

    it('opens the accounts on the active one: it and a screenful after it come first', () => {
        mockWallets = Array.from({ length: 50 }, (_, at) => ({
            id: `w${String(at).padStart(2, '0')}`,
            label: `Account ${String(at).padStart(2, '0')}`,
            address: `5Account${at}`,
        }));
        /** The rows drawn with the sheet and the rows left to its settled tail. */
        const rows = () => {
            mockHarness.unmount();
            mockHarness = new ReactHookHarness();
            mockHarness.render(() => AccountSheet({ visible: true, onClose: jest.fn() }));
            const isRow = (node: any) =>
                node.type === 'Row' && /^account-sheet-row-/.test(node.props.testID);
            const drawn = elements(mockHarness.output).filter(isRow);
            const deferred = elements(mockHarness.output)
                .filter(node => node.type === DeferredTail)
                .flatMap(node => elements(node.props.children))
                .filter(isRow);
            return { head: drawn.length - deferred.length, tail: deferred.length };
        };
        mockActiveIndex = 0;
        expect(rows()).toEqual({
            head: 1 + FIRST_SCREEN_ROWS,
            tail: 50 - (1 + FIRST_SCREEN_ROWS),
        });
        // No account active in the list: a screenful from its top.
        mockActiveIndex = -1;
        expect(rows()).toEqual({ head: FIRST_SCREEN_ROWS, tail: 50 - FIRST_SCREEN_ROWS });
        mockActiveIndex = 20;
        expect(rows()).toEqual({
            head: 20 + 1 + FIRST_SCREEN_ROWS,
            tail: 50 - (20 + 1 + FIRST_SCREEN_ROWS),
        });
    });
});

describe('the Accounts sheet’s exits', () => {
    const add = () => modal().footer.props.children[0].props;

    it('opens the portfolio from the switcher, once the sheet has gone', () => {
        const portfolio = elements(modal().header).find(
            node => node.props?.testID === 'account-sheet-portfolio'
        ).props;
        expect(portfolio.label).toBe('Portfolio');
        portfolio.onPress();
        expect(mockOnClose).toHaveBeenCalledTimes(1);
        expect(mockNavigate).not.toHaveBeenCalled();
        modal().onCloseComplete();
        expect(mockNavigate).toHaveBeenCalledTimes(1);
        expect(mockNavigate).toHaveBeenCalledWith('Portfolio');
    });

    it('waits until close-complete before opening AddAccount, and consumes intent once', () => {
        add().onPress();
        expect(mockOnClose).toHaveBeenCalledTimes(1);
        expect(mockNavigate).not.toHaveBeenCalled();
        mockHarness.render();
        modal().onCloseComplete();
        expect(mockNavigate).toHaveBeenCalledWith('AddAccount');
        modal().onCloseComplete();
        expect(mockNavigate).toHaveBeenCalledTimes(1);
    });

    it('clears an old outgoing intent when the sheet is reopened', () => {
        add().onPress();
        visible = true;
        mockHarness.render();
        modal().onOpen();
        mockHarness.render();
        modal().onCloseComplete();
        expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('cancel closes only the switcher', () => {
        modal().onClose();
        mockHarness.render();
        modal().onCloseComplete();
        expect(mockNavigate).not.toHaveBeenCalled();
    });
});
