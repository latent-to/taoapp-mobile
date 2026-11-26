/**
 * Swap — the Swap tab, the one place a trade is made. Buy and Sell elsewhere land
 * here with the pair as route params. The form is only active while the tab is
 * focused: frozen underneath another tab it must not keep quoting.
 *
 * Each visit is one trade. Leaving the tab — for another tab, or for a page pushed over
 * it — ends the trade on the form, and coming back starts a new one. What happens on top
 * of the page without leaving it keeps the trade: the account sheet, an explanation, a
 * picker, a trip to the wallet app to sign. A trade already sent is not the form's to
 * lose: its journal outlives the page.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useChainLoadingLabel } from '@/src/hooks/useChainLoadingLabel';
import { useIsFocused, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { Keyboard, Platform, StyleSheet, View } from 'react-native';
import { TwoPane } from '@/src/components/ui/TwoPane';
import { ActivityPage } from '@/src/screens/ActivityScreen';
import { useTwoPane } from '@/src/hooks/useWindowLayout';
import { AccountHeaderRow } from '@/src/components/AccountHeaderRow';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { useSavantSubject } from '@/src/components/savant/savant-dock-state';
import type { AskSavantSubnet } from '@/src/lib/ask-savant';
import { SwapForm } from '@/src/components/swap/SwapForm';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { SwapControllerProvider } from '@/src/contexts/SwapController';
import type { ModeTabParamList } from '@/src/navigation/ModeTabNavigator';
import { afterTabLeave } from '@/src/navigation/tab-switch';
import { useActionModals } from '@/src/contexts/action-modals';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useWallet } from '@/src/hooks/useWallet';
import { useTaoUsdEntry } from '@/src/hooks/useTaoUsdEntry';
import { useFastAlphaPrices } from '@/src/contexts/AlphaPricesContext';
import { resolveConnectWalletDestination } from '@/src/lib/connect-wallet-prompt';
import { resolveSwapPageStatus, shouldShowSwapHeaderBalance } from '@/src/lib/swap/page-status';
import { headerFreeBalanceText, usdPerTao } from '@/src/lib/swap/usd-mode';
import { servesBackend } from '@/src/backendless/availability';

export function SwapScreen() {
    const isFocused = useIsFocused();
    // The spot moves with every block: while the form is on screen its prices are read fast.
    useFastAlphaPrices(isFocused);
    const { openAccountSheet, openAddAccount } = useActionModals();
    const {
        usdMode,
        usdHydrated: isUsdHydrated,
        usdAvailable,
        taoUsdPrice,
        fx,
        fiat,
        fresh: taoUsdFresh,
        changeUsdMode,
    } = useTaoUsdEntry();
    const [swapUsdDisplayActive, setSwapUsdDisplayActive] = useState(false);
    // The pair's subnet, for the Ask Savant questions: the bar sits outside the form.
    const [savantSubnet, setSavantSubnet] = useState<AskSavantSubnet | null>(null);
    // The Ask Savant dock over the tab bar asks about the pair's subnet.
    useSavantSubject('Swap', 'swap', savantSubnet);
    const {
        unstakedRao,
        refresh,
        hasVisibleWalletSnapshot,
        snapshotAddress,
        chainErrorGeneration,
        screenerFailed,
        screenerObservedAt,
    } = usePortfolio();
    const { hasVisibleSubnetTradeData, subnetTradeErrorGeneration, retrySubnetTradeItems } =
        useSubtensor();
    const { capabilities, generation } = useNetwork();
    const { wallets, activeWallet, isHydrated } = useWallet();
    // The free TAO the swap itself reads (SwapController's freeTaoRao), rounded down like
    // the card's own balance, so the header and "You pay" never disagree by a digit.
    const headerFreeRao = unstakedRao;
    const headerFiatRate = usdPerTao(taoUsdPrice, fx);

    // One trade per visit: the visit epoch below tells the controller to start the
    // trade over in place. Counted on leaving rather than on arriving, so the reset has
    // landed while the tab is hidden, before the page is seen again — and, left for another
    // tab, only once the switch's movement has carried the page away (`afterTabLeave`):
    // counted on the tap, the trade would be cleared on the page still in view.
    // A reset, not a remount: tearing the tree down cost the arrival 1-2.5s of mount.
    const navigation = useNavigation();
    const [visit, setVisit] = useState(0);

    // A Buy, Sell or wallet-tile tap arrives as route params. The request prefills
    // exactly one visit: the id of the request last served survives the blur, so
    // coming back to the tab by hand starts clean instead of on the old pair.
    const route = useRoute<RouteProp<ModeTabParamList, 'Swap'>>();
    const requestId = route.params?.requestId ?? 0;
    const servedRequestId = useRef(0);
    const request = requestId > servedRequestId.current ? route.params : undefined;
    const latestRequestId = useRef(requestId);
    latestRequestId.current = requestId;

    useEffect(
        () =>
            navigation.addListener('blur', () => {
                // The request served is the one on the page as it is left: one that arrives
                // while the tab is still moving away belongs to the next visit.
                const served = latestRequestId.current;
                afterTabLeave(navigation, route.key, () => {
                    servedRequestId.current = served;
                    setVisit(count => count + 1);
                });
            }),
        [navigation, route.key]
    );

    // No modal is open here, so the account sheet can be opened directly.
    const requestAccountSheet = useCallback(() => {
        if (resolveConnectWalletDestination(wallets.length) === 'add') openAddAccount();
        else openAccountSheet();
    }, [openAccountSheet, openAddAccount, wallets.length]);

    // Switching is a different ask than connecting: straight to the switcher.
    const requestAccountSwitch = useCallback(() => {
        openAccountSheet({ view: 'switcher' });
    }, [openAccountSheet]);

    const activeWalletAddress = activeWallet?.address ?? null;
    const hasVisibleCurrentSnapshot =
        activeWalletAddress !== null &&
        snapshotAddress === activeWalletAddress &&
        hasVisibleWalletSnapshot;

    const pageStatus = resolveSwapPageStatus({
        balances: {
            walletHydrated: isHydrated,
            hasActiveWallet: activeWalletAddress !== null,
            hasVisibleCurrentSnapshot,
            liveReadFailed: chainErrorGeneration === generation,
        },
        subnets: servesBackend(capabilities)
            ? {
                  mode: 'backend',
                  hasVisibleSource: screenerObservedAt !== null,
                  liveReadFailed: screenerFailed,
              }
            : {
                  mode: 'chain',
                  hasVisibleSource: hasVisibleSubnetTradeData,
                  liveReadFailed: subnetTradeErrorGeneration === generation,
              },
    });
    const pageBlocked = pageStatus.kind !== 'ready';
    const coldLoadingLabel = useChainLoadingLabel(
        pageStatus.kind === 'loading' && pageStatus.what === 'subnets'
            ? 'Loading subnets…'
            : 'Loading balances…',
        // The subnet list's cold wait is the backend's where it serves one.
        !(pageStatus.kind === 'loading' && pageStatus.what === 'subnets') ||
            !servesBackend(capabilities)
    );
    const showHeaderBalance = shouldShowSwapHeaderBalance({
        pageStatus,
        hasActiveWallet: activeWalletAddress !== null,
        hasVisibleCurrentSnapshot,
    });
    const previousBlocked = useRef(pageBlocked);
    useEffect(() => {
        if (pageBlocked && !previousBlocked.current) Keyboard.dismiss();
        previousBlocked.current = pageBlocked;
    }, [pageBlocked]);

    const retryPage = useCallback(() => {
        if (pageStatus.kind !== 'failed') return;
        if (pageStatus.retry === 'portfolio') {
            void refresh();
            return;
        }
        void retrySubnetTradeItems();
    }, [pageStatus, refresh, retrySubnetTradeItems]);

    // On a window with room the form keeps a small phone's width and the account's own
    // Activity of this kind stands beside it (the owner's decision, 2026-11-12).
    const twoPane = useTwoPane();
    return (
        <TwoPane
            twoPane={twoPane}
            list={
                <ScreenWrapper ground="account">
                    {/* Same account row the Wallet page carries, so switching account is in the
                     * same place on both. */}
                    <AccountHeaderRow
                        signing
                        onPress={() => openAccountSheet({ view: 'switcher' })}
                        balance={
                            showHeaderBalance
                                ? headerFreeBalanceText(
                                      headerFreeRao,
                                      usdMode && swapUsdDisplayActive ? headerFiatRate : null,
                                      fiat
                                  )
                                : null
                        }
                    />
                    <View style={styles.formGate}>
                        <View
                            style={styles.formContent}
                            pointerEvents={pageBlocked ? 'none' : 'auto'}
                            accessibilityElementsHidden={
                                Platform.OS === 'ios' ? pageBlocked : undefined
                            }
                            importantForAccessibility={
                                Platform.OS === 'android' && pageBlocked
                                    ? 'no-hide-descendants'
                                    : 'auto'
                            }
                        >
                            <SwapControllerProvider
                                visitEpoch={`${visit}:${requestId}`}
                                active={isFocused}
                                prefill={request}
                            >
                                {/* The form owns its scroll; the pad is the page's last block inside
                                 * it, so the bar below floats over content here exactly as it does on
                                 * every other main screen. */}
                                <SwapForm
                                    active={isFocused}
                                    blocked={pageBlocked}
                                    onRequestAccountSheet={requestAccountSheet}
                                    onSwitchAccount={requestAccountSwitch}
                                    usdMode={usdMode}
                                    fx={fx}
                                    fiat={fiat}
                                    usdHydrated={isUsdHydrated}
                                    usdAvailable={usdAvailable}
                                    taoUsdPrice={taoUsdPrice}
                                    taoUsdFresh={taoUsdFresh}
                                    onUsdDisplayActiveChange={setSwapUsdDisplayActive}
                                    onAskSavantSubnetChange={setSavantSubnet}
                                    onUsdModeChange={changeUsdMode}
                                />
                            </SwapControllerProvider>
                        </View>
                        {pageStatus.kind === 'failed' ? (
                            <LoadingState
                                mode="overlay"
                                status="failed"
                                failedLabel={
                                    pageStatus.source === 'balances'
                                        ? 'Could not load balances.'
                                        : 'Could not load subnets.'
                                }
                                retryLabel="Retry"
                                onRetry={retryPage}
                            />
                        ) : (
                            <LoadingState
                                mode="overlay"
                                status={pageStatus.kind === 'loading' ? 'loading' : 'ready'}
                                loadingLabel={
                                    pageStatus.kind === 'loading' ? coldLoadingLabel : undefined
                                }
                            />
                        )}
                    </View>
                </ScreenWrapper>
            }
            detail={
                <ActivityPage
                    only={{
                        kinds: ['swap'],
                        account: activeWalletAddress,
                        empty: 'No swaps yet.',
                    }}
                    foot="savant"
                />
            }
        />
    );
}

const styles = StyleSheet.create({
    formGate: {
        flex: 1,
        position: 'relative',
    },
    formContent: {
        flex: 1,
    },
});
