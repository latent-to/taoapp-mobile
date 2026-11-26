/**
 * Creating an account derives the phrase in place: a curve change keeps the words the user is
 * reading and moves only the address, a length change draws new words, and of two derives in
 * flight only the newest writes what is shown. The phrase stands beside the choices that shape
 * it, explained by its (?), and can be redrawn or copied there.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { helpTopics } from '@/src/lib/help-topics';
import { appLayout } from '@/src/theme';
import { DEFAULT_MNEMONIC_WORD_COUNT, DEFAULT_WALLET_CRYPTO_TYPE } from '@/src/types/wallet';

let mockHarness: ReactHookHarness<any>;
type Preview = { id: string; mnemonic: string; address: string };
type Pending = { resolve: (value: Preview) => void; reject: (cause: Error) => void };
const mockRuns: Pending[] = [];
let mockLabelsOnDevice: string[] = [];
const mockCopySecret = jest.fn(async (_secret: string) => true);
const mockClipboardWarning = jest.fn();
const mockShowToast = jest.fn();
const mockGenerateWalletPreview = jest.fn(
    (_curve: string, _count: number, _reuse?: string) =>
        new Promise<Preview>((resolve, reject) => mockRuns.push({ resolve, reject }))
);

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    ActivityIndicator: 'Spinner',
    ScrollView: 'Scroll',
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('@/src/components/ui/KeyboardOffsetFrame', () => ({ KeyboardOffsetFrame: 'Frame' }));
jest.mock('@/src/components/ui/account-form-styles', () => ({ accountFormStyles: () => ({}) }));
jest.mock('@/src/components/ui/ScreenFooter', () => ({ ScreenFooter: 'Footer' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/SeedWordGrid', () => ({ SeedWordGrid: 'SeedWords' }));
jest.mock('@/src/components/ui/ChoiceField', () => ({ ChoiceField: 'Choice' }));
jest.mock('@/src/components/ui/FieldLabel', () => ({ FieldLabel: 'FieldLabel' }));
jest.mock('@/src/components/ui/AddressCard', () => ({ AddressCard: 'AddressCard' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/lib/screenshot-protection', () => ({ useScreenshotProtection: jest.fn() }));
jest.mock('@/src/lib/secret-clipboard', () => ({
    copySecretToClipboard: (secret: string) => mockCopySecret(secret),
    showSecretClipboardWarning: (kind: string) => mockClipboardWarning(kind),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        labelsOnDevice: mockLabelsOnDevice,
        generateWalletPreview: mockGenerateWalletPreview,
        finalizeWalletCreation: jest.fn(),
    }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({
    useToast: () => ({ showToast: mockShowToast }),
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: { text: {} } }),
}));
/** Off, every style sheet is empty; on, the app's own palette and layout build it. */
let mockAppStyles = false;
jest.mock('@/src/theme/styles-cache', () => ({
    memoStyles: (factory: (...args: object[]) => unknown) => () => {
        if (!mockAppStyles) return {};
        const theme = jest.requireActual('@/src/theme');
        return factory(theme.default, theme.appLayout);
    },
}));

const { CreateAccountScreen } =
    require('../onboarding/CreateAccountScreen') as typeof import('../onboarding/CreateAccountScreen');

const phrase = (word: string) => Array.from({ length: 12 }, () => word).join(' ');
const FIRST = phrase('first');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const nodes = () => walk(mockHarness.output);
const choice = (label: string) =>
    nodes().find(node => node.type === 'Choice' && node.props.label === label).props;
const shown = () => ({
    words: nodes()
        .find(node => node.type === 'SeedWords')
        .props.words.join(' '),
    address: nodes().find(node => node.type === 'AddressCard').props.address,
    busy: nodes().find(node => node.type === 'AddressCard').props.loading,
});
const lastArgs = () => mockGenerateWalletPreview.mock.calls.at(-1);

async function answer(run: number, preview: Preview) {
    mockRuns[run].resolve(preview);
    await mockHarness.flush();
}

async function openScreen() {
    mockRuns.length = 0;
    mockGenerateWalletPreview.mockClear();
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => CreateAccountScreen({ navigation: {} as any }));
    await mockHarness.flush();
    await answer(0, { id: 'p0', mnemonic: FIRST, address: 'address-0' });
}

beforeEach(async () => {
    mockAppStyles = false;
    mockLabelsOnDevice = [];
    mockCopySecret.mockClear();
    mockClipboardWarning.mockClear();
    mockShowToast.mockClear();
    await openScreen();
});
afterEach(() => mockHarness.unmount());

describe('deriving the phrase on the create screen', () => {
    it('keeps the words on a curve change and draws new ones on a length change', async () => {
        expect(mockGenerateWalletPreview.mock.calls[0]).toEqual([
            DEFAULT_WALLET_CRYPTO_TYPE,
            DEFAULT_MNEMONIC_WORD_COUNT,
            undefined,
        ]);
        expect(shown()).toEqual({ words: FIRST, address: 'address-0', busy: false });

        choice('Key type').onChange('ed25519');
        expect(lastArgs()).toEqual(['ed25519', DEFAULT_MNEMONIC_WORD_COUNT, FIRST]);
        await answer(1, { id: 'p1', mnemonic: FIRST, address: 'address-1' });
        expect(shown()).toEqual({ words: FIRST, address: 'address-1', busy: false });

        choice('Seed phrase length').onChange(24);
        expect(lastArgs()).toEqual(['ed25519', 24, undefined]);
        await answer(2, { id: 'p2', mnemonic: phrase('longer'), address: 'address-2' });
        expect(shown()).toEqual({ words: phrase('longer'), address: 'address-2', busy: false });
    });

    it('takes the other control’s newest choice, not the one its render held', async () => {
        // Two taps before a render: the length change still derives with the new curve.
        const lengthField = choice('Seed phrase length');
        choice('Key type').onChange('ed25519');
        lengthField.onChange(24);
        expect(lastArgs()).toEqual(['ed25519', 24, undefined]);
    });

    it('lets only the newest derive write the phrase and the address it produced', async () => {
        choice('Key type').onChange('ed25519');
        choice('Seed phrase length').onChange(24);
        await answer(2, { id: 'p2', mnemonic: phrase('newest'), address: 'address-2' });
        expect(shown()).toEqual({ words: phrase('newest'), address: 'address-2', busy: false });

        await answer(1, { id: 'p1', mnemonic: FIRST, address: 'address-1' });
        expect(shown()).toEqual({ words: phrase('newest'), address: 'address-2', busy: false });
    });

    it('stays busy for the newest derive when an older one ends first, and ignores its failure', async () => {
        choice('Key type').onChange('ed25519');
        choice('Seed phrase length').onChange(24);
        mockRuns[1].reject(new Error('stale run'));
        await mockHarness.flush();
        expect(shown().busy).toBe(true);
        expect(nodes().some(node => node.props?.accessibilityRole === 'alert')).toBe(false);
        await answer(2, { id: 'p2', mnemonic: phrase('newest'), address: 'address-2' });
        expect(shown().busy).toBe(false);
    });
});

const control = (label: string) =>
    nodes().find(node => node.props?.accessibilityLabel === label && node.type !== 'Input')?.props;
const primary = () => nodes().find(node => node.props?.testID === 'create-account-primary').props;
const header = () => nodes().find(node => node.type === 'Header').props;
const texts = () =>
    nodes()
        .filter(node => node.type === 'Text')
        .flatMap(node => [node.props.children].flat())
        .filter((child): child is string => typeof child === 'string');

describe('the phrase on the create screen', () => {
    it('shows the phrase beside the choices that shape it, not on a later screen', async () => {
        // One stage holds the curve, the length and the words they produced.
        expect(choice('Key type')).toBeDefined();
        expect(choice('Seed phrase length')).toBeDefined();
        expect(shown().words).toBe(FIRST);

        // The only step after it is the check, which asks for words and no longer shows them.
        primary().onPress();
        await mockHarness.flush();
        expect(header().title).toBe('Check the phrase');
        expect(nodes().some(node => node.type === 'SeedWords')).toBe(false);
        expect(nodes().some(node => node.type === 'Choice')).toBe(false);
        expect(
            nodes().filter(
                node => node.type === 'FieldLabel' && /^Word \d+$/.test(node.props.title)
            )
        ).toHaveLength(3);

        // Back from the check is the same phrase, not a new one.
        header().onBack();
        await mockHarness.flush();
        expect(shown().words).toBe(FIRST);
        expect(mockGenerateWalletPreview).toHaveBeenCalledTimes(1);
    });

    it('explains the phrase through a hint instead of a paragraph', () => {
        // The caption over the words carries the (?), and the topic it opens exists.
        const field = nodes().find(
            node =>
                node.type === 'View' &&
                [node.props.children].flat().some((child: any) => child?.type === 'SeedWords')
        );
        const caption = [field.props.children]
            .flat()
            .find((child: any) => child?.type === 'FieldLabel');
        expect(caption.props).toEqual({ title: 'Seed phrase', help: 'seed-phrase' });
        expect(helpTopics['seed-phrase'].body.length).toBeGreaterThan(0);
        // A single line of guidance may stand on the screen (AGENTS.md); a paragraph — one
        // sentence running on into another — belongs in the topic behind the (?).
        expect(texts().length).toBeGreaterThan(0);
        for (const text of texts()) expect(text).not.toMatch(/[.!?]["”’)]*\s+\S/);
    });

    it('redraws the phrase with the current choices and new words', async () => {
        choice('Key type').onChange('ed25519');
        await answer(1, { id: 'p1', mnemonic: FIRST, address: 'address-1' });

        control('Regenerate seed phrase')!.onPress();
        expect(lastArgs()).toEqual(['ed25519', DEFAULT_MNEMONIC_WORD_COUNT, undefined]);
        await answer(2, { id: 'p2', mnemonic: phrase('fresh'), address: 'address-2' });
        expect(shown()).toEqual({ words: phrase('fresh'), address: 'address-2', busy: false });
    });

    it('copies the phrase it shows, then warns about the clipboard', async () => {
        control('Copy seed phrase')!.onPress();
        expect(mockCopySecret).toHaveBeenCalledWith(FIRST);
        await mockHarness.flush();
        expect(mockClipboardWarning).toHaveBeenCalledWith('phrase');
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('says so when the phrase could not be copied, and warns about nothing', async () => {
        mockCopySecret.mockResolvedValueOnce(false);
        control('Copy seed phrase')!.onPress();
        await mockHarness.flush();
        expect(mockShowToast).toHaveBeenCalledWith('Failed to copy', { type: 'error' });
        expect(mockClipboardWarning).not.toHaveBeenCalled();
    });
});

describe('the name a new account is offered', () => {
    it('counts every account on the phone, whatever their names', async () => {
        mockHarness.unmount();
        mockLabelsOnDevice = ['Robin', 'Account 2', 'PP check'];
        await openScreen();
        const name = nodes().find(
            node => node.type === 'Input' && node.props.accessibilityLabel === 'Account name'
        );
        expect(name.props.value).toBe('Account 4');
    });
});

describe('the create screen’s frame', () => {
    it('stands its page on the gutter of its own frame', async () => {
        mockAppStyles = true;
        await openScreen();
        const page = nodes().find(node => node.type === 'Scroll').props;
        // Drawn under the setup navigator, which hands it no gutter.
        expect(Object.assign({}, ...[page.contentContainerStyle].flat(Infinity)).padding).toBe(
            appLayout.screenPadding
        );
    });
});
