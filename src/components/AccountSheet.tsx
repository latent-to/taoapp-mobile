/**
 * AccountSheet — the shared account switcher for Lite and Pro.
 *
 * Exits that navigate (Manage, Add account, Portfolio) set an intent and run it from
 * onCloseComplete, after the sheet has left the tree.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { SwitchSupersededError } from '@/src/lib/account-switch';
import { truncateAddress } from '@/src/lib/address-format';
import { StyleSheet, Text, TouchableOpacity, View, type ScrollViewInstance } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { shouldShowAccountSearch } from '@/src/lib/account-search-visibility';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountListMark } from '@/src/components/ui/AccountListMark';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { useToast } from '@/src/contexts/ToastContext';
import { useCopyValue } from '@/src/hooks/useCopyValue';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { filterAccounts, sortAccountsByLabel } from '@/src/lib/account-list';
import { isScrolledFromTop, reachableScrollOffset } from '@/src/lib/scroll-edge';
import { navigationRef } from '@/src/navigation/navigationRef';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { AccountBadge } from '@/src/components/ui/AccountBadge';
import { DeferredTail, FIRST_SCREEN_ROWS } from '@/src/components/ui/DeferredTail';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface AccountSheetProps {
    visible: boolean;
    onClose: () => void;
    /**
     * The sheet is gone and nothing took its place — the user picked an account, or backed
     * out. Does not fire when a row navigated somewhere, because then something else did
     * take its place. Lets a caller that opened this sheet put its own back.
     */
    onDismissed?: () => void;
}

export function AccountSheet({ visible, onClose, onDismissed }: AccountSheetProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const wallet = useWallet();
    const proxyMarks = useProxyMarks();
    const { showToast } = useToast();
    const copyValue = useCopyValue();
    const s = styles(colors, layout);
    const [pending, setPending] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const pendingNavRef = useRef<(() => void) | null>(null);
    // With many accounts the active one can sit far below the fold; bring it
    // into view once per opening so the current selection is never hidden.
    const scrollViewRef = useRef<ScrollViewInstance | null>(null);
    const didScrollToActiveRef = useRef(false);
    // The line under Portfolio parts it from the list at rest; once the list runs under it,
    // the list's own edge does. State only when the top is left or reached again.
    const [listScrolled, setListScrolled] = useState(false);
    const listScrolledRef = useRef(false);
    // The last offset reported or asked for, and the list's measured heights: an asked offset
    // is judged by where it can land, again whenever a height changes.
    const listOffsetRef = useRef(0);
    const listSizeRef = useRef({ content: 0, viewport: 0 });
    const judgeListEdge = useCallback(() => {
        const { content, viewport } = listSizeRef.current;
        const scrolled = isScrolledFromTop(
            reachableScrollOffset(listOffsetRef.current, content, viewport)
        );
        if (scrolled === listScrolledRef.current) return;
        listScrolledRef.current = scrolled;
        setListScrolled(scrolled);
    }, []);
    const handleScrollOffset = useCallback(
        (offsetY: number) => {
            listOffsetRef.current = offsetY;
            judgeListEdge();
        },
        [judgeListEdge]
    );
    /** A scroll the sheet makes itself, told to the divider as a finger's would be. */
    const scrollListTo = (y: number) => {
        scrollViewRef.current?.scrollTo({ y, animated: false });
        handleScrollOffset(y);
    };

    // The sheet is mounted for the whole app lifetime, so a slow operation can
    // finish after the user closed and reopened it. Every opening bumps the
    // generation; results from an older one are dropped instead of closing the
    // fresh sheet or painting a stale error into it.
    const generationRef = useRef(0);

    const run = async (key: string, operation: () => Promise<void>) => {
        const generation = generationRef.current;
        const isCurrent = () => generation === generationRef.current;
        setPending(key);
        setError(null);
        try {
            await operation();
            return isCurrent();
        } catch (cause) {
            // A switch another selection superseded is that one's: nothing said.
            if (isCurrent() && !(cause instanceof SwitchSupersededError)) {
                setError(cause instanceof Error ? cause.message : 'Could not update account.');
            }
            return false;
        } finally {
            if (isCurrent()) setPending(null);
        }
    };

    /** Runs an operation and closes the sheet only if it succeeded and is still current. */
    const runAndClose = async (key: string, operation: () => Promise<void>) => {
        if (await run(key, operation)) onClose();
    };

    const handleOpen = useCallback(() => {
        generationRef.current += 1;
        setPending(null);
        setError(null);
        setQuery('');
        pendingNavRef.current = null;
        didScrollToActiveRef.current = false;
        listScrolledRef.current = false;
        listOffsetRef.current = 0;
        setListScrolled(false);
    }, []);

    const revealActiveRow = (y: number) => {
        if (didScrollToActiveRef.current) return;
        didScrollToActiveRef.current = true;
        scrollListTo(Math.max(0, y - spacing.sm));
    };

    /** Close the sheet and run `navigate` only after the sheet is gone. */
    const requestNav = (navigate: () => void) => {
        pendingNavRef.current = navigate;
        onClose();
    };

    const handleCloseComplete = useCallback(() => {
        const navigate = pendingNavRef.current;
        pendingNavRef.current = null;
        if (navigate) {
            navigate();
            return;
        }
        onDismissed?.();
    }, [onDismissed]);

    // Measured, not counted: whether the accounts fit depends on the device and the text size.
    const [listHeights, setListHeights] = useState({ content: 0, viewport: 0 });
    // The rule needs to know which state produced the measurements it is given; it normalises
    // them so the answer cannot depend on its own previous answer.
    const searchShownRef = useRef(false);
    const searchVisible = shouldShowAccountSearch({
        contentHeight: listHeights.content,
        viewportHeight: listHeights.viewport,
        // The loupe sits in the title row: showing it takes nothing from the list.
        searchHeight: 0,
        searchVisible: searchShownRef.current,
        queryActive: query.trim().length > 0,
    });
    searchShownRef.current = searchVisible;

    const visibleAccounts = useMemo(
        () => (visible ? filterAccounts(sortAccountsByLabel(wallet.wallets), query) : []),
        [visible, wallet.wallets, query]
    );

    const handleQueryChange = (value: string) => {
        // Clearing the search brings the active row back; let it be revealed again.
        if (value.trim() === '') didScrollToActiveRef.current = false;
        // A new query reads from its first match, never from where the active row had scrolled.
        else if (value.trim() !== query.trim()) {
            scrollListTo(0);
        }
        setQuery(value);
    };

    // The rows that mount with the sheet: through the active one, which the list opens
    // scrolled to, and a screenful after it — the rest once the sheet settles.
    const activeIndex = visibleAccounts.findIndex(item => item.id === wallet.activeWallet?.id);
    const headCount = Math.max(FIRST_SCREEN_ROWS, activeIndex + 1 + FIRST_SCREEN_ROWS);
    const renderRow = (item: (typeof visibleAccounts)[number], index: number) => {
        const active = wallet.activeWallet?.id === item.id;
        return (
            <React.Fragment key={item.id}>
                {index > 0 && <AccountListDivider />}
                <View
                    onLayout={
                        active ? event => revealActiveRow(event.nativeEvent.layout.y) : undefined
                    }
                >
                    <AccountListRow
                        address={item.address}
                        label={item.label}
                        caption={truncateAddress(item.address)}
                        badge={<AccountBadge wallet={item} proxyMark={proxyMarks(item)} />}
                        selected={active}
                        disabled={pending !== null}
                        onPress={() =>
                            void runAndClose('select-' + item.id, async () => {
                                if (!active) await wallet.switchWallet(item.id);
                            })
                        }
                        accessibilityState={{
                            selected: active,
                            disabled: pending !== null,
                        }}
                        testID={'account-sheet-row-' + item.address}
                        trailing={
                            <View style={s.trailingIcons}>
                                {/* Copy, then the details at the edge: the detail button stands last,
                                    as iOS puts it (Wi-Fi), apart from the row that selects. */}
                                <TouchableOpacity
                                    style={s.iconControl}
                                    disabled={pending !== null}
                                    // The app's one copy: toast, haptic, VoiceOver.
                                    onPress={() =>
                                        void copyValue(item.address).catch(() =>
                                            showToast('Failed to copy address', {
                                                type: 'error',
                                            })
                                        )
                                    }
                                    accessibilityRole="button"
                                    accessibilityLabel={'Copy address of ' + item.label}
                                    accessibilityState={{
                                        disabled: pending !== null,
                                    }}
                                >
                                    <Icon name="copy" role="control" color={colors.text.tertiary} />
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={s.iconControl}
                                    disabled={pending !== null}
                                    onPress={() =>
                                        requestNav(() => {
                                            if (navigationRef.isReady())
                                                navigationRef.navigate('AccountDetails', {
                                                    walletId: item.id,
                                                });
                                        })
                                    }
                                    accessibilityRole="button"
                                    accessibilityLabel={'Account details for ' + item.label}
                                    accessibilityState={{
                                        disabled: pending !== null,
                                    }}
                                    testID={'account-sheet-info-' + item.address}
                                >
                                    <Icon
                                        name="account-details"
                                        role="control"
                                        color={colors.text.tertiary}
                                    />
                                </TouchableOpacity>
                            </View>
                        }
                    />
                </View>
            </React.Fragment>
        );
    };

    // Pinned above the list, so revealing the active account never scrolls it away.
    const allAccountsRow =
        wallet.wallets.length > 1 ? (
            <AccountListRow
                label="Portfolio"
                caption={null}
                avatar={<AccountListMark glyph="portfolio" tone="accent" />}
                disabled={pending !== null}
                onPress={() =>
                    requestNav(() => {
                        if (navigationRef.isReady()) navigationRef.navigate('Portfolio');
                    })
                }
                accessibilityState={{ disabled: pending !== null }}
                testID="account-sheet-portfolio"
                trailing={<Icon name="open" role="control" color={colors.text.tertiary} />}
            />
        ) : null;
    // The head of the list: Portfolio, then the same divider as between the accounts.
    const switcherHeader = allAccountsRow ? (
        <>
            {allAccountsRow}
            <View style={listScrolled && s.dividerHidden}>
                <AccountListDivider />
            </View>
        </>
    ) : undefined;

    // Disabled while an operation is in flight: leaving the sheet mid-switch
    // would let the active wallet change under a screen the user just left.
    const switcherFooter = (
        <View style={s.footer}>
            <TouchableOpacity
                style={[s.primaryButton, pending !== null && s.buttonDisabled]}
                testID="account-sheet-add"
                disabled={pending !== null}
                onPress={() =>
                    requestNav(() => {
                        if (navigationRef.isReady()) navigationRef.navigate('AddAccount');
                    })
                }
                accessibilityRole="button"
                accessibilityLabel="Add account"
                accessibilityState={{ disabled: pending !== null }}
            >
                <Text style={[s.primaryButtonText, pending !== null && s.buttonTextDisabled]}>
                    Add account
                </Text>
            </TouchableOpacity>
            <TouchableOpacity
                style={[s.secondaryButton, pending !== null && s.buttonDisabled]}
                testID="account-sheet-manage"
                disabled={pending !== null}
                onPress={() =>
                    requestNav(() => {
                        if (navigationRef.isReady()) navigationRef.navigate('Accounts');
                    })
                }
                accessibilityRole="button"
                accessibilityLabel="Manage accounts"
                accessibilityState={{ disabled: pending !== null }}
            >
                <Text style={s.secondaryButtonText}>Manage</Text>
            </TouchableOpacity>
        </View>
    );

    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            onOpen={handleOpen}
            onCloseComplete={handleCloseComplete}
            title="Accounts"
            titleSearch={
                searchVisible
                    ? {
                          query,
                          onQueryChange: handleQueryChange,
                          placeholder: 'Search accounts',
                          loupeLabel: 'Search accounts',
                          loupeTestID: 'account-sheet-search',
                          fieldTestID: 'account-sheet-search-field',
                          clearTestID: 'account-sheet-search-close',
                      }
                    : undefined
            }
            header={switcherHeader}
            headerGap={0}
            footer={switcherFooter}
            footerKeyboardGap={layout.screenPadding}
            scrollViewRef={scrollViewRef}
            onScrollOffset={handleScrollOffset}
            onScrollViewLayout={height => {
                listSizeRef.current = { ...listSizeRef.current, viewport: height };
                judgeListEdge();
                setListHeights(current =>
                    current.viewport === height ? current : { ...current, viewport: height }
                );
            }}
            onContentHeightChange={height => {
                listSizeRef.current = { ...listSizeRef.current, content: height };
                judgeListEdge();
                setListHeights(current =>
                    current.content === height ? current : { ...current, content: height }
                );
            }}
            keyboardAvoiding
        >
            <View testID="account-sheet">
                <>
                    {visibleAccounts.slice(0, headCount).map(renderRow)}
                    {/* Below the fold, once the sheet settles: their mount never delays its slide. */}
                    {visibleAccounts.length > headCount && (
                        <DeferredTail>
                            {visibleAccounts
                                .slice(headCount)
                                .map((item, at) => renderRow(item, headCount + at))}
                        </DeferredTail>
                    )}
                    {visibleAccounts.length === 0 && (
                        <Text style={s.empty}>
                            {query.trim()
                                ? `No accounts match “${query.trim()}”.`
                                : 'No accounts yet.'}
                        </Text>
                    )}
                    {error && (
                        <Text style={s.error} testID="account-sheet-error">
                            {error}
                        </Text>
                    )}
                </>
            </View>
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // Hidden, not removed: the line keeps its height, so nothing under it moves.
        dividerHidden: { opacity: 0 },
        trailingIcons: { flexDirection: 'row', alignItems: 'center' },
        iconControl: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        footer: { flexDirection: 'row', gap: spacing.sm },
        primaryButton: {
            flex: 1,
            minHeight: componentSizes.touchTarget,
            borderRadius: layout.radius.control,
            backgroundColor: colors.accent.primary,
            alignItems: 'center',
            justifyContent: 'center',
        },
        primaryButtonText: {
            fontFamily: typography.fontFamily.semiBold,
            fontSize: typography.fontSize.sm,
            color: colors.background.primary,
        },
        secondaryButton: {
            minHeight: componentSizes.touchTarget,
            borderRadius: layout.radius.control,
            paddingHorizontal: spacing.lg,
            backgroundColor: colors.background.tertiary,
            alignItems: 'center',
            justifyContent: 'center',
        },
        secondaryButtonText: {
            fontFamily: typography.fontFamily.medium,
            fontSize: typography.fontSize.sm,
            color: colors.text.primary,
        },
        buttonDisabled: { backgroundColor: colors.background.tertiary },
        buttonTextDisabled: { color: colors.text.tertiary },
        error: {
            ...textStyles(colors).caption,
            color: colors.status.error,
            marginTop: spacing.sm,
        },
        empty: { ...textStyles(colors).caption, textAlign: 'center', paddingVertical: spacing.xl },
    })
);
