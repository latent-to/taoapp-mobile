/**
 * What is behind the swap's gear, drawn with its hooks stood in: the relay row wears the badge
 * of the account behind a relay of the user's own, and the TAOApp relay wears none.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    const useState = (value: unknown) => mockHarness.useState(value);
    return { ...actual, __esModule: true, default: { ...actual, useState }, useState };
});
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    View: 'View',
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').colorPalettes.dark }),
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/SliderControl', () => ({ SliderControl: 'SliderControl' }));
jest.mock('@/src/components/ui/ToggleRow', () => ({
    ChoiceToggleRow: 'ChoiceToggleRow',
    ToggleRow: 'ToggleRow',
}));
jest.mock('@/src/components/ui/AccountBadge', () => ({ AccountBadge: 'AccountBadge' }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/RelayAccountList', () => ({ TaoAppRelayAvatar: 'TaoAppRelayAvatar' }));
// The Proxy marks come from the relations store, which is not this unit's.
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (account: { address: string }) => `mark of ${account.address}`,
}));

import { SwapAdvancedPanel } from '../SwapAdvancedPanel';

function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
}

type Relay = Parameters<typeof SwapAdvancedPanel>[0]['relay'];
const draw = (relay: Relay) => {
    mockHarness.render(() =>
        SwapAdvancedPanel({
            usdMode: false,
            usdAvailable: true,
            fiatCode: 'usd',
            onUsdModeChange: jest.fn(),
            slippage: 1,
            onSlippageChange: jest.fn(),
            descriptor: {
                available: true,
                currentRate: null,
                direction: 'min',
                unitLabel: 'τ',
            } as never,
            controls: {
                slippage: false,
                allowPartial: false,
                recommendedValidator: false,
                allPositions: false,
                mevShield: true,
                relay: true,
            },
            allowPartial: false,
            onAllowPartialChange: jest.fn(),
            useRecommendedValidator: true,
            onUseRecommendedValidatorChange: jest.fn(),
            useAllPositions: false,
            onUseAllPositionsChange: jest.fn(),
            mevShieldEnabled: true,
            onMevShieldChange: jest.fn(),
            relayEnabled: true,
            onRelayChange: jest.fn(),
            relay,
            onOpenRelay: jest.fn(),
        })
    );
    return elements(mockHarness.output).find(
        node => node.props?.testID === 'swap-relay-account-row'
    ).props;
};

beforeEach(() => {
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('the relay row behind the gear', () => {
    it('badges a relay of the user’s own as the account behind it, its Proxy mark included', () => {
        const wallet = { source: 'imported' as const };
        const row = draw({ label: 'Mine', address: '5Mine', isTaoApp: false, wallet });
        expect(row.badge.type).toBe('AccountBadge');
        expect(row.badge.props).toEqual({ wallet, proxyMark: 'mark of 5Mine' });
    });

    it('wears no badge for the TAOApp relay, nor for a relay with no account behind it', () => {
        const taoApp = draw({ label: 'TAOApp relay', address: '', isTaoApp: true });
        expect(taoApp.badge).toBeUndefined();
        expect(taoApp.avatar.type).toBe('TaoAppRelayAvatar');
        expect(draw({ label: 'Gone', address: '5Gone', isTaoApp: false }).badge).toBeUndefined();
    });
});
