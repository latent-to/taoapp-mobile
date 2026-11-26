import React from 'react';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { searchFoldMs } from '@/src/theme';

let mockHarness: ReactHookHarness<any>;
let mockReducedMotion = false;
const mockBlur = jest.fn();
const mockFocus = jest.fn();
let mockFieldFocused = false;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    View: 'View',
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'AnimatedView' },
    useReducedMotion: () => mockReducedMotion,
}));
jest.mock('../HeaderIconButton', () => ({ HeaderIconButton: 'HeaderIconButton' }));
jest.mock('../SearchField', () => ({ SearchField: 'SearchField' }));
jest.mock('../KeyboardDoneBar', () => ({
    useFocusAfterMount: (requested: boolean) => {
        mockFocus(requested);
        return { current: { blur: mockBlur, isFocused: () => mockFieldFocused } };
    },
}));

import { FoldingSearch, type FoldingSearchProps } from '../FoldingSearch';

const event = (x: number, width: number) => ({
    nativeEvent: { layout: { x, y: 0, width, height: 44 } },
});

/** The host's folded row: a trailing run with the loupe first, as both hosts draw it. */
const host: FoldingSearchProps['children'] = ({ loupe, onTrailingLayout }) =>
    React.createElement('Trailing', { onLayout: onTrailingLayout }, loupe);

function render(props: Partial<FoldingSearchProps> = {}) {
    mockHarness.render(() =>
        FoldingSearch({
            placeholder: 'Search',
            loupeLabel: 'Search',
            query: '',
            onQueryChange: jest.fn(),
            children: host,
            ...props,
        })
    );
}

function parts() {
    const row = mockHarness.output;
    const [folded, overlay] = row.props.children;
    const trailing = folded.props.children;
    return {
        row,
        folded,
        trailing,
        loupe: trailing.props.children,
        overlay,
        field: overlay.props.children,
        style: overlay.props.style[2],
    };
}

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockReducedMotion = false;
    mockFieldFocused = false;
    mockBlur.mockReset();
    mockFocus.mockReset();
});

it.each([false, true])(
    'opens on the first tap and closes over the measured loupe (reduced motion: %s)',
    reduced => {
        mockReducedMotion = reduced;
        const onQueryChange = jest.fn();
        render({ onQueryChange });
        expect(parts().style.opacity).toBe(0);
        parts().loupe.props.onPress();
        mockHarness.render();
        // No frame has arrived yet, and the tap still opens the search.
        expect(parts().style.opacity).toBe(1);
        expect(parts().overlay.props.pointerEvents).toBe('auto');
        parts().row.props.onLayout(event(0, 320));
        parts().trailing.props.onLayout(event(117, 203));
        // Deliberately non-token coordinates: layout, not action count, is the authority.
        parts().loupe.props.onLayout(event(9, 44));
        mockHarness.render();
        expect(parts().style).toMatchObject({ width: 320, right: 0, opacity: 1 });
        expect(parts().overlay.props.pointerEvents).toBe('auto');
        expect(mockFocus).toHaveBeenLastCalledWith(true);
        const half = searchFoldMs / 2;
        expect(parts().style.transitionDuration).toEqual(
            reduced ? [0, 0, 0] : [searchFoldMs, searchFoldMs, half]
        );
        expect({
            ...parts().overlay.props.style[0],
            ...parts().overlay.props.style[1],
        }).toMatchObject({ position: 'absolute', top: 0, bottom: 0 });
        parts().field.props.onClose();
        mockHarness.render();
        expect(parts().style).toMatchObject({ width: 44, right: 150, opacity: 0 });
        expect(parts().folded.props.style.opacity).toBe(1);
        expect(mockBlur).toHaveBeenCalledTimes(1);
        expect(onQueryChange).toHaveBeenCalledWith('');
    }
);

it('tracks a changed trailing run and row width from new layout events', () => {
    render();
    parts().row.props.onLayout(event(0, 320));
    parts().trailing.props.onLayout(event(276, 44));
    parts().loupe.props.onLayout(event(0, 44));
    mockHarness.render();
    expect(parts().style.right).toBe(0);
    parts().trailing.props.onLayout(event(162, 158));
    parts().loupe.props.onLayout(event(3, 44));
    mockHarness.render();
    expect(parts().style.right).toBe(111);
    parts().loupe.props.onPress();
    mockHarness.render();
    parts().row.props.onLayout(event(0, 600));
    mockHarness.render();
    expect(parts().style).toMatchObject({ width: 600, right: 0, opacity: 1 });
    parts().trailing.props.onLayout(event(556, 44));
    parts().loupe.props.onLayout(event(0, 44));
    parts().field.props.onClose();
    mockHarness.render();
    expect(parts().style).toMatchObject({ width: 44, right: 0, opacity: 0 });
});

it('takes the folded row out of reach and out of hearing while the field is open', () => {
    render();
    expect(parts().folded.props).toMatchObject({
        pointerEvents: 'auto',
        accessibilityElementsHidden: false,
        importantForAccessibility: 'auto',
    });
    expect(parts().overlay.props).toMatchObject({
        pointerEvents: 'none',
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no-hide-descendants',
    });
    parts().loupe.props.onPress();
    mockHarness.render();
    expect(parts().folded.props).toMatchObject({
        pointerEvents: 'none',
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no-hide-descendants',
    });
    expect(parts().overlay.props).toMatchObject({
        pointerEvents: 'auto',
        accessibilityElementsHidden: false,
        importantForAccessibility: 'auto',
    });
});

it('names its loupe and field, and lays the field over the band it is given', () => {
    const band = { top: -8, height: 44 };
    render({
        loupeLabel: 'Search accounts',
        loupeTestID: 'loupe',
        fieldTestID: 'field',
        clearTestID: 'fold',
        placeholder: 'Search accounts',
        fieldBand: band,
    });
    expect(parts().loupe.props).toMatchObject({
        icon: 'search',
        label: 'Search accounts',
        testID: 'loupe',
    });
    expect(parts().field.props).toMatchObject({
        bare: true,
        showDoneBar: false,
        placeholder: 'Search accounts',
        testID: 'field',
        closeTestID: 'fold',
    });
    expect(parts().overlay.props.style[1]).toBe(band);
});

it('folds back when the keyboard leaves an empty field, and stays open on a query', () => {
    const onQueryChange = jest.fn();
    render({ onQueryChange });
    parts().loupe.props.onPress();
    mockHarness.render();
    parts().field.props.onBlur();
    mockHarness.render();
    expect(parts().style.opacity).toBe(0);
    expect(onQueryChange).toHaveBeenLastCalledWith('');
    onQueryChange.mockClear();
    mockHarness = new ReactHookHarness();
    render({ onQueryChange, query: 'bob' });
    parts().row.props.onLayout(event(0, 320));
    mockHarness.render();
    parts().field.props.onBlur();
    mockHarness.render();
    expect(parts().style.opacity).toBe(1);
    expect(onQueryChange).not.toHaveBeenCalled();
});

it('restores a query only after layout and does not summon the keyboard', () => {
    render({ query: 'TAO' });
    expect(parts().style.opacity).toBe(0);
    parts().row.props.onLayout(event(0, 320));
    parts().trailing.props.onLayout(event(276, 44));
    parts().loupe.props.onLayout(event(0, 44));
    mockHarness.render();
    expect(parts().style).toMatchObject({ width: 320, right: 0, opacity: 1 });
    expect(mockFocus).toHaveBeenLastCalledWith(false);
});

it('folds an open search away when the host takes its loupe off the row', () => {
    const onQueryChange = jest.fn();
    render({ onQueryChange });
    parts().loupe.props.onPress();
    mockHarness.render();
    expect(parts().style.opacity).toBe(1);
    render({ onQueryChange, searchable: false });
    mockHarness.render();
    expect(parts().style.opacity).toBe(0);
    expect(mockBlur).toHaveBeenCalledTimes(1);
    expect(onQueryChange).toHaveBeenLastCalledWith('');
    // Still unsearchable on the next render: nothing more to fold.
    onQueryChange.mockClear();
    render({ onQueryChange, searchable: false });
    expect(onQueryChange).not.toHaveBeenCalled();
});

describe('a query emptied from outside', () => {
    // The picker pattern: the host resets its query when its sheet opens, so a search
    // mounted with last time's query must fold — the user asked for none of it.
    it('folds a search that latched open on a stale mounted query', () => {
        render({ query: '2' });
        parts().row.props.onLayout(event(0, 390));
        mockHarness.render();
        expect(parts().style.opacity).toBe(1);
        render({ query: '' });
        expect(parts().style.opacity).toBe(0);
        expect(parts().overlay.props.pointerEvents).toBe('none');
    });

    it('stays open while the user clears the field by hand, holding its focus', () => {
        render({ query: '' });
        parts().loupe.props.onPress();
        mockHarness.render();
        mockFieldFocused = true;
        render({ query: 'ro' });
        render({ query: '' });
        expect(parts().style.opacity).toBe(1);
    });

    it('does not fold a search just opened by the loupe: empty is not emptied', () => {
        render({ query: '' });
        parts().loupe.props.onPress();
        mockHarness.render();
        // Focus has not arrived yet; the query was never non-empty.
        render({ query: '' });
        expect(parts().style.opacity).toBe(1);
    });

    it('keeps a remounted search open while its query still stands', () => {
        render({ query: '2' });
        parts().row.props.onLayout(event(0, 390));
        mockHarness.render();
        render({ query: '2' });
        expect(parts().style.opacity).toBe(1);
    });
});
