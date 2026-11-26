/**
 * A card whose subject is an address shows it on one line, shortened by the shared helper, and
 * carries a copy button that copies the whole address — never the shortened one on screen.
 */
import { encodeAddress } from '@polkadot/util-crypto';
import { truncateAddress } from '@/src/lib/address-format';

const mockSetString = jest.fn(async (_value: string) => true);
const mockShowToast = jest.fn();

jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('expo-clipboard', () => ({
    setStringAsync: (value: string) => mockSetString(value),
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/OrbitSpinner', () => ({ OrbitSpinner: 'Spinner' }));
jest.mock('@/src/components/ui/SubstrateIdenticon', () => ({ SubstrateIdenticon: 'Identicon' }));
jest.mock('@/src/contexts/ToastContext', () => ({
    useToast: () => ({ showToast: mockShowToast }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => {
    const actual = jest.requireActual('@/src/theme');
    return { ...actual, useTheme: () => ({ colors: actual.colorPalettes.dark }) };
});

const { AddressCard } = require('../AddressCard') as typeof import('../AddressCard');

const ADDRESS = encodeAddress(new Uint8Array(32).fill(5), 42);

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

beforeEach(() => {
    mockSetString.mockClear();
    mockShowToast.mockClear();
});

describe('an address card', () => {
    it('shows the address shortened on one line, and reads the whole of it to VoiceOver', () => {
        const card = AddressCard({ address: ADDRESS }) as any;
        const line = walk(card).find(node => node.type === 'Text' && node.props.numberOfLines);

        expect(line.props.numberOfLines).toBe(1);
        expect(line.props.children).toBe(truncateAddress(ADDRESS, 'long'));
        expect(line.props.children.length).toBeLessThan(ADDRESS.length);
        expect(card.props.accessibilityLabel).toBe(`Wallet address ${ADDRESS}`);
    });

    it('copies the whole address from the button inside it, then says so', async () => {
        const card = AddressCard({ address: ADDRESS }) as any;
        const copy = walk(card).find(node => node.props?.accessibilityLabel === 'Copy address');

        expect(copy.type).toBe('Touch');
        copy.props.onPress();
        await new Promise(resolve => setImmediate(resolve));
        expect(mockSetString).toHaveBeenCalledWith(ADDRESS);
        expect(mockShowToast).toHaveBeenCalledWith('Address copied', { type: 'success' });
    });

    it('offers nothing to copy while the address is still being made', () => {
        const card = AddressCard({ address: null, loading: true }) as any;
        const nodes = walk(card);

        expect(nodes.some(node => node.props?.accessibilityLabel === 'Copy address')).toBe(false);
        expect(nodes.some(node => node.type === 'Spinner')).toBe(true);
    });
});
