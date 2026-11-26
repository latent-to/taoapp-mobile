import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockHasText = false;
let mockPasteButton = false;
const mockGetString = jest.fn();

// The Proxy marks come from the relations store, which is not this unit's.
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (wallet: { id: string }) => `mark of ${wallet.id}`,
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
    useRef: () => ({ current: null }),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Touchable',
    View: 'View',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('expo-clipboard', () => ({
    get isPasteButtonAvailable() {
        return mockPasteButton;
    },
    getStringAsync: () => mockGetString(),
    ClipboardPasteButton: 'SystemPaste',
}));
jest.mock('@/src/hooks/useClipboardHasText', () => ({ useClipboardHasText: () => mockHasText }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/theme', () => ({
    componentSizes: { icon: { sm: 16, md: 20 }, touchTarget: 44, stroke: 1 },
    inputCentered: () => ({}),
    spacing: {},
    textStyles: () => ({}),
    typography: { fontFamily: {}, fontSize: {} },
    useTheme: () => ({
        colors: {
            accent: { primary: '#accent' },
            text: { tertiary: '#muted', primary: '#ink' },
            background: { primary: '#sheet', tertiary: '#well' },
            status: { error: '#error' },
        },
    }),
}));
jest.mock('@/src/components/ui/AccountBadge', () => ({ AccountBadge: 'Badge' }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/ui/FieldLabel', () => ({ FieldLabel: 'FieldLabel' }));
jest.mock('@/src/lib/account-label', () => ({
    accountLabelOf: (rows: { address: string; label: string }[]) => (address: string) =>
        rows.find(row => row.address === address)?.label ?? 'short',
}));
const VALID = `5${'A'.repeat(47)}`;
const OTHER = `5${'B'.repeat(47)}`;
jest.mock('@/src/lib/address-format', () => ({
    isSameAccount: (a: string, b: string) => a === b,
    SS58_ADDRESS_LENGTH: 48,
    truncateAddress: () => 'trunc',
}));
jest.mock('@/src/lib/subtensor-ws-client', () => ({
    isValidSubstrateAddress: (text: string) => /^5[AB]{47}$/.test(text),
}));

import { AccountAddressField, type AccountAddressFieldProps } from '../AccountAddressField';

type Node = { type: unknown; props: Record<string, any> };
const flat = (node: any): Node[] =>
    node && typeof node === 'object'
        ? Array.isArray(node)
            ? node.flatMap(flat)
            : [
                  ...(node.type ? [node] : []),
                  ...[node.props?.children].flat(Infinity).flatMap(child => flat(child)),
              ]
        : [];
const all = () => flat(mockHarness.output);
const byId = (id: string): Record<string, any> =>
    all().find(node => node.props.testID === id)?.props as Record<string, any>;
const texts = () =>
    all()
        .filter(node => node.type === 'Text')
        .map(node => node.props.children);

const onChangeText = jest.fn();
const onAddress = jest.fn();
const alice = { id: 'a', address: VALID, label: 'Alice', source: 'created' } as any;

function render(props: Partial<AccountAddressFieldProps> = {}) {
    mockHarness.render(() =>
        AccountAddressField({
            title: 'Recipient',
            placeholder: 'Enter wallet address',
            value: '',
            onChangeText,
            onAddress,
            testID: 'field',
            ...props,
        })
    );
}

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockHasText = false;
    mockPasteButton = false;
    mockGetString.mockReset();
    onChangeText.mockReset();
    onAddress.mockReset();
});

describe('one field an address is brought into', () => {
    it('carries its title and the ways in inside it: scan, and my accounts where offered', () => {
        render({ onScan: jest.fn(), onPickAccounts: jest.fn() });
        expect(all().find(node => node.type === 'FieldLabel')!.props.title).toBe('Recipient');
        expect(byId('field').accessibilityLabel).toBe('Recipient');
        expect(byId('field-scan')).toBeDefined();
        expect(byId('field-choices')).toBeDefined();
        render({});
        expect(byId('field-scan')).toBeUndefined();
        expect(byId('field-choices')).toBeUndefined();
    });

    it('offers paste only while the clipboard holds text', () => {
        render();
        expect(byId('field-paste')).toBeUndefined();
        mockHasText = true;
        render();
        expect(byId('field-paste')).toBeDefined();
    });

    it('pastes through the system control on iOS 16, without the prompt', () => {
        mockHasText = true;
        mockPasteButton = true;
        render();
        const control = all().find(node => node.type === 'SystemPaste')!;
        expect(control.props.displayMode).toBe('iconOnly');
        expect(control.props.acceptedContentTypes).toEqual(['plain-text']);
        control.props.onPress({ type: 'text', text: ` ${VALID} ` });
        expect(onChangeText).toHaveBeenCalledWith(VALID);
    });

    it('says a pasted text is no address, and leaves it out of the field', async () => {
        mockHasText = true;
        mockGetString.mockResolvedValue('hello');
        render();
        byId('field-paste').onPress();
        await mockHarness.flush();
        expect(onChangeText).not.toHaveBeenCalled();
        expect(texts()).toContain('There’s no address in the clipboard.');
    });

    it('drops the word about a failed paste once an address is brought in another way', async () => {
        mockHasText = true;
        mockGetString.mockResolvedValue('hello');
        render();
        byId('field-paste').onPress();
        await mockHarness.flush();
        expect(texts()).toContain('There’s no address in the clipboard.');
        // Picked on the account picker (or scanned): the host hands it in through `value`.
        render({ value: OTHER, error: 'This is the account itself.' });
        expect(texts()).not.toContain('There’s no address in the clipboard.');
        expect(texts()).toContain('This is the account itself.');
    });

    it('judges an address once it is whole or left, never letter by letter', () => {
        render({ value: '5AAA' });
        byId('field').onFocus();
        render({ value: '5AAA' });
        expect(texts()).not.toContain('Not a valid address.');
        byId('field').onBlur();
        render({ value: '5AAA' });
        expect(texts()).toContain('Not a valid address.');
    });

    it('becomes the account it names, a card that clears with a tap', () => {
        render({ value: VALID, wallets: [alice] });
        const card = byId('field-card');
        expect(card.label).toBe('Alice');
        expect(card.caption).toBe('trunc');
        expect(byId('field')).toBeUndefined();
        expect(onAddress).toHaveBeenLastCalledWith(VALID);
        card.onPress();
        expect(onChangeText).toHaveBeenCalledWith('');
    });

    it('wears the badge of the account it names, its Proxy mark included', () => {
        render({ value: VALID, wallets: [alice] });
        const badge = byId('field-card').badge;
        expect([badge?.type, badge?.props]).toEqual([
            'Badge',
            { wallet: alice, proxyMark: 'mark of a' },
        ]);
    });

    it('names an address of no account here by itself, without a badge', () => {
        render({ value: OTHER, wallets: [alice] });
        expect(byId('field-card').label).toBe('short');
        expect(byId('field-card').badge).toBeUndefined();
    });

    it('opens the account picker, a page of its own, and hangs nothing under the field', () => {
        const onPickAccounts = jest.fn();
        render({ onPickAccounts });
        const button = byId('field-choices');
        expect(button.accessibilityLabel).toBe('Choose one of my accounts');
        // A page it opens is not a list it unfolds.
        expect(button.accessibilityState).toEqual({ disabled: false });
        button.onPress();
        expect(onPickAccounts).toHaveBeenCalledTimes(1);
        expect(all().some(node => node.type === 'Row')).toBe(false);
    });

    it('says what the host says of the address, under it', () => {
        render({ value: VALID, error: 'This is the account itself.' });
        expect(texts()).toContain('This is the account itself.');
    });

    it('keeps a list draft as text and adds a valid one with "+"', () => {
        const onAdd = jest.fn();
        render({ value: VALID, mode: 'entry', onAdd, addLabel: 'Add signatory' });
        expect(byId('field-card')).toBeUndefined();
        const add = byId('field-add');
        expect(add.accessibilityLabel).toBe('Add signatory');
        add.onPress();
        expect(onAdd).toHaveBeenCalledWith(VALID);
    });

    it('stands still while the host is busy', () => {
        mockHasText = true;
        render({ onScan: jest.fn(), busy: true });
        expect(byId('field').editable).toBe(false);
        expect(byId('field-scan').disabled).toBe(true);
    });

    it('draws its ways in, and the card’s ✕, at a control’s size', () => {
        mockHasText = true;
        render({ onScan: jest.fn(), onPickAccounts: jest.fn() });
        const glyph = (id: string) => byId(id).children.props;
        expect(glyph('field-paste')).toMatchObject({ name: 'paste', role: 'control' });
        expect(glyph('field-scan')).toMatchObject({ name: 'scan-qr', role: 'control' });
        expect(glyph('field-choices')).toMatchObject({ name: 'person', role: 'control' });
        render({ value: VALID, wallets: [alice] });
        expect(byId('field-card').trailing.props).toMatchObject({ name: 'close', role: 'control' });
    });
});
