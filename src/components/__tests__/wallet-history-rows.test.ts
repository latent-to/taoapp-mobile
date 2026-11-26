/**
 * The rows of the Wallet's Trades and Transfers and of a trades list, drawn with the theme's own
 * styles: a trade (`TradeRow`), a transfer (`LiteTransferRow`), the list shell's loading rows in
 * their shape (`ListLoadingState`), and the subnet logo a trade leads with (`SubnetLogo`). Each
 * row is the one data list row, adding no inset of its own and standing on the shared list row
 * height with nothing inside raising it; its mark is wrapped in its rank and, where it stands in
 * the Wallet's lists, in the slot the positions' marks stand in: as wide as the disc, the logo
 * the disc itself.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useContext: () => null,
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => undefined) }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: {} }));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
let mockThemeMode: 'dark' | 'light' = 'dark';
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({
        colors: jest.requireActual('@/src/theme').colorPalettes[mockThemeMode],
        themeMode: mockThemeMode,
    }),
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/ListRank', () => ({ ListRank: 'ListRank' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ SkeletonBox: 'Skeleton' }));
jest.mock('@/src/components/ui/FooterWebLink', () => ({ FooterWebLink: 'FooterWebLink' }));

import * as path from 'path';
import {
    borderRadius,
    dataListLeadingMarkSlot,
    dataListMark,
    dataListMarkSlot,
    dataListRow,
    listRowHeight,
} from '@/src/theme';
import { USD_META } from '@/src/lib/fiat-currencies';
import { flatStyle, innerFloor } from '@/src/lib/__tests__/row-floor';

// The bundled project icon is an image, which this unit does not decode.
const image = path.join(__dirname, '..', '..', '..', 'assets', 'icon.png');
jest.doMock(image, () => image);
const { SubnetLogo } =
    require('@/src/components/SubnetLogo') as typeof import('@/src/components/SubnetLogo');
const { ListLoadingState } =
    require('../ui/PaginatedListShell') as typeof import('../ui/PaginatedListShell');
const { TradeRow } = require('../ui/TradeRow') as typeof import('../ui/TradeRow');
const { LiteTransferRow } =
    require('../lite/LiteTransfersList') as typeof import('../lite/LiteTransfersList');
const { DirectionBadge } = require('../ui/DirectionBadge') as typeof import('../ui/DirectionBadge');
const { SubstrateIdenticon } =
    require('../ui/SubstrateIdenticon') as typeof import('../ui/SubstrateIdenticon');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

const trade = {
    timestamp: '2026-11-01T00:00:00Z',
    netuid: 5,
    price: 0.25,
    event_id: 'StakeAdded',
    coldkey: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    hotkey: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    amount_in: 1,
    amount_out: 4,
    extrinsics: '0x',
};
/** A trade's row, drawn through the component its memo wraps. */
const drawTrade = (props: Record<string, unknown> = {}) =>
    (TradeRow as any).type({ item: trade, ...props });
const drawTransfer = (props: Record<string, unknown> = {}) =>
    LiteTransferRow({
        item: {
            timestamp: '2026-11-01T00:00:00Z',
            block: 1,
            extrinsic_idx: 0,
            transfer_from: trade.hotkey,
            transfer_to: trade.coldkey,
            amount: 1.5,
        },
        address: trade.coldkey,
        taoUsdPrice: 400,
        isUsdMode: false,
        fiat: USD_META,
        fxNumber: 1,
        ...props,
    }) as any;
/** The row, its rank wrapper and the mark inside it. */
const parts = (row: any) => {
    const rank = [row.props.children].flat()[0];
    return {
        row: flatStyle(row.props.style),
        rank,
        mark: flatStyle(rank.props.children.props.style),
    };
};

beforeEach(() => {
    mockThemeMode = 'dark';
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('a Wallet history row', () => {
    it.each([
        ['trade', drawTrade],
        ['transfer', drawTransfer],
    ] as const)('is the one data list row, with no inset of its own (%s)', (_kind, draw) => {
        const { row } = parts(draw());
        expect(row).toEqual(dataListRow);
        for (const side of ['padding', 'paddingHorizontal', 'paddingLeft', 'paddingRight'])
            expect(row[side] ?? 0).toBe(0);
    });

    it.each([
        ['trade', drawTrade],
        ['transfer', drawTransfer],
    ] as const)('wraps its mark in its place in the list (%s)', (_kind, draw) => {
        expect(parts(draw()).rank.props).toMatchObject({ index: 0, digits: null });
        const { rank } = parts(draw({ rankIndex: 4, rankDigits: 2 }));
        expect(rank.type).toBe('ListRank');
        expect(rank.props).toMatchObject({ index: 4, digits: 2 });
    });

    it('stands a transfer’s mark in a slot as wide as its disc', () => {
        expect(parts(drawTransfer()).mark).toEqual(dataListLeadingMarkSlot);
        expect(dataListLeadingMarkSlot.width).toBe(dataListMark.disc);
    });

    it('keeps a trade’s mark centred, unless the Wallet aligns it or it is numbered', () => {
        // The subnet page's Trades keep the centred slot.
        expect(parts(drawTrade()).mark).toEqual(dataListMarkSlot);
        expect(dataListMarkSlot.alignItems).toBe('center');
        // On the Wallet, numbered or not, it stands where the positions' marks stand.
        for (const props of [{ alignLeadingMark: true }, { rankDigits: 2 }])
            expect(parts(drawTrade(props)).mark).toEqual({
                ...dataListMarkSlot,
                ...dataListLeadingMarkSlot,
            });
    });
});

describe('the rows of a trades list', () => {
    it('stand on the shared list row height, a trade’s and the loading ones, nothing inside raising them', () => {
        const loading = walk(ListLoadingState())
            .filter(node => node.type === 'View' && node.key !== null)
            .map(node => node.props.children[0]);
        expect(loading).toHaveLength(5);
        for (const row of [drawTrade(), drawTrade({ alignLeadingMark: true }), ...loading]) {
            expect(flatStyle(row.props.style).minHeight).toBe(listRowHeight);
            expect(innerFloor(row)).toBeLessThanOrEqual(listRowHeight);
        }
    });

    it('lead a trade with the data list’s mark: in the wallet a slot as wide as the disc', () => {
        const slotOf = (row: unknown) =>
            walk(row).find(
                node =>
                    node.type === 'View' &&
                    walk(node.props.children).some(inner => inner.type === SubnetLogo)
            );
        const wallet = slotOf(drawTrade({ alignLeadingMark: true }));
        expect(flatStyle(wallet.props.style)).toMatchObject({
            width: dataListMark.disc,
            height: dataListMark.slot,
        });
        // A subnet's swaps keep the full slot.
        expect(flatStyle(slotOf(drawTrade()).props.style)).toMatchObject({
            width: dataListMark.slot,
            height: dataListMark.slot,
        });
        expect(walk(wallet).find(node => node.type === SubnetLogo).props.size).toBe('lg');
    });

    it('draw the trade’s logo at its large size as the disc itself, to the point', () => {
        const logo = mockHarness.render(() => SubnetLogo({ netuid: 5, size: 'lg' }));
        expect(flatStyle(logo.props.style)).toMatchObject({
            width: dataListMark.disc,
            height: dataListMark.disc,
        });
    });
});

describe('the direction badge on a row’s mark', () => {
    const { colorPalettes } = jest.requireActual('@/src/theme') as typeof import('@/src/theme');
    /** The badge's fill and the glyph's ink, as the one badge draws them. */
    const drawn = (direction: 'in' | 'out') => {
        const disc = DirectionBadge({ direction }) as any;
        const glyph = walk(disc.props.children).find((node: any) => node.type === 'Icon');
        return {
            fill: flatStyle(disc.props.style).backgroundColor,
            name: glyph.props.name,
            ink: glyph.props.color,
        };
    };
    const badgeOf = (row: unknown) =>
        walk(row).find((node: any) => node.type === DirectionBadge)?.props.direction;

    it.each(['dark', 'light'] as const)(
        'is the success or error fill with the theme’s ink for it (%s)',
        mode => {
            mockThemeMode = mode;
            const { status } = colorPalettes[mode];
            expect(drawn('in')).toEqual({ fill: status.success, name: 'received', ink: status.on });
            expect(drawn('out')).toEqual({ fill: status.error, name: 'sent', ink: status.on });
        }
    );

    it('is the one badge a trade and a transfer both wear, by direction', () => {
        expect(badgeOf(drawTrade())).toBe('in');
        expect(
            badgeOf((TradeRow as any).type({ item: { ...trade, event_id: 'StakeRemoved' } }))
        ).toBe('out');
        expect(badgeOf(drawTransfer())).toBe('in');
        expect(badgeOf(drawTransfer({ address: trade.hotkey }))).toBe('out');
    });
});

describe('a transfer in the wallet’s list', () => {
    it('stands on the shared list row height, with nothing inside raising it', () => {
        const row = drawTransfer();
        expect(flatStyle(row.props.style).minHeight).toBe(listRowHeight);
        expect(innerFloor(row)).toBeLessThanOrEqual(listRowHeight);
    });

    it('leads with the data list’s mark: a slot as wide as the disc, the disc in it', () => {
        const slot = walk(drawTransfer()).find(node => node.type === 'ListRank').props.children;
        expect(flatStyle(slot.props.style)).toMatchObject({
            width: dataListMark.disc,
            height: dataListMark.slot,
        });
        const [disc] = [slot.props.children].flat();
        expect(flatStyle(disc.props.style)).toMatchObject({
            width: dataListMark.disc,
            height: dataListMark.disc,
            borderRadius: borderRadius.full,
            overflow: 'hidden',
        });
    });

    it('draws the counterparty’s identicon in the disc, whichever way the money went', () => {
        const identiconOf = (row: unknown) =>
            walk(row).find((node: any) => node.type === SubstrateIdenticon)?.props;
        expect(identiconOf(drawTransfer())).toMatchObject({
            value: trade.hotkey,
            size: dataListMark.disc,
        });
        expect(identiconOf(drawTransfer({ address: trade.hotkey })).value).toBe(trade.coldkey);
    });

    it('names the counterparty by its short address', () => {
        const caption = walk(drawTransfer()).filter((node: any) => node.type === 'Text')[1];
        expect([caption.props.children].flat().join('')).toBe('from 5FHneW…94ty');
    });
});
