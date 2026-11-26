/**
 * A relation the chain no longer holds, in its account's section: the row says "Not found", in
 * words to VoiceOver too, and a swipe — or VoiceOver's action — forgets it on this phone; the
 * chain's own relations stay plain rows.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...a: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
}));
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
// The polyfill reads native Platform constants this unit's react-native mock does not have.
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/ui/SwipeRow', () => ({ SwipeRow: 'Swipe' }));
jest.mock('@/src/components/ui/CommandCapsule', () => ({ CommandCapsule: 'Capsule' }));
jest.mock('@/src/components/ui/AccountBadge', () => ({
    AccountBadge: 'Badge',
    BadgePill: 'Pill',
    accountBadgeSpeech: () => null,
}));
jest.mock('@/src/components/ui/CopyGlyph', () => ({
    COPY_ADDRESS_HINT: 'Copies',
    CopyGlyph: 'CopyGlyph',
}));
jest.mock('@/src/components/ui/ExpandableList', () => ({ ExpandableList: 'Expandable' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('../RetryLine', () => ({ RetryLine: 'RetryLine' }));
jest.mock('@/src/hooks/useCopyValue', () => ({ useCopyValue: () => jest.fn() }));
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (wallet: { id: string }) => `mark of ${wallet.id}`,
}));

import { AccountSection } from '../AccountSection';
import type { Section } from '@/src/lib/account-details';

const relation = { real: '5Real', delegate: '5Gone', proxyType: 'Any', delay: 0 };
const section: Section = {
    id: 'proxy-delegates',
    title: 'Proxy delegates',
    help: 'proxy-types',
    role: 'Real account',
    state: 'rows',
    rows: [
        { address: '5Live', label: 'Live', wallet: null, tag: 'Staking' },
        { address: '5Gone', label: 'Gone', wallet: null, tag: 'Any', notFound: relation },
    ],
};

function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    // A list draws its rows from its items.
    const rows =
        node.type === 'Expandable' ? node.props.items.map(node.props.render) : node.props?.children;
    // A swipe draws its row through a function; a title carries its commands on the right.
    const drawn = node.type === 'Swipe' ? node.props.children(undefined) : null;
    return [node, ...elements(rows), ...elements(drawn), ...elements(node.props?.trailing)];
}

beforeEach(() => {
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

it('wraps a relation Not found in a Forget swipe, and leaves the chain’s own as rows', () => {
    const onForget = jest.fn();
    mockHarness.render(() =>
        AccountSection({ section, onOpen: jest.fn(), onRetry: jest.fn(), onForget })
    );
    const all = elements(mockHarness.output);
    const swipes = all.filter(node => node.type === 'Swipe');
    expect(swipes).toHaveLength(1);
    expect(swipes[0].props.trailing).toMatchObject({ label: 'Forget', variant: 'danger' });
    swipes[0].props.trailing.onPress();
    expect(onForget).toHaveBeenCalledWith(relation);

    // The row the swipe holds: the note, said in words, and the swipe's action by its name.
    const onAction = jest.fn();
    const forgotten = swipes[0].props.children({
        accessibilityActions: [{ name: 'trailing', label: 'Forget' }],
        onAccessibilityAction: onAction,
    });
    expect(forgotten.props).toMatchObject({
        note: 'Not found',
        noteWarning: true,
        accessibilityLabel: 'Gone, Any, Not found',
        accessibilityActions: [{ name: 'trailing', label: 'Forget' }],
    });
    forgotten.props.onAccessibilityAction('trailing');
    expect(onAction).toHaveBeenCalledWith({ nativeEvent: { actionName: 'trailing' } });

    // The chain's own row stays a plain row, with no note (the swipe draws the other).
    const rows = all.filter(node => node.type === 'Row');
    expect(rows.map(node => [node.props.label, node.props.note])).toEqual([
        ['Live', undefined],
        ['Gone', 'Not found'],
    ]);
});

it('keeps a relation Not found a plain row where nothing can forget it', () => {
    mockHarness.render(() => AccountSection({ section, onOpen: jest.fn(), onRetry: jest.fn() }));
    const all = elements(mockHarness.output);
    expect(all.filter(node => node.type === 'Swipe')).toEqual([]);
    expect(all.filter(node => node.type === 'Row').map(node => node.props.note)).toEqual([
        undefined,
        'Not found',
    ]);
});

it('badges a relation held here by the account it is here, and any other address by none', () => {
    const held = { id: 'kept', label: 'Kept', address: '5Kept', source: 'viewonly' } as any;
    mockHarness.render(() =>
        AccountSection({
            section: {
                ...section,
                rows: [
                    { address: '5Kept', label: 'Kept', wallet: held, tag: 'Any' },
                    { address: '5Live', label: 'Live', wallet: null, tag: 'Staking' },
                ],
            },
            onOpen: jest.fn(),
            onRetry: jest.fn(),
        })
    );
    const badges = elements(mockHarness.output)
        .filter(node => node.type === 'Row')
        .map(node => node.props.badge && [node.props.badge.type, node.props.badge.props]);
    expect(badges).toEqual([['Badge', { wallet: held, proxyMark: 'mark of kept' }], undefined]);
});

describe('the delegates of its own, edited in place (2026-10-29)', () => {
    const removes = { delegate: '0xlive', proxyType: 'Staking', delay: 0 };
    const editable: Section = {
        ...section,
        editable: true,
        rows: [
            { address: '5Live', label: 'Live', wallet: null, tag: 'Staking', removes },
            { address: '5Gone', label: 'Gone', wallet: null, tag: 'Any', notFound: relation },
        ],
    };
    const draw = (onRemove = jest.fn(), onForget = jest.fn()) => {
        mockHarness.render(() =>
            AccountSection({
                section: editable,
                onOpen: jest.fn(),
                onRetry: jest.fn(),
                onForget,
                onRemove,
            })
        );
        return { onRemove, onForget };
    };
    const all = () => elements(mockHarness.output);
    const byTestID = (testID: string) => all().find(node => node.props?.testID === testID);

    it('shows Edit on the title, and Remove or Forget in place of each tail while editing', () => {
        const { onRemove, onForget } = draw();
        // At rest: tails, no buttons.
        expect(
            all()
                .filter(node => node.type === 'Capsule')
                .map(node => node.props.label)
        ).toEqual(['Edit']);
        const rows = () => all().filter(node => node.type === 'Row');
        expect(rows().every(node => node.props.trailing !== undefined)).toBe(true);

        byTestID('account-details-proxy-delegates-edit').props.onPress();
        mockHarness.render();
        expect(
            all()
                .filter(node => node.type === 'Capsule')
                .map(node => node.props.label)
        ).toEqual(['Done', 'Remove', 'Forget']);
        // Their tails give way; the rows' own taps stay as they were.
        expect(rows().every(node => node.props.trailing === undefined)).toBe(true);
        expect(byTestID('account-details-proxy-delegates-0-remove-button').props).toMatchObject({
            tone: 'danger',
            // Which of its relations: a delegate can hold several.
            accessibilityLabel: 'Remove Live, Staking',
        });
        // The row's own tap is as it was.
        expect(rows()[0].props.onPress).toEqual(expect.any(Function));
        byTestID('account-details-proxy-delegates-0-remove-button').props.onPress();
        expect(onRemove).toHaveBeenCalledWith(removes);
        byTestID('account-details-proxy-delegates-1-forget-button').props.onPress();
        expect(onForget).toHaveBeenCalledWith(relation);

        byTestID('account-details-proxy-delegates-edit').props.onPress();
        mockHarness.render();
        expect(
            all()
                .filter(node => node.type === 'Capsule')
                .map(node => node.props.label)
        ).toEqual(['Edit']);
    });

    it('keeps a Remove its page would refuse in place, inactive, saying why while editing', () => {
        const block = {
            text: 'It would be left with no full-control proxy.',
            topic: 'remove-last-controller',
        };
        mockHarness.render(() =>
            AccountSection({
                section: {
                    ...editable,
                    rows: [
                        {
                            ...editable.rows[0],
                            note: 'Only full-control proxy',
                            removeBlock: block,
                        },
                    ],
                } as Section,
                onOpen: jest.fn(),
                onRetry: jest.fn(),
                onForget: jest.fn(),
                onRemove: jest.fn(),
            })
        );
        // At rest: its own note, and no swipe that would lead to a refusal.
        expect(all().find(node => node.type === 'Row').props.note).toBe('Only full-control proxy');
        expect(all().find(node => node.type === 'Swipe').props.enabled).toBe(false);
        byTestID('account-details-proxy-delegates-edit').props.onPress();
        mockHarness.render();
        expect(byTestID('account-details-proxy-delegates-0-remove-button').props.enabled).toBe(
            false
        );
        expect(all().find(node => node.type === 'Row').props).toMatchObject({
            note: block.text,
            noteHelp: 'remove-last-controller',
        });
    });

    it('ends the editing once nothing is left to edit, so rows come back at rest', () => {
        let shown: Section = editable;
        mockHarness.render(() =>
            AccountSection({
                section: shown,
                onOpen: jest.fn(),
                onRetry: jest.fn(),
                onForget: jest.fn(),
                onRemove: jest.fn(),
            })
        );
        byTestID('account-details-proxy-delegates-edit').props.onPress();
        mockHarness.render();
        shown = { ...editable, rows: [] };
        mockHarness.render();
        shown = editable;
        mockHarness.render();
        expect(byTestID('account-details-proxy-delegates-edit').props.label).toBe('Edit');
    });

    it('keeps a swipe as a shortcut: Remove on a live row, Forget on a Not found one', () => {
        const { onRemove } = draw();
        const swipes = all().filter(node => node.type === 'Swipe');
        expect(swipes.map(node => node.props.trailing.label)).toEqual(['Remove', 'Forget']);
        swipes[0].props.trailing.onPress();
        expect(onRemove).toHaveBeenCalledWith(removes);
    });

    it('says a live row’s third line with its name', () => {
        mockHarness.render(() =>
            AccountSection({
                section: {
                    ...editable,
                    rows: [{ ...editable.rows[0], note: 'Only full-control proxy' }],
                },
                onOpen: jest.fn(),
                onRetry: jest.fn(),
            })
        );
        const row = all().find(node => node.type === 'Row');
        expect(row.props).toMatchObject({
            note: 'Only full-control proxy',
            accessibilityLabel: 'Live, Staking, Only full-control proxy',
        });
        // Nothing to do with it here: no Edit.
        expect(all().some(node => node.type === 'Capsule')).toBe(false);
    });
});
