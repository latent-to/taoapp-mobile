/**
 * The pools' own marginal alpha prices, read from the chain for the whole app.
 *
 * The swap form measures impact and sizes its limit against these, and the wallet and the
 * watch value holdings with them, so the same holding reads the same everywhere. Read slowly
 * for the whole app and quickly while the swap form asks for it (`useFastAlphaPrices`); the
 * schedule's rules live in `alpha-price-schedule`.
 *
 * A price belongs to the chain it was read from: each read is stamped with the network
 * generation and nothing from another generation is ever handed out (the network cache
 * invariant). Nothing is kept on disk.
 */
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { AppState } from 'react-native';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import {
    ALPHA_PRICE_RETRY_MS,
    CHAIN_PRICE_FRESH_MS,
    alphaPricePollMs,
    currentChainPrices,
    isChainPriceLive,
    shouldReadNow,
    type ChainPriceRecord,
} from '@/src/lib/alpha-price-schedule';
import { runWhenIdle } from '@/src/lib/when-idle';

interface AlphaPricesContextValue {
    /** netuid → TAO rao per whole alpha, read off this network's chain; null until then. */
    readonly chainAlphaPrices: Readonly<Record<string, bigint>> | null;
    readonly chainPricesObservedAt: number | null;
    /** Read within `CHAIN_PRICE_FRESH_MS`: the only prices that may size or gate a trade. */
    readonly chainPricesLive: boolean;
    /**
     * A trade being confirmed holds the prices still; what the clock wanted meanwhile is
     * remembered, not dropped, and runs the moment the hold is lifted.
     */
    readonly holdPriceUpdates: (holding: boolean) => void;
}

/** Asking for the fast cadence. Its own context: it never changes, so asking re-renders nothing. */
interface FastPollingControl {
    readonly acquire: () => void;
    readonly release: () => void;
}

const AlphaPricesContext = createContext<AlphaPricesContextValue | undefined>(undefined);
const FastPollingContext = createContext<FastPollingControl | undefined>(undefined);

export function AlphaPricesProvider({ children }: { children: React.ReactNode }) {
    const { generation } = useNetwork();
    const { getAlphaPrices } = useSubtensor();
    const { walletReadSettledGeneration } = usePortfolio();

    const [record, setRecord] = useState<ChainPriceRecord | null>(null);
    const current = currentChainPrices(record, generation);
    const chainAlphaPrices = current?.prices ?? null;
    const chainPricesObservedAt = current?.observedAt ?? null;
    // Freshness is a deadline, not a render-time property: this tick re-renders the feed
    // the moment the last read passes it, even if nothing else changes.
    const [, expireChainPrices] = useState(0);
    const chainPricesLive =
        current?.failedAfter !== true && isChainPriceLive(chainPricesObservedAt, Date.now());

    // The swap form's demand, counted: fast while anything asks, slow otherwise.
    const [fast, setFast] = useState(false);
    const fastRequests = useRef(0);
    // Set when the fast cadence ends: its slow successor does not read at once.
    const leftFast = useRef(false);

    // Refs, not state: a finger on the slider must not re-render what it is on.
    const updatesHeld = useRef(false);
    const missedTick = useRef(false);
    const loadPrices = useRef<(() => void) | null>(null);
    const appIsActive = useRef(AppState.currentState === 'active');
    const priceRequestOwner = useRef(0);
    // A read the app was away for — a tick that fell then, a reply dropped then — is owed
    // on the return, whatever the age of the last one.
    const readOwed = useRef(false);
    const readsInFlight = useRef(0);
    const lastObservedAt = useRef<number | null>(null);
    lastObservedAt.current = chainPricesObservedAt;
    const lastReadFailed = useRef(false);
    lastReadFailed.current = current?.failedAfter === true;

    // Off the swap form the first read waits for the wallet's first answer on this network:
    // the metadata this read may have to parse would otherwise compete with the first paint.
    // On the form it never waits, and the wallet answering must not restart its reads.
    const reading = fast || walletReadSettledGeneration === generation;

    useEffect(() => {
        // The state may have moved between the first render and this subscription. Declared
        // before the reads below so the first of them already sees it.
        appIsActive.current = AppState.currentState === 'active';
        const subscription = AppState.addEventListener('change', nextState => {
            appIsActive.current = nextState === 'active';
            if (nextState !== 'active') {
                // A reply landing while the app is away is dropped; the spot already held
                // keeps its own read time and simply ages. A read cut short this way is owed.
                if (readsInFlight.current > 0) readOwed.current = true;
                priceRequestOwner.current += 1;
                return;
            }
            const readNow = shouldReadNow({
                fast,
                observedAt: lastObservedAt.current,
                now: Date.now(),
                owed: readOwed.current,
            });
            if (!readNow) return;
            if (updatesHeld.current) {
                missedTick.current = true;
            } else {
                loadPrices.current?.();
            }
        });
        return () => subscription.remove();
    }, [fast]);

    useEffect(() => {
        // Taken whatever else happens: a slow start that could not read yet (the wallet has
        // not answered) must not carry the swap form's departure into its first real read.
        const justLeftFast = leftFast.current;
        leftFast.current = false;
        if (!reading) return;
        let cancelled = false;
        let retry: ReturnType<typeof setTimeout> | null = null;

        const load = () => {
            if (retry !== null) clearTimeout(retry);
            retry = null;
            if (!appIsActive.current) {
                readOwed.current = true;
                return;
            }
            readOwed.current = false;
            const requestOwner = ++priceRequestOwner.current;
            const requestGeneration = generation;
            readsInFlight.current += 1;
            void getAlphaPrices()
                .finally(() => {
                    readsInFlight.current -= 1;
                })
                .then(prices => {
                    // Only a newer read supersedes a reply: one that lands after the swap form
                    // left still prices the wallet, rather than leaving it to the next slow read.
                    if (priceRequestOwner.current !== requestOwner) return;
                    if (!appIsActive.current) {
                        readOwed.current = true;
                        return;
                    }
                    setRecord({ generation: requestGeneration, prices, observedAt: Date.now() });
                })
                .catch(() => {
                    if (priceRequestOwner.current !== requestOwner) return;
                    // Off the swap form (or once it has been left) a failed read keeps the last
                    // one: it ages out of live on its own, and the wallet does not flip between
                    // the chain's price and the backend's for a whole slow period. On the swap
                    // form it stops being live at once — nothing is sized on it — but still
                    // values every holding, and the read is retried soon.
                    if (cancelled || !fast) return;
                    setRecord(prev => (prev === null ? null : { ...prev, failedAfter: true }));
                    // Under a finger mid-confirm the retry waits like a poll tick would, and
                    // runs the moment the finger lifts.
                    retry = setTimeout(() => {
                        retry = null;
                        if (updatesHeld.current) missedTick.current = true;
                        else load();
                    }, ALPHA_PRICE_RETRY_MS);
                });
        };

        // The first read and the poll start after the arrival transition: nothing shows a
        // spot price before the page is settled.
        let timer: ReturnType<typeof setInterval> | null = null;
        const task = runWhenIdle(() => {
            // Leaving the swap form does not read — unless it left the app with no price that
            // can be live again without one: none at all, or one whose next read failed.
            const readNow = justLeftFast
                ? lastObservedAt.current === null || lastReadFailed.current
                : shouldReadNow({
                      fast,
                      observedAt: lastObservedAt.current,
                      now: Date.now(),
                      owed: readOwed.current,
                  });
            if (readNow) {
                if (updatesHeld.current) missedTick.current = true;
                else load();
            }
            // Kept for the catch-up: a tick skipped while a trade was being confirmed runs
            // the moment the finger lifts, not at the next turn of the clock.
            loadPrices.current = load;
            timer = setInterval(() => {
                if (updatesHeld.current) {
                    missedTick.current = true;
                    return;
                }
                load();
            }, alphaPricePollMs(fast));
        });
        return () => {
            // A cadence change stops the clock and any retry; a reply still in flight is
            // dropped only if a newer read has started since.
            cancelled = true;
            task.cancel();
            if (retry !== null) clearTimeout(retry);
            loadPrices.current = null;
            if (timer !== null) clearInterval(timer);
        };
    }, [getAlphaPrices, generation, fast, reading]);

    const holdPriceUpdates = useCallback((holding: boolean) => {
        updatesHeld.current = holding;
        if (holding || !missedTick.current) return;
        missedTick.current = false;
        loadPrices.current?.();
    }, []);

    const fastPolling = useMemo<FastPollingControl>(
        () => ({
            acquire: () => {
                fastRequests.current += 1;
                if (fastRequests.current !== 1) return;
                // Back on the form before the departure was acted on: it reads as ever.
                leftFast.current = false;
                setFast(true);
            },
            release: () => {
                fastRequests.current = Math.max(0, fastRequests.current - 1);
                if (fastRequests.current > 0) return;
                // Leaving the swap form never leaves the whole app's prices held, and does
                // not read on its way out.
                updatesHeld.current = false;
                missedTick.current = false;
                leftFast.current = true;
                setFast(false);
            },
        }),
        []
    );

    useEffect(() => {
        if (chainPricesObservedAt === null) return;
        const remaining = chainPricesObservedAt + CHAIN_PRICE_FRESH_MS - Date.now();
        if (remaining <= 0) return;
        const timer = setTimeout(() => expireChainPrices(value => value + 1), remaining + 1);
        return () => clearTimeout(timer);
    }, [chainPricesObservedAt]);

    const value = useMemo<AlphaPricesContextValue>(
        () => ({ chainAlphaPrices, chainPricesObservedAt, chainPricesLive, holdPriceUpdates }),
        [chainAlphaPrices, chainPricesObservedAt, chainPricesLive, holdPriceUpdates]
    );

    return (
        <FastPollingContext.Provider value={fastPolling}>
            <AlphaPricesContext.Provider value={value}>{children}</AlphaPricesContext.Provider>
        </FastPollingContext.Provider>
    );
}

export function useAlphaPrices(): AlphaPricesContextValue {
    const value = useContext(AlphaPricesContext);
    if (!value) throw new Error('useAlphaPrices must be used within AlphaPricesProvider');
    return value;
}

/** Asks for the fast cadence while `active`: the swap form's spot moves with every block. */
export function useFastAlphaPrices(active: boolean): void {
    const control = useContext(FastPollingContext);
    if (!control) throw new Error('useFastAlphaPrices must be used within AlphaPricesProvider');
    useEffect(() => {
        if (!active) return;
        control.acquire();
        return control.release;
    }, [active, control]);
}
