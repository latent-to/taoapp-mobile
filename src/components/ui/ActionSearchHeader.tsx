import React from 'react';
import { ScreenHeader } from './ScreenHeader';
import { FoldingSearch } from './FoldingSearch';
import { HeaderIconButton, type HeaderIconButtonProps } from './HeaderIconButton';
import type { HelpTopicId } from '@/src/lib/help-topics';

/** One header action: an icon from the set, or a text glyph for the currency τ/$. */
export interface HeaderIconAction extends Omit<HeaderIconButtonProps, 'onPress' | 'label'> {
    key: string;
    onPress: () => void;
    label: string;
}

interface ActionSearchHeaderProps {
    title: string;
    placeholder: string;
    query: string;
    onQueryChange: (value: string) => void;
    /** The buttons to the right of the loupe, drawn by the header in its one style. */
    actions: HeaderIconAction[];
    /** Shows a back chevron before the title, exactly as `ScreenHeader` draws it. */
    onBack?: () => void;
    /** The screen's `(?)`, after the buttons, exactly as `ScreenHeader` draws it. */
    help?: HelpTopicId;
    /** False keeps the loupe away — a list short enough to read whole has nothing to search. */
    searchable?: boolean;
    /** The title's, as `ScreenHeader` takes it. */
    testID?: string;
    searchTestID?: string;
    fieldTestID?: string;
    clearTestID?: string;
}

/**
 * The screen header Subnets and Discover share: a title, a row of quiet glyph buttons —
 * a mode that is ON says so in the accent, its glyph filled — and a
 * search folded up inside the loupe (`FoldingSearch`), unrolling over the whole header.
 */
export function ActionSearchHeader({
    title,
    placeholder,
    query,
    onQueryChange,
    actions,
    onBack,
    help,
    searchable = true,
    testID,
    searchTestID = 'search-input',
    fieldTestID,
    clearTestID = 'clear-search-button',
}: ActionSearchHeaderProps) {
    return (
        <FoldingSearch
            query={query}
            onQueryChange={onQueryChange}
            placeholder={placeholder}
            loupeLabel="Search"
            loupeTestID={searchTestID}
            fieldTestID={fieldTestID}
            clearTestID={clearTestID}
            searchable={searchable}
        >
            {({ loupe, onTrailingLayout }) => (
                <ScreenHeader
                    title={title}
                    testID={testID}
                    onBack={onBack}
                    help={help}
                    onActionsLayout={onTrailingLayout}
                    actions={
                        <>
                            {searchable && loupe}
                            {actions.map(({ key, ...action }) => (
                                <HeaderIconButton key={key} {...action} />
                            ))}
                        </>
                    }
                />
            )}
        </FoldingSearch>
    );
}
