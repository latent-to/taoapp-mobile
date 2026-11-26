import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
    FlatList,
    Keyboard,
    KeyboardAvoidingView,
    Platform,
    RefreshControl,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { TwoPane } from '@/src/components/ui/TwoPane';
import { useListDetail } from '@/src/hooks/useListDetail';
import { useTwoPane } from '@/src/hooks/useWindowLayout';
import type { StackNavigationProp } from '@react-navigation/stack';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ActionSearchHeader } from '@/src/components/ui/ActionSearchHeader';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { FilterChips } from '@/src/components/ui/FilterChips';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import { shouldShowAccountSearch } from '@/src/lib/account-search-visibility';
import { useActionModals } from '@/src/contexts/action-modals';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useAccountActionsHost } from '@/src/hooks/useAccountActionsHost';
import { useInlineRename } from '@/src/hooks/useInlineRename';
import { useRecoveryPackage } from '@/src/hooks/useRecoveryPackage';
import { useWallet } from '@/src/hooks/useWallet';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { ACCOUNTS_READS, usePendingAccounts } from '@/src/hooks/usePendingAccounts';
import {
    ACCOUNT_FILTER_ORDER,
    ACCOUNT_FILTER_WORDS,
    accountFilterChips,
    accountFilterTags,
    filterAccounts,
    filterAccountsByKinds,
    sortAccountsByLabel,
    type AccountFilterTagsOf,
} from '@/src/lib/account-list';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type BadgeKind,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { isShownInPortfolio, type StoredWallet } from '@/src/types/wallet';
import {
    AccountBadge,
    accountBadgeSpeech,
    describeAccountBadge,
} from '@/src/components/ui/AccountBadge';
import { AccountActionsSheet } from '@/src/components/AccountActionsSheet';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

const NO_KINDS: ReadonlySet<BadgeKind> = new Set();
// The account last chosen this session: the second pane opens on it again, while it is listed.
let lastChosenAccount: string | null = null;
const accountsWords = (count: number) => `${count} ${count === 1 ? 'account' : 'accounts'}`;

export function AccountsScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'Accounts'>>();
    const wallet = useWallet();
    const proxyMarks = useProxyMarks();
    // What waits on chain for each account, for what a removal leaves waiting: the views alone,
    // read as the Pending pages read them; what the chain no longer holds is let go here too.
    // A pull reads them now, with their proxy relations: one the chain no longer holds is found
    // Not found at once.
    const {
        views: pendingViews,
        pull,
        pulling,
    } = usePendingAccounts(wallet.wallets, ACCOUNTS_READS);
    const { openAddAccount } = useActionModals();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const [query, setQuery] = useState('');
    // The kinds the list is filtered by (`FilterChips`): its kind as the badge says it, and
    // Proxy where the account is the real of relations. Counted over the whole list, so no chip
    // moves while typing and a filter alone never empties the list.
    const tagsOf = useMemo<AccountFilterTagsOf>(
        () => item =>
            accountFilterTags(describeAccountBadge(item, false)?.kind ?? null, proxyMarks(item)),
        [proxyMarks]
    );
    const chips = useMemo(
        () =>
            accountFilterChips(wallet.wallets, tagsOf).map(chip => ({
                key: chip.kind,
                label: ACCOUNT_FILTER_WORDS[chip.kind],
                count: chip.count,
            })),
        [wallet.wallets, tagsOf]
    );
    // Its own until the page is left. A chosen kind the list no longer holds is let go, not
    // kept hidden: an account of it added later would bring the filter back on by itself.
    const [kinds, setKinds] = useState<ReadonlySet<BadgeKind>>(NO_KINDS);
    const chosen = useMemo(
        () => new Set([...kinds].filter(kind => chips.some(chip => chip.key === kind))),
        [kinds, chips]
    );
    useEffect(() => {
        if (chosen.size !== kinds.size) setKinds(chosen);
    }, [chosen, kinds]);
    // Every account the network in view shows stays listed, those hidden from the portfolio
    // too: each renamed and removed from here as on its own page. Only the person's own query
    // and chips narrow it.
    const queryMatches = useMemo(
        () => filterAccounts(sortAccountsByLabel(wallet.wallets), query),
        [wallet.wallets, query]
    );
    const visibleAccounts = useMemo(
        () => filterAccountsByKinds(queryMatches, chosen, tagsOf),
        [queryMatches, chosen, tagsOf]
    );
    // A new query or filter shows its matches from the first one, as the sheet does.
    const listRef = useRef<FlatList<StoredWallet>>(null);
    const toTop = () => listRef.current?.scrollToOffset({ offset: 0, animated: false });
    const changeQuery = (next: string) => {
        if (next.trim() !== query.trim()) toTop();
        setQuery(next);
    };
    const toggleKind = (key: BadgeKind | 'all') => {
        if (key === 'all' && chosen.size === 0) return;
        toTop();
        if (key === 'all') return setKinds(NO_KINDS);
        const next = new Set(chosen);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        setKinds(next);
    };
    // The account whose name is edited in its own row (`useInlineRename`), left once its row
    // leaves the list.
    const {
        renaming,
        start: startRename,
        change: changeName,
        finish: finishRename,
        focus: renameFocus,
    } = useInlineRename(visibleAccounts);
    // The account's actions sheet, and where its rows lead (`useAccountActionsHost`).
    const recovery = useRecoveryPackage();
    const actions = useAccountActionsHost({
        rename: startRename,
        recovery,
    });
    // On a window with room the chosen account's actions stand beside the list, as a page.
    // On a fold they become the sheet a phone opens, and
    // unfolding closes that sheet again (`useListDetail`).
    const twoPane = useTwoPane();
    const focused = useIsFocused();
    const [chosenId, setChosenId] = useState<string | null>(() => lastChosenAccount);
    const chosenAccount = wallet.wallets.some(item => item.id === chosenId) ? chosenId : null;
    const chooseAccount = (id: string | null) => {
        lastChosenAccount = id;
        setChosenId(id);
    };
    // The account the sheet shows until it has fully gone: the pane waits for it, never drawing the
    // same rows while the sheet still slides away.
    const [sheetShows, setSheetShows] = useState<string | null>(null);
    if (actions.actionsFor !== null && sheetShows !== actions.actionsFor)
        setSheetShows(actions.actionsFor);
    const openActions = (id: string) => {
        actions.open(id);
        return id;
    };
    const { opened } = useListDetail({
        twoPane,
        enabled: true,
        chosen: chosenAccount,
        open: id => (focused ? openActions(id) : null),
        close: id => {
            if (actions.actionsFor === id) actions.close();
        },
    });
    // Once the keyboard is up, the row being renamed moves to the top of the list, clear of it
    // (as far as the list scrolls: the last rows stop at its end).
    const renamingId = renaming?.id ?? null;
    useEffect(() => {
        if (renamingId === null) return;
        const shown = Keyboard.addListener('keyboardDidShow', () => {
            const index = visibleAccounts.findIndex(item => item.id === renamingId);
            if (index >= 0)
                listRef.current?.scrollToIndex({ index, viewPosition: 0, animated: true });
        });
        return () => shown.remove();
    }, [renamingId, visibleAccounts]);
    // Same measured rule as the account sheet: the loupe appears when the list outgrows the
    // screen. It sits in the header, so showing it takes nothing from the list; the chips come
    // with it and take their own height, counted only while they are drawn — they can stay
    // away while the loupe is there, and a height kept from before would flip the measure.
    const [listHeights, setListHeights] = useState({ content: 0, viewport: 0, chips: 0 });
    const searchShownRef = useRef(false);
    const chipsShownRef = useRef(false);
    const searchVisible = shouldShowAccountSearch({
        contentHeight: listHeights.content,
        viewportHeight: listHeights.viewport,
        searchHeight: chipsShownRef.current ? listHeights.chips : 0,
        searchVisible: searchShownRef.current,
        queryActive: query.trim().length > 0 || chosen.size > 0,
    });
    searchShownRef.current = searchVisible;
    // Only where a chip would narrow the list; a chosen kind keeps them.
    const chipsVisible =
        searchVisible &&
        (chosen.size > 0 || chips.some(chip => chip.count < wallet.wallets.length));
    chipsShownRef.current = chipsVisible;
    // Management keeps its header pinned above the account list; the search folds into it.
    const header = (
        <ActionSearchHeader
            title="Manage accounts"
            testID="AccountsTitle"
            placeholder="Search accounts"
            query={query}
            onQueryChange={changeQuery}
            actions={[]}
            onBack={() => navigation.goBack()}
            searchable={searchVisible && wallet.wallets.length > 0}
            searchTestID="accounts-search"
            fieldTestID="accounts-search-field"
            clearTestID="accounts-search-close"
        />
    );

    const list = (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <KeyboardAvoidingView
                style={s.flex}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                {header}
                {chipsVisible && (
                    <View
                        onLayout={event => {
                            const { height } = event.nativeEvent.layout;
                            setListHeights(current =>
                                current.chips === height ? current : { ...current, chips: height }
                            );
                        }}
                    >
                        <FilterChips
                            chips={chips}
                            chosen={chosen}
                            total={wallet.wallets.length}
                            countWords={accountsWords}
                            onToggle={toggleKind}
                            // While a row is renamed, the list stays as it is under its field.
                            disabled={renaming !== null}
                            testID="accounts-filter"
                        />
                    </View>
                )}
                <FlatList
                    ref={listRef}
                    onLayout={event => {
                        const { height } = event.nativeEvent.layout;
                        setListHeights(current =>
                            current.viewport === height ? current : { ...current, viewport: height }
                        );
                    }}
                    onContentSizeChange={(_width, height) =>
                        setListHeights(current =>
                            current.content === height ? current : { ...current, content: height }
                        )
                    }
                    data={visibleAccounts}
                    keyExtractor={item => item.id}
                    contentContainerStyle={s.container}
                    refreshControl={
                        <RefreshControl
                            refreshing={pulling}
                            onRefresh={pull}
                            tintColor={colors.accent.primary}
                            colors={[colors.accent.primary]}
                        />
                    }
                    ItemSeparatorComponent={AccountListDivider}
                    keyboardShouldPersistTaps="handled"
                    renderItem={({ item }) => {
                        const active = wallet.activeWallet?.id === item.id;
                        const hidden = !isShownInPortfolio(item);
                        const isRenaming = renaming?.id === item.id;
                        return (
                            // The whole row opens the actions for this account; while one is
                            // renamed, its field is the row and the others wait.
                            <AccountListRow
                                address={item.address}
                                label={item.label}
                                labelContent={
                                    isRenaming ? (
                                        <AppTextInput
                                            ref={renameFocus}
                                            value={renaming.value}
                                            onChangeText={changeName}
                                            onSubmitEditing={finishRename}
                                            onBlur={finishRename}
                                            returnKeyType="done"
                                            selectTextOnFocus
                                            underlineColorAndroid="transparent"
                                            style={s.nameInput}
                                            accessibilityLabel={'New name for ' + item.label}
                                            testID="account-rename-input"
                                        />
                                    ) : undefined
                                }
                                // Its kind as icons before the address, as in the Accounts sheet.
                                badge={<AccountBadge wallet={item} proxyMark={proxyMarks(item)} />}
                                selected={active}
                                disabled={renaming !== null && !isRenaming}
                                accessible={isRenaming ? false : undefined}
                                onPress={
                                    isRenaming
                                        ? undefined
                                        : twoPane
                                          ? () => chooseAccount(item.id)
                                          : () => {
                                                chooseAccount(item.id);
                                                opened(openActions(item.id));
                                            }
                                }
                                // A closed eye before ⋯ marks an account kept out of the portfolio;
                                // ⋯ is a mark, the row the one control.
                                trailing={
                                    isRenaming ? (
                                        <HeaderIconButton
                                            icon="done"
                                            label="Save name"
                                            active
                                            onPress={finishRename}
                                            testID="account-rename-save"
                                        />
                                    ) : (
                                        <View style={s.trailing}>
                                            {hidden && (
                                                <Icon
                                                    name="hidden-account"
                                                    role="inline"
                                                    color={colors.text.tertiary}
                                                />
                                            )}
                                            <Icon
                                                name="more"
                                                role="control"
                                                color={colors.text.tertiary}
                                            />
                                        </View>
                                    )
                                }
                                accessibilityLabel={[
                                    item.label,
                                    accountBadgeSpeech({
                                        wallet: item,
                                        form: 'icon',
                                        proxyMark: proxyMarks(item),
                                    }),
                                    active ? 'active' : null,
                                    hidden ? 'hidden from portfolio' : null,
                                ]
                                    .filter(Boolean)
                                    .join(', ')}
                                accessibilityHint="Opens the account's actions"
                                accessibilityState={{ selected: active }}
                                testID={'account-row-' + item.id}
                            />
                        );
                    }}
                    ListEmptyComponent={
                        // The query matches only outside the chips: say so, and the way back.
                        chosen.size > 0 && queryMatches.length > 0 ? (
                            <View style={s.emptyFiltered}>
                                <Text style={s.empty}>
                                    {`No ${ACCOUNT_FILTER_ORDER.filter(kind => chosen.has(kind))
                                        .map(kind => ACCOUNT_FILTER_WORDS[kind])
                                        .join(' or ')} accounts match “${query.trim()}”.`}
                                </Text>
                                <AppButton
                                    label="Show all"
                                    variant="neutral"
                                    onPress={() => toggleKind('all')}
                                    testID="accounts-filter-show-all"
                                />
                            </View>
                        ) : (
                            <Text style={s.empty}>
                                {query.trim()
                                    ? `No accounts match “${query.trim()}”.`
                                    : 'No accounts yet.'}
                            </Text>
                        )
                    }
                />
                {
                    <ScreenFooter>
                        <TouchableOpacity
                            style={s.addButton}
                            testID="accounts-add-button"
                            // A new account is seen whatever its kind.
                            onPress={() => {
                                setKinds(NO_KINDS);
                                openAddAccount();
                            }}
                            accessibilityRole="button"
                            accessibilityLabel="Add account"
                        >
                            <Text style={s.addButtonText}>Add account</Text>
                        </TouchableOpacity>
                    </ScreenFooter>
                }
            </KeyboardAvoidingView>
        </ScreenWrapper>
    );

    return (
        <>
            <TwoPane
                twoPane={twoPane}
                list={list}
                detail={
                    // One copy of the rows at a time: while a fold hands them between the sheet
                    // and the pane, the pane waits for the sheet to go.
                    chosenAccount && actions.ready && sheetShows !== chosenAccount ? (
                        <AccountActionsSheet
                            // Its own state per account: another account opens on its menu from
                            // the first frame, as a sheet does.
                            key={chosenAccount}
                            presentation="pane"
                            walletId={chosenAccount}
                            host="manage"
                            onClose={() => chooseAccount(null)}
                            onLead={actions.follow}
                            pendingViews={pendingViews}
                            recovery={recovery}
                        />
                    ) : chosenAccount ? (
                        // The rows wait for the package, as the sheet does (none grows under the
                        // finger once it is read, `useAccountActionsHost`), or for the sheet.
                        <ScreenWrapper backgroundColor={colors.background.primary}>
                            <></>
                        </ScreenWrapper>
                    ) : (
                        <ScreenWrapper backgroundColor={colors.background.primary}>
                            <PageMessage text="Choose an account" testID="accounts-pane-empty" />
                        </ScreenWrapper>
                    )
                }
            />
            <AccountActionsSheet
                walletId={actions.actionsFor}
                host="manage"
                onClose={actions.close}
                onClosed={() => setSheetShows(null)}
                onLead={actions.follow}
                pendingViews={pendingViews}
                recovery={recovery}
            />
        </>
    );
}
const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        flex: { flex: 1 },
        container: { paddingBottom: spacing.xl },
        trailing: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        nameInput: { ...textStyles(colors).rowTitle, padding: 0 },
        addButton: {
            minHeight: componentSizes.touchTarget,
            borderRadius: layout.radius.control,
            backgroundColor: colors.accent.primary,
            alignItems: 'center',
            justifyContent: 'center',
        },
        addButtonText: {
            fontFamily: typography.fontFamily.semiBold,
            fontSize: typography.fontSize.sm,
            color: colors.background.primary,
        },
        empty: { ...textStyles(colors).body, textAlign: 'center', paddingVertical: spacing.xl },
        emptyFiltered: { alignItems: 'center' },
    })
);
