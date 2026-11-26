jest.mock('../ScreenHeader', () => ({ ScreenHeader: 'ScreenHeader' }));
jest.mock('../HeaderIconButton', () => ({ HeaderIconButton: 'HeaderIconButton' }));
jest.mock('../FoldingSearch', () => ({ FoldingSearch: 'FoldingSearch' }));

import { ActionSearchHeader } from '../ActionSearchHeader';

const onTrailingLayout = jest.fn();

function render(
    searchTestID?: string,
    extra: { searchable?: boolean; testID?: string; fieldTestID?: string } = {}
) {
    const onQueryChange = jest.fn();
    const onBack = jest.fn();
    const onPress = jest.fn();
    const search = ActionSearchHeader({
        title: 'Validators',
        placeholder: 'Search by name or hotkey...',
        query: 'TAO',
        onQueryChange,
        actions: [{ key: 'star', icon: 'favorite', label: 'Watch', onPress }],
        onBack,
        help: 'basket',
        searchTestID,
        ...extra,
    });
    const header = search.props.children({ loupe: 'Loupe', onTrailingLayout });
    return { search, header, onQueryChange, onBack, onPress };
}

it('folds its search with the shared mechanics, the loupe first among the actions', () => {
    const { search, header, onQueryChange, onBack, onPress } = render();
    expect(search.type).toBe('FoldingSearch');
    expect(search.props).toMatchObject({
        query: 'TAO',
        onQueryChange,
        placeholder: 'Search by name or hotkey...',
        loupeLabel: 'Search',
        loupeTestID: 'search-input',
        clearTestID: 'clear-search-button',
    });
    // Over the whole header: the field takes the row's own height.
    expect(search.props.fieldBand).toBeUndefined();
    expect(header.type).toBe('ScreenHeader');
    expect(header.props).toMatchObject({ title: 'Validators', onBack, help: 'basket' });
    // The loupe collapses into the run of actions, which ScreenHeader measures.
    expect(header.props.onActionsLayout).toBe(onTrailingLayout);
    const [loupe, actions] = header.props.actions.props.children;
    expect(loupe).toBe('Loupe');
    expect(actions).toHaveLength(1);
    expect(actions[0].type).toBe('HeaderIconButton');
    expect(actions[0].key).toBe('star');
    expect(actions[0].props).toEqual({ icon: 'favorite', label: 'Watch', onPress });
});

it('leaves the loupe out where there is nothing to search, and hands the title its test id', () => {
    const { search, header } = render(undefined, { searchable: false, testID: 'AccountsTitle' });
    const [loupe, actions] = header.props.actions.props.children;
    expect(loupe).toBe(false);
    // An open field folds with its loupe.
    expect(search.props.searchable).toBe(false);
    expect(actions).toHaveLength(1);
    expect(header.props.testID).toBe('AccountsTitle');
    // Searchable unless a screen says otherwise.
    expect(render().header.props.actions.props.children[0]).toBe('Loupe');
    expect(render().search.props.searchable).toBe(true);
});

it('keeps a screen its own loupe and field test ids', () => {
    expect(render('ValidatorsSearchInput').search.props.loupeTestID).toBe('ValidatorsSearchInput');
    expect(render(undefined, { fieldTestID: 'field' }).search.props.fieldTestID).toBe('field');
});
