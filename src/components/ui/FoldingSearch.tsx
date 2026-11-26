import React, { useEffect, useRef, useState } from 'react';
import {
    View,
    StyleSheet,
    type LayoutChangeEvent,
    type LayoutRectangle,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import Animated, { useReducedMotion } from 'react-native-reanimated';
import { SearchField } from './SearchField';
import { HeaderIconButton } from './HeaderIconButton';
import { useFocusAfterMount } from './KeyboardDoneBar';
import { componentSizes, searchFoldMs } from '@/src/theme';

/** What a host gets to draw its folded row with. */
export interface FoldingSearchFold {
    /** The loupe, for the host to set among its trailing controls. */
    loupe: React.ReactNode;
    /** The layout of the run of controls the loupe sits in, whose right edge is the row's. */
    onTrailingLayout: (event: LayoutChangeEvent) => void;
}

export interface FoldingSearchProps {
    query: string;
    onQueryChange: (value: string) => void;
    placeholder: string;
    loupeLabel: string;
    loupeTestID?: string;
    fieldTestID?: string;
    clearTestID?: string;
    /** Where the open field lies over the row; the row's full height by default. */
    fieldBand?: StyleProp<ViewStyle>;
    /** False folds an open search away: the host has taken its loupe off the row. */
    searchable?: boolean;
    children: (fold: FoldingSearchFold) => React.ReactNode;
}

/**
 * A search folded up inside a loupe: tapped, the field unrolls from the loupe's frame over
 * the whole row and takes the keyboard; its ✕, or leaving it empty, folds it back. The
 * folded row is only ever faded, never unmounted, and the open search is an overlay: the
 * row keeps its height, so nothing below moves a pixel. CSS transitions carry the motion
 * on the UI thread; with Reduce Motion the states simply swap.
 */
export function FoldingSearch({
    query,
    onQueryChange,
    placeholder,
    loupeLabel,
    loupeTestID,
    fieldTestID,
    clearTestID,
    fieldBand,
    searchable = true,
    children,
}: FoldingSearchProps) {
    // A query that outlived a remount (the header leaves the screen in landscape) keeps the
    // search open, so the list is never filtered with nothing on screen saying why.
    const [isSearching, setIsSearching] = useState(() => query !== '');
    // Only a person opening the search summons the keyboard; a remount does not.
    const [focusRequested, setFocusRequested] = useState(false);
    const reducedMotion = useReducedMotion();
    const motionMs = reducedMotion ? 0 : searchFoldMs;
    const [rowWidth, setRowWidth] = useState(0);
    const [trailingWidth, setTrailingWidth] = useState(0);
    const [loupeFrame, setLoupeFrame] = useState<LayoutRectangle | null>(null);
    // The loupe is a direct child of the trailing run, whose right edge is flush with the
    // row's. Both frames come from layout, including any gaps or (?).
    const collapsedRight = loupeFrame ? trailingWidth - loupeFrame.x - loupeFrame.width : 0;
    // A tap on the loupe always opens; a search restored by a remount waits for the row's
    // width, so it never shows as a sliver for a frame.
    const searchVisible = isSearching && (focusRequested || rowWidth > 0);
    const searchFocusRef = useFocusAfterMount(searchVisible && focusRequested);

    const closeSearch = () => {
        // The field stays mounted under the row, so it has to give the keyboard up too: a
        // hidden field that keeps focus would go on filtering the list.
        searchFocusRef.current?.blur();
        setFocusRequested(false);
        setIsSearching(false);
        onQueryChange('');
    };

    useEffect(() => {
        if (!searchable && isSearching) closeSearch();
        // Only the loupe going away folds the field.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [searchable]);

    // A host that empties the query from outside — each opening of a picker starts from the
    // whole list — folds the search with it. Only that transition folds: an open search is
    // empty too, and clearing by hand holds the field's focus, so neither is touched. Without
    // this, a search mounted with last time's query latched open and stayed open, empty, once
    // the host's reset landed.
    const lastQuery = useRef(query);
    useEffect(() => {
        const emptied = lastQuery.current !== '' && query === '';
        lastQuery.current = query;
        if (emptied && isSearching && !searchFocusRef.current?.isFocused()) {
            setFocusRequested(false);
            setIsSearching(false);
        }
        // The transition alone decides; isSearching is read, not watched.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [query]);

    const loupe = (
        <HeaderIconButton
            testID={loupeTestID}
            icon="search"
            onLayout={event => setLoupeFrame(event.nativeEvent.layout)}
            onPress={() => {
                setFocusRequested(true);
                setIsSearching(true);
            }}
            label={loupeLabel}
        />
    );

    return (
        <View style={styles.row} onLayout={event => setRowWidth(event.nativeEvent.layout.width)}>
            <Animated.View
                pointerEvents={searchVisible ? 'none' : 'auto'}
                accessibilityElementsHidden={searchVisible}
                importantForAccessibility={searchVisible ? 'no-hide-descendants' : 'auto'}
                style={{
                    opacity: searchVisible ? 0 : 1,
                    transitionProperty: 'opacity',
                    transitionDuration: motionMs / 2,
                }}
            >
                {children({
                    loupe,
                    onTrailingLayout: event => setTrailingWidth(event.nativeEvent.layout.width),
                })}
            </Animated.View>

            <Animated.View
                pointerEvents={searchVisible ? 'auto' : 'none'}
                accessibilityElementsHidden={!searchVisible}
                importantForAccessibility={searchVisible ? 'auto' : 'no-hide-descendants'}
                style={[
                    styles.field,
                    fieldBand ?? styles.fullHeight,
                    {
                        width: searchVisible
                            ? Math.max(rowWidth, componentSizes.touchTarget)
                            : (loupeFrame?.width ?? componentSizes.touchTarget),
                        right: searchVisible ? 0 : collapsedRight,
                        opacity: searchVisible ? 1 : 0,
                        transitionProperty: ['width', 'right', 'opacity'],
                        transitionDuration: [motionMs, motionMs, motionMs / 2],
                        transitionTimingFunction: 'ease-out',
                    },
                ]}
            >
                <SearchField
                    bare
                    showDoneBar={false}
                    value={query}
                    onChangeText={onQueryChange}
                    placeholder={placeholder}
                    testID={fieldTestID}
                    inputRef={searchFocusRef}
                    onClose={closeSearch}
                    closeTestID={clearTestID}
                    onBlur={() => {
                        // An empty field the keyboard has left is an abandoned search: put
                        // the row back, as the close button would.
                        if (query.trim() === '') closeSearch();
                    }}
                />
            </Animated.View>
        </View>
    );
}

const styles = StyleSheet.create({
    row: {
        position: 'relative',
    },
    field: {
        position: 'absolute',
        justifyContent: 'center',
        overflow: 'hidden',
    },
    fullHeight: {
        top: 0,
        bottom: 0,
    },
});
