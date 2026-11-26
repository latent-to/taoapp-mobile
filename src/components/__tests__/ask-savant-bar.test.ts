import * as fs from 'fs';
import * as path from 'path';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

/**
 * Where the Ask Savant bar may live and what it does with what is typed.
 *
 * The bar belongs to the tab bar, not to a page: the bar carries one dock over every tab, and
 * no page draws its own — the chat keeps its own input. That placement is a decision invisible
 * in a review of any one screen, so it is read from the sources themselves. What the bar does —
 * hide where the network has no Savant, go where a command names, put the field away when its
 * tab is left, look a validator up only for the tab and network it was asked on — is drawn
 * through the bar.
 *
 * A typed command goes the way that place's own entry goes there: a More door as the hub
 * opens it, a subnet on its chart unless the command asks for its validators.
 *
 * Whether the folded Savant glyph floats over a page's foot is decided once: the network
 * offers Savant, the bar is on, and it rests folded rather than as a field. Every page's foot
 * room reads that one answer (the swap form's own foot: swap-form.test.ts).
 */
const repositoryRoot = path.join(__dirname, '..', '..', '..');

const read = (relativePath: string) =>
    fs.readFileSync(path.join(repositoryRoot, relativePath), 'utf8');

const sources = (dir: string): string[] =>
    fs.readdirSync(path.join(repositoryRoot, dir), { withFileTypes: true }).flatMap(entry => {
        const relative = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(relative);
        return /\.tsx?$/.test(entry.name) ? [relative] : [];
    });

let mockHarness: ReactHookHarness<any>;
let mockCapabilities: Record<string, boolean> = { mcp: true };
let mockFocused = true;
let mockFieldFocused = true;
let mockScope = 1;
let mockCommand: unknown = null;
let mockFiatCode = 'usd';
let mockBarOn = true;
/** How the bar rests: folded to its glyph, or open as a field. */
let mockStyle: 'icon' | 'field' = 'icon';
const mockSubnets = [{ netuid: 64, subnet_name: 'Chutes' }];
const mockOrder: string[] = [];
const mockNavigation = {
    navigate: jest.fn(),
    isFocused: () => mockFocused,
    addListener: jest.fn(() => () => undefined),
};
const mockSetFiatCode = jest.fn(async (_code: string) => true);
const mockShowToast = jest.fn((_text: string, _options?: object) => 7);
const mockHideToast = jest.fn();
const mockShowHelp = jest.fn((topic: string) => mockOrder.push(`help:${topic}`));
const mockSetPendingSavantVisit = jest.fn();
const mockResolveSavantCommand = jest.fn((_question: string, _catalog: unknown) => mockCommand);
const mockIdentities = jest.fn();
const mockRoot = jest.fn();

jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble()
);
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
}));
jest.mock('react-native', () => ({
    ScrollView: 'ScrollView',
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TextInput: 'TextInput',
    TouchableOpacity: 'TouchableOpacity',
    View: 'View',
}));
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: 'Animated' } }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }));
jest.mock('@/src/theme', () => ({
    chromeLabelProps: {},
    commandDress: () => ({ fill: {}, label: {} }),
    componentSizes: { touchTarget: 44, savantDisc: 40, sheet: { heightShare: 0.85 } },
    appLayout: { screenPadding: 12 },
    spacing: { xs: 4, sm: 8 },
    useTheme: () => ({ colors: { accent: {} } }),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ address: null }) }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ screenPadding: 12 }) }));
jest.mock('@/src/lib/preference-store', () => ({
    usePreference: (store: { name: string }) => (store.name === 'style' ? mockStyle : mockBarOn),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: mockCapabilities, generation: 1 }),
}));
jest.mock('@/src/lib/ask-savant', () => ({
    askSavantBarStore: { name: 'bar' },
    askSavantStyleStore: { name: 'style' },
    askSavantPlaceholder: () => 'Ask Savant',
    askSavantSuggestions: () => [{ label: 'What is TAO?' }, { label: 'What is a subnet?' }],
    askSavantSuggestionQuestion: (suggestion: { label: string }) => suggestion.label,
    setPendingSavantVisit: (...args: unknown[]) => mockSetPendingSavantVisit(...args),
}));
jest.mock('@/src/components/savant/AskSavantField', () => ({ AskSavantField: 'Field' }));
jest.mock('@/src/components/savant/AskSavantSuggestions', () => ({
    AskSavantSuggestions: 'Suggestions',
}));
jest.mock('@/src/components/docked-row', () => ({ DOCK_ROW_STEP: { above: 8, below: 4 } }));
jest.mock('@/src/components/DockedField', () => ({
    DockedFieldGap: 'Gap',
    DockedFieldScrim: 'Scrim',
    DockedFieldSeam: 'Seam',
    dockedFieldStyles: () => ({}),
    useDockedKeyboardLift: () => ({
        isFieldFocused: mockFieldFocused,
        liftStyle: null,
        settle: () => undefined,
        onFocus: () => undefined,
        onBlur: () => undefined,
    }),
}));
jest.mock('@/src/contexts/action-modals', () => ({
    useActionModals: () => ({ openSwap: jest.fn() }),
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({ subnetScreenerData: mockSubnets }),
}));
jest.mock('@/src/settings/SettingsPageSections', () => ({ useSettingsContext: () => ({}) }));
jest.mock('@/src/lib/savant-commands', () => ({
    ...jest.requireActual('@/src/lib/savant-commands'),
    resolveSavantCommand: (question: string, catalog: unknown) =>
        mockResolveSavantCommand(question, catalog),
}));
jest.mock('@/src/components/savant/savant-command-catalog', () => ({
    savantCommandCatalog: () => ({}),
}));
jest.mock('@/src/contexts/HelpContext', () => ({ useHelp: () => ({ showHelp: mockShowHelp }) }));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({ code: mockFiatCode, setCode: mockSetFiatCode }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({
    useToast: () => ({ showToast: mockShowToast, hideToast: mockHideToast }),
}));
jest.mock('@/src/lib/validators-data', () => ({
    loadValidatorIdentities: () => mockIdentities(),
    loadRootMetagraph: () => mockRoot(),
}));
jest.mock('@/src/lib/validator-lists', () => ({
    findValidatorByName: (identities: { name: string }[], name: string) =>
        identities.find(identity => identity.name === name) ?? null,
    knownValidator: () => null,
}));
jest.mock('@/src/lib/subtensor-ws-client', () => ({ isValidSubstrateAddress: () => true }));
jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: () => ({ scope: mockScope }),
    isNetworkCacheScopeActive: (scope: { scope: number }) => scope.scope === mockScope,
}));

const { AskSavantBar, useSavantFootClearance, useSavantFootPadding } =
    require('../AskSavantBar') as typeof import('../AskSavantBar');

function find(node: any, type: string): any {
    if (!node || typeof node !== 'object') return undefined;
    if (Array.isArray(node)) return node.map(child => find(child, type)).find(Boolean);
    if (node.type === type) return node.props;
    return find(node.props?.children, type);
}
const field = () => find(mockHarness.output, 'Field');
const submit = (text: string) => field().onSend(text);
const showCommands = () => find(mockHarness.output, 'Suggestions').onShowCommands();
function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (cause: Error) => void;
    const promise = new Promise<T>((yes, no) => {
        resolve = yes;
        reject = no;
    });
    return { promise, resolve, reject };
}
function render(tab = 'Wallet') {
    mockHarness.render(() => AskSavantBar({ screen: 'wallet', tab, tabBarHeight: 83 }));
    field().inputRef.current = { blur: () => mockOrder.push('blur') };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockCapabilities = { mcp: true };
    mockFocused = true;
    mockFieldFocused = true;
    mockScope = 1;
    mockCommand = null;
    mockFiatCode = 'usd';
    mockBarOn = true;
    mockStyle = 'icon';
    mockOrder.length = 0;
    mockSetFiatCode.mockResolvedValue(true);
    mockHarness = new ReactHookHarness();
    render();
});
afterEach(() => {
    mockHarness.unmount();
    jest.useRealTimers();
});

describe('the Ask Savant bar', () => {
    it('hides itself on networks without Savant', () => {
        expect(mockHarness.output).not.toBeNull();
        mockCapabilities = { mcp: false };
        mockHarness.render();
        expect(mockHarness.output).toBeNull();
    });

    it('is the shared question field', () => {
        expect(field()).toBeDefined();
        expect(field().testID).toBe('AskSavantInput');
    });

    it('rides on the tab bar, and no page draws its own', () => {
        const drawing = ['src/screens', 'src/backendless', 'src/components', 'src/navigation']
            .flatMap(sources)
            .filter(file => read(file).includes('<AskSavantBar'));
        expect(drawing).toEqual(['src/navigation/SavantDock.tsx']);
    });

    it('puts the field away out of sight with the bar, keeping the component', () => {
        mockOrder.length = 0;
        mockHarness.render(() =>
            AskSavantBar({ screen: 'wallet', tab: 'Wallet', tabBarHeight: 83, hidden: true })
        );
        expect(mockOrder).toEqual(['blur']);
        expect(field()).toBeDefined();
    });

    it('puts the field away when its tab is left', () => {
        mockOrder.length = 0;
        render('Swap');
        expect(mockOrder).toEqual(['blur']);
    });

    it('opens a named tab as a tap on it does, keeping what the tab holds', () => {
        mockCommand = { kind: 'tab', tab: 'Swap' };
        submit('swap');
        expect(mockNavigation.navigate.mock.calls).toEqual([
            ['Main', { screen: 'Swap', merge: true }],
        ]);
        expect(mockSetPendingSavantVisit).not.toHaveBeenCalled();
    });

    it('changes the currency as its Settings row does, and says so either way', async () => {
        mockCommand = { kind: 'currency', code: 'eur' };
        submit('euro');
        await mockHarness.flush();
        expect(mockSetFiatCode).toHaveBeenCalledWith('eur');
        expect(mockShowToast).toHaveBeenLastCalledWith('Currency set to Euro (EUR)');

        mockSetFiatCode.mockResolvedValueOnce(false);
        submit('euro');
        await mockHarness.flush();
        expect(mockShowToast).toHaveBeenLastCalledWith('Setting not saved', { type: 'error' });

        // Already the currency: said, and nothing is written.
        mockFiatCode = 'eur';
        mockHarness.render();
        mockSetFiatCode.mockClear();
        submit('euro');
        expect(mockSetFiatCode).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenLastCalledWith('Currency set to Euro (EUR)');
    });

    describe('a validator asked for by name', () => {
        const validator = { name: 'Opentensor', hotkey: 'validator-hotkey' };
        let identities: ReturnType<typeof deferred<{ name: string }[]>>;

        beforeEach(() => {
            identities = deferred();
            mockIdentities.mockReturnValue(identities.promise);
            mockRoot.mockResolvedValue([]);
            mockCommand = { kind: 'validator', name: 'Opentensor' };
        });

        it('opens it once the directory names it', async () => {
            submit('open Opentensor');
            identities.resolve([validator]);
            await mockHarness.flush();
            expect(mockNavigation.navigate.mock.calls).toEqual([['ValidatorDetail', validator]]);
        });

        it('asks Savant, as typed, when the directory cannot be read', async () => {
            submit('open Opentensor');
            identities.reject(new Error('offline'));
            await mockHarness.flush();
            expect(mockSetPendingSavantVisit).toHaveBeenCalledWith(
                expect.objectContaining({ query: 'open Opentensor' }),
                1
            );
            expect(mockNavigation.navigate.mock.calls).toEqual([['SavantChat']]);
        });

        it.each([
            ['another network is in view', () => (mockScope = 2)],
            ['the screen it was asked on is left', () => (mockFocused = false)],
            ['the tab it was asked on is left', () => render('Swap')],
            ['something else was sent meanwhile', () => ((mockCommand = null), submit(''))],
            ['the list of commands was opened meanwhile', () => showCommands()],
        ])('opens nothing when the answer comes after %s', async (_case, supersede) => {
            submit('open Opentensor');
            supersede();
            mockNavigation.navigate.mockClear();
            mockSetPendingSavantVisit.mockClear();
            identities.resolve([validator]);
            await mockHarness.flush();
            expect(mockNavigation.navigate).not.toHaveBeenCalled();
            expect(mockSetPendingSavantVisit).not.toHaveBeenCalled();
        });

        it('says it is looking only once the directory is slow, and takes that down when answered', async () => {
            jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
            submit('open Opentensor');
            jest.advanceTimersByTime(249);
            expect(mockShowToast).not.toHaveBeenCalled();
            jest.advanceTimersByTime(1);
            expect(mockShowToast).toHaveBeenCalledWith('Finding Opentensor…', {
                type: 'info',
                loading: true,
            });
            mockFocused = false;
            identities.resolve([validator]);
            await mockHarness.flush();
            // Abandoned, the lookup still takes its word down.
            expect(mockHideToast).toHaveBeenCalledWith(7);
        });

        it.each([
            ['a new submit', () => ((mockCommand = null), submit('what is a subnet?'))],
            ['the list of commands', () => showCommands()],
            ['the bar leaving', () => mockHarness.unmount()],
        ])(
            'lets %s take the lookup word down, or keep it from coming',
            async (_case, supersede) => {
                jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
                submit('open Opentensor');
                supersede();
                jest.advanceTimersByTime(1_000);
                expect(mockShowToast).not.toHaveBeenCalled();

                mockHarness = new ReactHookHarness();
                render();
                mockCommand = { kind: 'validator', name: 'Opentensor' };
                submit('open Opentensor');
                jest.advanceTimersByTime(250);
                expect(mockShowToast).toHaveBeenCalledTimes(1);
                supersede();
                expect(mockHideToast).toHaveBeenCalledWith(7);
            }
        );
    });

    it('shows the list of commands for "/", before anything is resolved or asked', () => {
        submit('/');
        expect(mockShowHelp.mock.calls).toEqual([['savant-commands']]);
        expect(mockResolveSavantCommand).not.toHaveBeenCalled();
        expect(mockSetPendingSavantVisit).not.toHaveBeenCalled();
        expect(mockNavigation.navigate).not.toHaveBeenCalled();
    });

    it('opens the list from a (?) after the chips, with the keyboard put away first', () => {
        showCommands();
        expect(mockOrder).toEqual(['blur', 'help:savant-commands']);

        // The (?) is last in the row of chips, inside the scroll they are in.
        const { AskSavantSuggestions } = jest.requireActual(
            '@/src/components/savant/AskSavantSuggestions'
        ) as typeof import('@/src/components/savant/AskSavantSuggestions');
        const row = AskSavantSuggestions({
            screen: 'wallet',
            subnet: null,
            onAsk: jest.fn(),
            onOpenSavant: jest.fn(),
            onShowCommands: showCommands,
        });
        const chips = (row.props.children as any[]).flat(2).filter(Boolean);
        expect(chips.length).toBeGreaterThan(2);
        expect(chips.at(-1).props.testID).toBe('help-hint-savant-commands');
        expect(chips.slice(0, -1).map((chip: any) => chip.props.testID)).not.toContain(
            'help-hint-savant-commands'
        );
    });
});

describe('a command typed in the Ask Savant bar', () => {
    /** Types a line the commands resolve to `command`, and sends it. */
    function send(command: unknown) {
        mockCommand = command;
        field().onSend('typed');
    }

    beforeEach(() => {
        // The bar resting open as a field, not focused.
        mockStyle = 'field';
        mockFieldFocused = false;
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        render();
    });

    // The hub's doors are held to the same routes (more-screen, "opens each door on the route
    // its row in the More tree names").
    it('opens a More door exactly as the hub opens it', () => {
        for (const [target, call] of [
            [
                { kind: 'more', route: 'Settings' },
                ['Main', { screen: 'More', params: { screen: 'Settings', initial: false } }],
            ],
            [
                { kind: 'group', group: 'root' },
                [
                    'Main',
                    {
                        screen: 'More',
                        params: { screen: 'MoreGroup', params: { group: 'root' }, initial: false },
                    },
                ],
            ],
            [
                { kind: 'root', route: 'SettingsPage', params: { page: 'Ledger' } },
                ['SettingsPage', { page: 'Ledger' }],
            ],
            [{ kind: 'root', route: 'Pending' }, ['Pending']],
        ] as const) {
            mockNavigation.navigate.mockClear();
            send({ kind: 'more', target });
            expect(mockNavigation.navigate.mock.calls).toEqual([call]);
        }
    });

    it('opens a subnet on its validators only when the command asks for them', () => {
        send({ kind: 'subnet', netuid: 64, validators: true });
        send({ kind: 'subnet', netuid: 64, validators: false });
        expect(mockNavigation.navigate.mock.calls).toEqual([
            ['SubnetDetail', { subnetData: mockSubnets[0], initialTab: 'validators' }],
            ['SubnetDetail', { subnetData: mockSubnets[0], initialTab: undefined }],
        ]);
    });
});

describe('the room a page leaves Savant floating over its foot', () => {
    it('is a gutter above the reach of the folded glyph or the open field, while Savant shows', () => {
        // Folded: the 40 pt disc centred in its 44 pt touch target reaches 42 pt above the bar.
        expect(useSavantFootClearance()).toBe(12 + 42);
        // Open: the field, a touch target tall, on the row's 4 pt step.
        mockStyle = 'field';
        expect(useSavantFootClearance()).toBe(12 + 4 + 44);
        for (const change of [
            () => (mockBarOn = false),
            () => (mockCapabilities = { mcp: false }),
        ]) {
            mockCapabilities = { mcp: true };
            mockBarOn = true;
            change();
            expect(useSavantFootClearance()).toBe(12);
        }
    });

    it("keeps a page's own foot when it is longer, or when the bar and the dock stepped aside", () => {
        expect(useSavantFootPadding(24)).toBe(12 + 42);
        expect(useSavantFootPadding(80)).toBe(80);
        // The sideways subnet table: no dock floats over it.
        expect(useSavantFootPadding(24, false)).toBe(24);
    });

    it('floats open as it does folded, clear everywhere but the field', () => {
        mockStyle = 'field';
        mockFieldFocused = false;
        render();
        const row = find(mockHarness.output, 'Animated');
        expect(row.pointerEvents).toBe('box-none');
    });

    it('takes the touch on the ground it wears while the field is open over the keyboard', () => {
        // The ground hides the page under it: a tap beside the field must not reach a row there.
        for (const style of ['field', 'icon'] as const) {
            mockStyle = style;
            mockFieldFocused = true;
            render();
            expect(find(mockHarness.output, 'Animated').pointerEvents).toBe('auto');
            mockFieldFocused = false;
            render();
            expect(find(mockHarness.output, 'Animated').pointerEvents).toBe('box-none');
        }
    });
});
