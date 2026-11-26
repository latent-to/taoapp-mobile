jest.mock('react', () => ({ ...jest.requireActual('react'), useContext: () => false }));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Button',
    View: 'View',
}));
jest.mock('@/src/components/ui/SubstrateIdenticon', () => ({
    SubstrateIdenticon: 'Identicon',
    identiconInset: (size: number) => Math.round(size * 0.08),
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Feather' }));
// Keeps the badge's route lookup from pulling the whole recovery module into this unit.
jest.mock('@/src/lib/signer-descriptor', () => ({ signerDescriptorOf: () => null }));
jest.mock('@/src/components/ui/ArcSpinner', () => ({ ArcSpinner: 'ArcSpinner' }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
// One stable palette object: the style cache is keyed by its identity.
const mockColors = {
    text: { secondary: 'secondary-ink', tertiary: 'tertiary-ink' },
    background: {},
    accent: {},
    border: {},
    separator: {},
    status: {},
};
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));

import React from 'react';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AccountBadge, BadgePill, accountBadgeSpeech } from '@/src/components/ui/AccountBadge';
import { spokenBadgeWords } from '@/src/components/ui/badge-speech';
import { innerFloor } from '@/src/lib/__tests__/row-floor';

const draw = (props: Partial<Parameters<typeof AccountListRow>[0]>) =>
    AccountListRow({ label: 'Alice', address: '5Alice', ...props });
const row = (props: Partial<Parameters<typeof AccountListRow>[0]>) => draw(props).props;

describe('an account row, to a screen reader', () => {
    it('is a button when a tap does something', () => {
        const pressable = row({ onPress: () => undefined });
        expect(pressable.accessibilityRole).toBe('button');
        expect(pressable.disabled).toBe(false);
    });

    it('is one text element, never a dimmed button, when a tap does nothing', () => {
        // Not a Touchable at all: one would mark itself disabled whatever it is told.
        const shown = draw({});
        expect(shown.type).toBe('View');
        expect(shown.props.accessible).toBe(true);
        expect(shown.props.accessibilityRole).toBe('text');
        expect(shown.props.disabled).toBeUndefined();
        expect(shown.props.accessibilityState?.disabled).toBeUndefined();
    });

    it('says what a tap does when the screen gives it a hint', () => {
        const hint = "Opens the account's actions";
        expect(row({ onPress: () => undefined, accessibilityHint: hint }).accessibilityHint).toBe(
            hint
        );
        expect(row({ accessibilityHint: hint }).accessibilityHint).toBe(hint);
    });

    it('is a radio where it is one of a single choice', () => {
        const option = row({
            onPress: () => undefined,
            accessibilityRole: 'radio',
            accessibilityState: { checked: true },
        });
        expect(option.accessibilityRole).toBe('radio');
        expect(option.accessibilityState).toEqual({ checked: true });
    });

    it('lifts a selected row’s note one rung, where the tint would mute it', () => {
        const notes: React.ReactElement<Record<string, unknown>>[] = [];
        const visit = (node: unknown): void => {
            if (Array.isArray(node)) return node.forEach(visit);
            if (!React.isValidElement<Record<string, unknown>>(node)) return;
            if (node.type === 'Text' && node.props.children === 'Any proxy') notes.push(node);
            visit(node.props.children);
        };
        visit(draw({ note: 'Any proxy', selected: true, onPress: () => undefined }));
        visit(draw({ note: 'Any proxy', onPress: () => undefined }));
        const inkOf = (note: React.ReactElement<Record<string, unknown>>) =>
            Object.assign({}, ...[note.props.style].flat(2).filter(Boolean)).color;
        const [selected, plain] = notes;
        expect(inkOf(plain)).toBe('tertiary-ink');
        expect(inkOf(selected)).toBe('secondary-ink');
    });

    it('keeps a row that cannot be picked right now a disabled button', () => {
        const blocked = row({
            onPress: () => undefined,
            disabled: true,
            accessibilityState: { disabled: true },
        });
        expect(blocked.accessibilityRole).toBe('button');
        expect(blocked.accessibilityState).toEqual({ disabled: true });
    });

    it('draws a warning note as its words alone: no mark that opens nothing', () => {
        const drawn: React.ReactElement<Record<string, unknown>>[] = [];
        const visit = (node: unknown): void => {
            if (Array.isArray(node)) return node.forEach(visit);
            if (!React.isValidElement<Record<string, unknown>>(node)) return;
            drawn.push(node);
            visit(node.props.children);
        };
        const shown = draw({ note: 'Not found', noteWarning: true, onPress: () => undefined });
        visit(shown);
        expect(drawn.some(node => node.type === 'Feather')).toBe(false);
        expect(shown.props.accessibilityLabel).toBe('Alice, Not found');
    });

    it('hears an action by its name, as the account picker’s toggle and a swipe’s Forget', () => {
        const heard: string[] = [];
        const pressable = row({
            onPress: () => undefined,
            accessibilityActions: [{ name: 'toggle', label: 'Select' }],
            onAccessibilityAction: name => heard.push(name),
        });
        expect(pressable.accessibilityActions).toEqual([{ name: 'toggle', label: 'Select' }]);
        pressable.onAccessibilityAction({ nativeEvent: { actionName: 'toggle' } });
        expect(heard).toEqual(['toggle']);
    });

    it('reads its note with its name, unless it is told what to say', () => {
        expect(row({ note: 'This account pays its fees' }).accessibilityLabel).toBe(
            'Alice, This account pays its fees'
        );
        expect(row({}).accessibilityLabel).toBe('Alice');
        expect(
            row({ note: 'x', accessibilityLabel: 'Remove proxy Alice' }).accessibilityLabel
        ).toBe('Remove proxy Alice');
    });
});

describe('an account row reads its badges aloud', () => {
    const badge = (source: 'dev' | 'viewonly' | 'ledger' | 'created') =>
        React.createElement(AccountBadge, { wallet: { source } });

    it.each([
        ['dev', 'Alice, Dev'],
        ['viewonly', 'Alice, Watch'],
        ['ledger', 'Alice, Ledger'],
        ['created', 'Alice'],
    ] as const)('a %s account is read as “%s”, tappable or not', (source, spoken) => {
        expect(row({ badge: badge(source), onPress: () => undefined }).accessibilityLabel).toBe(
            spoken
        );
        expect(row({ badge: badge(source) }).accessibilityLabel).toBe(spoken);
    });

    it('reads every badge in the slot, a pill of its own words included, in drawn order', () => {
        const slot = React.createElement(
            React.Fragment,
            null,
            badge('ledger'),
            false,
            React.createElement(BadgePill, { label: 'Hidden' })
        );
        expect(row({ badge: slot }).accessibilityLabel).toBe('Alice, Ledger, Hidden');
    });

    it('says a caption badge as the caption draws it, in icon form', () => {
        // A badge whose words follow its form, as a pure's count is said only beside its glyph.
        const Formed = (_props: { form?: 'icon' | 'word' }) => null;
        Formed.takesForm = true;
        Formed.spokenLabel = (props: { form?: 'icon' | 'word' }) =>
            props.form === 'icon' ? 'Pure proxy, 3 proxies' : 'Pure proxy';
        const slot = React.createElement(Formed, {});
        expect(row({ badge: slot }).accessibilityLabel).toBe('Alice, Pure proxy, 3 proxies');
    });

    it('reads a status where the badge shows one, as the pill itself says it', () => {
        const connected = React.createElement(AccountBadge, {
            wallet: { source: 'ledger' },
            connected: true,
        });
        expect(spokenBadgeWords(connected)).toEqual(['Ledger ready']);
        expect(accountBadgeSpeech({ wallet: { source: 'ledger' }, connected: true })).toBe(
            'Ledger ready'
        );
        expect(
            spokenBadgeWords(
                React.createElement(BadgePill, { label: 'Low', accessibilityLabel: 'Low balance' })
            )
        ).toEqual(['Low balance']);
    });

    it('draws the badge beside the address as icons, and still reads its words', () => {
        const marked = React.createElement(AccountBadge, {
            wallet: { source: 'ledger' },
            proxyMark: { type: 'Staking', count: 1 },
        });
        const slot = React.createElement(
            React.Fragment,
            null,
            marked,
            React.createElement(BadgePill, { label: 'Hidden' })
        );
        const drawn: React.ReactElement[] = [];
        const visit = (node: unknown): void => {
            if (Array.isArray(node)) return node.forEach(visit);
            if (!React.isValidElement<{ children?: unknown }>(node)) return;
            drawn.push(node);
            visit(node.props.children);
        };
        const shown = draw({ badge: slot });
        visit(shown);
        const badges = drawn.filter(node => node.type === AccountBadge);
        expect(badges).toHaveLength(1);
        expect((badges[0].props as { form?: string }).form).toBe('icon');
        // A pill of its own words is left as it is.
        expect(drawn.filter(node => node.type === BadgePill).map(node => node.props)).toEqual([
            { label: 'Hidden' },
        ]);
        expect(shown.props.accessibilityLabel).toBe('Alice, Ledger, Proxy: Staking, Hidden');
    });

    it('draws the badge before the address, on the caption line', () => {
        const drawn: React.ReactElement<Record<string, unknown>>[] = [];
        const visit = (node: unknown): void => {
            if (Array.isArray(node)) return node.forEach(visit);
            if (!React.isValidElement<Record<string, unknown>>(node)) return;
            drawn.push(node);
            visit(node.props.children);
        };
        visit(draw({ badge: badge('dev'), caption: '5Alic…lice' }));
        const order = drawn
            .filter(node => node.type === AccountBadge || node.props.children === '5Alic…lice')
            .map(node => (node.type === AccountBadge ? 'badge' : 'address'));
        expect(order).toEqual(['badge', 'address']);
    });

    it('leaves a label the screen built as it is: that caller says the badge itself', () => {
        expect(
            row({ badge: badge('dev'), accessibilityLabel: 'Alice, Dev, active' })
                .accessibilityLabel
        ).toBe('Alice, Dev, active');
    });

    it('says no badge the row does not draw, and nothing for a slot without one', () => {
        // The badge rides the caption line: a row without one shows no badge either.
        expect(row({ badge: badge('dev'), caption: null }).accessibilityLabel).toBe('Alice');
        expect(
            spokenBadgeWords(React.createElement('Badge', { wallet: { source: 'dev' } }))
        ).toEqual([]);
        expect(spokenBadgeWords(undefined)).toEqual([]);
    });
});

describe('an account row’s shape, the one every account list draws', () => {
    const theme = jest.requireActual('@/src/theme') as typeof import('@/src/theme');
    const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
    const elements = (node: unknown): React.ReactElement<Record<string, unknown>>[] =>
        Array.isArray(node)
            ? node.flatMap(elements)
            : React.isValidElement<Record<string, unknown>>(node)
              ? [node, ...elements(node.props.children)]
              : [];

    it('wears the identicon at the touch-target size, inset by the list step', () => {
        const shown = draw({ onPress: () => undefined });
        const identicon = elements(shown).find(node => node.type === 'Identicon')!;
        expect(identicon.props.size).toBe(theme.componentSizes.touchTarget);
        expect(flat(shown.props.style)).toMatchObject({
            paddingHorizontal: theme.spacing.md,
        });
        // Its inset lives inside the row: nothing pushes it off the page's gutter.
        expect(flat(shown.props.style).marginHorizontal).toBeUndefined();
    });

    it('stands on the shared list row height, with nothing inside raising it', () => {
        const badge = React.createElement(AccountBadge, { wallet: { source: 'ledger' } });
        for (const shown of [
            draw({}),
            draw({ onPress: () => undefined, badge, note: 'A note', trailing: 'Trailing' }),
        ]) {
            expect(flat(shown.props.style).minHeight).toBe(theme.listRowHeight);
            expect(innerFloor(shown)).toBeLessThanOrEqual(theme.listRowHeight);
        }
        // A field's value is no row of a list: a touch target's floor replaces the list's.
        expect(flat(draw({ fieldValue: true }).props.style).minHeight).toBe(
            theme.componentSizes.touchTarget
        );
    });

    it('sets its mark on the content’s edge where the screen asks', () => {
        // Its mark on the leading edge only: the trailing side keeps the list's inset.
        const start = flat(draw({ onPress: () => undefined, flush: 'start' }).props.style);
        expect(start).toMatchObject({ paddingLeft: 0, paddingHorizontal: theme.spacing.md });
        expect(start.paddingRight).toBeUndefined();
        // On both edges: no inset either side.
        const both = flat(draw({ onPress: () => undefined, flush: 'both' }).props.style);
        expect(both.paddingHorizontal).toBe(0);
        expect([both.paddingLeft, both.paddingRight]).toEqual([undefined, undefined]);
        // Asked for nothing, it keeps the inset on both sides.
        const inset = flat(draw({ onPress: () => undefined }).props.style);
        expect(inset.paddingHorizontal).toBe(theme.spacing.md);
        expect(inset.paddingLeft).toBeUndefined();
    });
});
