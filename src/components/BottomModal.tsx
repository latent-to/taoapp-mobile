import React, {
    useContext,
    useEffect,
    useId,
    useLayoutEffect,
    useState,
    useCallback,
    useRef,
    useMemo,
} from 'react';
import { useKeyboardShown } from '@/src/hooks/useKeyboardShown';
import {
    View,
    Text,
    StyleSheet,
    TouchableWithoutFeedback,
    ScrollView,
    NativeSyntheticEvent,
    NativeScrollEvent,
    Keyboard,
    type KeyboardEvent,
    LayoutAnimation,
    Platform,
    I18nManager,
    AccessibilityInfo,
    type ScrollViewInstance,
} from 'react-native';
import { NavigationContext, NavigationRouteContext } from '@react-navigation/native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
    appLayout,
    componentSizes,
    footerSafeBottom,
    scrollEventThrottleMs,
    useTheme,
    spacing,
    textStyles,
    ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useAppWindowLayout } from '@/src/hooks/useWindowLayout';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import {
    FoldingSearch,
    type FoldingSearchFold,
    type FoldingSearchProps,
} from '@/src/components/ui/FoldingSearch';
import { HelpProvider, type HelpProviderHandle } from '@/src/contexts/HelpContext';
import { SheetSettledContext } from '@/src/contexts/SheetSettledContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { registerSheet } from '@/src/lib/sheet-presence';
import {
    hostSheet,
    isSheetHosted,
    nextSheetOrder,
    releaseClosedSheet,
    unhostSheet,
} from '@/src/lib/sheet-stack';
import { SheetLayerContext } from '@/src/components/SheetHost';
import { SheetTabContext } from '@/src/navigation/TabActivity';
import { memoStyles } from '@/src/theme/styles-cache';

const CLOSE_ANIMATION_DURATION = 200;
// A back swipe must be unmistakably horizontal and forward before it counts.
const BACK_SWIPE_DISTANCE = 60;
const BACK_SWIPE_VELOCITY = 500;
/** Under the title, and under a pinned header by default: the gap a page's title keeps too. */
export const sheetTitleGap = appLayout.titleGap;

/** A search folded into a loupe left of the ✕; open, it covers the whole title row. */
export type SheetTitleSearch = Omit<FoldingSearchProps, 'children' | 'fieldBand'>;

interface BottomModalProps {
    visible: boolean;
    onClose: () => void;
    title: string | React.ReactNode;
    subtitle?: string;
    /**
     * A search in the title row, for a sheet whose list can run long. While it is open the
     * title and the ✕ are covered, out of reach and unannounced; swipe and backdrop still close.
     */
    titleSearch?: SheetTitleSearch;
    children?: React.ReactNode;
    /** Pinned between the title and the scrollable content (e.g. a search field). */
    header?: React.ReactNode;
    /**
     * The space between the header's items, and under the last of them. A search in the
     * header is set this far from the list as from what is above it: hosts whose header
     * stacks items pass the gap they are stacked with. Without it the header keeps the
     * title's own gap under it, which centres a lone search between title and list.
     */
    headerGap?: number;
    /**
     * Pinned below the scrollable content — always visible while children
     * scroll above it, and lifted clear of the home indicator.
     */
    footer?: React.ReactNode;
    /** Bottom clearance while the keyboard is visible; otherwise the safe-area recipe applies. */
    footerKeyboardGap?: number;
    blockingOverlay?: React.ReactNode;
    /**
     * Holds the sheet open — backdrop, swipe and back all refuse — without drawing
     * anything over it. For short windows where leaving would strand work in flight,
     * like an account switch whose outcome would otherwise be silently dropped.
     * `'close-only'` refuses only closing (backdrop, the downward swipe, ✕): back and the
     * back swipe still walk an inner page up (`onInternalBack`) — a site's route choice,
     * whose close would refuse the whole request.
     */
    dismissBlocked?: boolean | 'close-only';
    /**
     * No ✕ while an inner page carries its own ‹ back (a site's route choice, whose way out is
     * back to the request): the one exception to the sheet's labelled way out.
     */
    closeHidden?: boolean;
    /**
     * An inner screen of this sheet, drawn over the scrolling content while it is mounted.
     *
     * For a host that needs a second screen without a second sheet — the app shows one sheet
     * at a time. The content underneath keeps its state and its scroll position untouched,
     * because it is covered rather than replaced. The host mounts this
     * only while the inner screen is on its way in, showing, or on its way out, and owns
     * whatever animation carries it.
     */
    overlayPane?: React.ReactNode;
    /**
     * Asked before the Android back button closes the sheet, and by a forward horizontal
     * swipe on the sheet: return true when the host took the gesture for an inner screen
     * of its own, false otherwise. Saying false closes the sheet only on the back button
     * — the swipe then does nothing, because a sheet leaves downward, not sideways.
     *
     * The backdrop and the swipe down still leave the sheet from wherever the user is.
     */
    onInternalBack?: () => boolean;
    /** Lifts the content over the keyboard, for forms with text inputs. */
    keyboardAvoiding?: boolean;
    /** Ref to access the ScrollView for programmatic scrolling */
    scrollViewRef?: React.RefObject<ScrollViewInstance | null>;
    /** Height of the scrolling area, for content that decides what to render by how much fits. */
    onScrollViewLayout?: (height: number) => void;
    /** Height of the content inside it, reported whenever it changes. */
    onContentHeightChange?: (height: number) => void;
    /** Ref to track current scroll offset (for scroll-on-focus logic) */
    scrollOffsetRef?: React.RefObject<number>;
    /** The content's scroll offset, reported as the content moves. */
    onScrollOffset?: (offsetY: number) => void;
    /** Called when the sheet is asked to open, before its slide. */
    onOpen?: () => void;
    /**
     * The sheet's own surface. Defaults to `elevated`, because a sheet floats above the
     * page rather than being set into it. Content built out of `background.secondary`
     * cards — the swap form, for one — disappears against a card-coloured ground, and those
     * hosts pass `primary` so the cards read exactly as they do on a page.
     */
    surface?: 'elevated' | 'primary';
    /**
     * Called after the commit that took the sheet off the screen (both close paths:
     * parent-driven visible=false and gesture/backdrop). The safe place to open the
     * next sheet or navigate — the old sheet is out of the tree by the time this fires,
     * so two sheets never share a frame.
     */
    onCloseComplete?: () => void;
    /**
     * Who opened the sheet, as `src/lib/sheet-presence.ts` reports it — for a host that opens
     * sheets by itself and must tell its own from everyone else's.
     */
    presenceOwner?: string;
}

/**
 * A bottom sheet, declared where it belongs and drawn by `SheetHost` in the app's window.
 *
 * It renders nothing here: while the sheet is open or sliding away, every render hands it to
 * the host (`sheet-stack`) from a layout effect, with this screen's navigation, so the host
 * draws the same frame. Unmounting it takes the sheet off at once, without its slide, as it
 * always has.
 *
 * The sheet belongs to its screen: when the screen loses the focus — the app moved to another
 * tab or put a page over it, say from a notification — the sheet is closed as its ✕ would close
 * it. A sheet that refuses to close stays its screen's: hidden from that moment, never over the
 * page the app moved to, and there again, as it was, when the screen is — its tab is not paused
 * while it holds the sheet.
 */
export function BottomModal(props: BottomModalProps) {
    const id = useId();
    const navigation = useContext(NavigationContext);
    const route = useContext(NavigationRouteContext);
    // Held in the host, the sheet keeps its tab from pausing (`TabActivity`).
    const tab = useContext(SheetTabContext);
    const order = useRef(0);
    const wasVisible = useRef(false);
    const latest = useRef(props);
    // A sheet declared outside every screen (an app-wide host's) has no focus to lose.
    const [screenFocused, setScreenFocused] = useState(() => navigation?.isFocused() ?? true);
    useLayoutEffect(() => {
        latest.current = props;
        // Opening puts the sheet above every sheet opened before it.
        if (props.visible && !wasVisible.current) order.current = nextSheetOrder();
        wasVisible.current = props.visible;
        // Closed and gone from the screen: nothing to draw, nothing to hand over.
        if (!props.visible && !isSheetHosted(id)) return;
        hostSheet({
            id,
            order: order.current,
            visible: props.visible,
            shown: screenFocused,
            tab,
            element: <SheetView {...props} sheetId={id} />,
            navigation,
            route,
        });
    });
    useLayoutEffect(() => () => unhostSheet(id), [id]);
    useEffect(() => {
        if (!navigation) return;
        // The focus may have moved between the first render and this subscription.
        setScreenFocused(navigation.isFocused());
        const offFocus = navigation.addListener('focus', () => setScreenFocused(true));
        const offBlur = navigation.addListener('blur', () => {
            setScreenFocused(false);
            const current = latest.current;
            const refusesClose = Boolean(current.dismissBlocked) || current.blockingOverlay != null;
            if (current.visible && !refusesClose) current.onClose();
        });
        return () => {
            offFocus();
            offBlur();
        };
    }, [navigation]);
    return null;
}

/** The sheet itself, as `SheetHost` draws it; `BottomModal` is how a screen declares one. */
export function SheetView({
    sheetId,
    visible,
    onClose,
    title,
    subtitle,
    titleSearch,
    children,
    header,
    headerGap,
    footer,
    footerKeyboardGap = spacing.lg,
    blockingOverlay,
    dismissBlocked,
    closeHidden = false,
    overlayPane,
    onInternalBack,
    keyboardAvoiding = false,
    scrollViewRef: externalScrollViewRef,
    onScrollViewLayout,
    onContentHeightChange,
    scrollOffsetRef: externalScrollOffsetRef,
    onScrollOffset,
    onOpen,
    onCloseComplete,
    surface = 'elevated',
    presenceOwner,
}: BottomModalProps & { sheetId: string }) {
    const { colors } = useTheme();
    const { covered } = useContext(SheetLayerContext);
    const titleRef = useRef<React.ComponentRef<typeof Text>>(null);
    const titleBoxRef = useRef<React.ComponentRef<typeof View>>(null);
    const layout = useModeLayout();
    // The window, live: a fold or a turn changes the height a sheet may reach and the
    // distance it slides away, so neither is read once at import.
    // The app's window, not a pane's: the sheet is drawn over the whole app.
    const windowLayout = useAppWindowLayout();
    const windowHeightRef = useRef(windowLayout.height);
    windowHeightRef.current = windowLayout.height;
    const sheetHeight = useSharedValue(windowLayout.sheetMaxHeight);
    useEffect(() => {
        sheetHeight.value = windowLayout.sheetMaxHeight;
    }, [sheetHeight, windowLayout.sheetMaxHeight]);
    const helpRef = useRef<HelpProviderHandle>(null);
    const [isRendered, setIsRendered] = useState(visible);
    const finishClose = useCallback(() => {
        if (!isVisibleRef.current) setIsRendered(false);
    }, []);
    const insets = useSafeAreaInsets();
    // While the keyboard is up it covers the home indicator, so the footer needs only
    // its plain step — the safe-area clearance would push it needlessly high.
    const keyboardShown = useKeyboardShown();
    // How far the keyboard reaches into a sheet that avoids it. The sheet stands on the screen's
    // bottom edge, so that is the keyboard's own reach from that edge, read from its event. Never
    // from the sheet's measured height: a sheet sized to its content grows with the lift, and its
    // new height arrives a layout late, so the lift was taken twice and swung.
    const [keyboardLift, setKeyboardLift] = useState(0);
    const keyboardLiftRef = useRef(0);
    useEffect(() => {
        // Only while the sheet is up: the motion below is armed for the app's next layout, which
        // a closed sheet's lift would hand to whatever screen changes next.
        if (!keyboardAvoiding || !isRendered) return;
        const ios = Platform.OS === 'ios';
        // The events React Native's KeyboardAvoidingView uses on each platform. Android reports
        // the keyboard once it is up, with no motion to follow, and its height is its reach.
        const show = Keyboard.addListener(
            ios ? 'keyboardWillShow' : 'keyboardDidShow',
            (event: KeyboardEvent) => {
                const { duration, easing, endCoordinates } = event;
                // With Prefer Cross-Fade Transitions the keyboard is reported at 0: nothing to lift.
                const lift = !ios
                    ? endCoordinates.height
                    : endCoordinates.screenY > 0
                      ? Math.max(windowHeightRef.current - endCoordinates.screenY, 0)
                      : 0;
                if (keyboardLiftRef.current === lift) return;
                keyboardLiftRef.current = lift;
                if (ios && duration && easing) {
                    LayoutAnimation.configureNext({
                        duration: Math.max(duration, 10),
                        update: {
                            duration: Math.max(duration, 10),
                            type: LayoutAnimation.Types[easing] ?? LayoutAnimation.Types.keyboard,
                        },
                    });
                }
                setKeyboardLift(lift);
            }
        );
        const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => {
            keyboardLiftRef.current = 0;
            setKeyboardLift(0);
        });
        return () => {
            show.remove();
            hide.remove();
            keyboardLiftRef.current = 0;
            setKeyboardLift(0);
        };
    }, [keyboardAvoiding, isRendered]);
    const translateY = useSharedValue(windowLayout.sheetMaxHeight);
    const backdropOpacity = useSharedValue(0);
    // Android gives a touch to one gesture at a time, and the drag below, wrapped round the whole
    // sheet, took every vertical drag from the content: a list longer than the sheet could not be
    // scrolled by finger. There the content's own scroll runs alongside the drag, and the sheet
    // follows a drag that began on the content only when the content stood at its top — what
    // iOS's scroll view decides by itself.
    const contentAtTop = useSharedValue(true);
    const contentAtTopRef = useRef(true);
    const touchOnContent = useSharedValue(false);
    const sheetFollowsDrag = useSharedValue(true);
    const internalScrollViewRef = useRef<ScrollViewInstance | null>(null);
    // Measured for the open-flash below; the host callbacks still get the raw events.
    const viewportHeightRef = useRef(0);
    const contentHeightRef = useRef(0);
    const internalScrollOffsetRef = useRef<number>(0);
    const scrollViewRef = externalScrollViewRef || internalScrollViewRef;
    const scrollOffsetRef = externalScrollOffsetRef || internalScrollOffsetRef;
    const isClosingRef = useRef(false);
    const wasVisibleRef = useRef(false);
    // Whether this opening has already put the content up: a reopen catching a closing sheet
    // only slides back.
    const shownRef = useRef(false);
    // Read inside the close animation callback, which also fires when the tween is cancelled.
    const isVisibleRef = useRef(visible);
    isVisibleRef.current = visible;
    const hasBlockingOverlay = blockingOverlay !== null && blockingOverlay !== undefined;
    // Closing refused; and, unless only closing is, every step inside the sheet too.
    const isNavigationBlocked = dismissBlocked === true || hasBlockingOverlay;
    const isDismissBlocked = isNavigationBlocked || dismissBlocked === 'close-only';
    const isNavigationBlockedRef = useRef(isNavigationBlocked);
    isNavigationBlockedRef.current = isNavigationBlocked;
    const isDismissBlockedRef = useRef(isDismissBlocked);
    isDismissBlockedRef.current = isDismissBlocked;

    // A tap that lands while the sheet is still sliding up hits whatever is passing
    // under the finger, which can start an action nobody asked for. Worse, a drag that
    // cancels the open tween leaves the sheet inert, because only a finished tween marks
    // it interactive. So the content ignores touches until the open animation has
    // actually finished; the backdrop stays tappable throughout.
    const [interactive, setInteractive] = useState(false);
    // The content is in place before the sheet moves, as a system sheet's is: it mounts
    // right after the surface, and the slide starts on the frame after. Under Fabric a mount
    // commits on the main thread — the thread drawing the slide's frames — so nothing
    // mounts during the slide; a long list's tail waits for the sheet to settle
    // (`DeferredTail`). It stays mounted through the close, so the sheet never empties on
    // its way out.
    const [contentShown, setContentShown] = useState(false);
    const markInteractive = useCallback(() => setInteractive(true), []);
    useEffect(() => {
        if (isRendered) return;
        shownRef.current = false;
        setContentShown(false);
    }, [isRendered]);
    // Once settled, a screen reader is brought to the sheet's title: nothing else moves its
    // focus, the sheet being part of the app's window. A title of the host's own is reached
    // through its box.
    useEffect(() => {
        if (!interactive || !contentShown) return;
        const target = titleRef.current ?? titleBoxRef.current;
        if (target) AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
    }, [interactive, contentShown]);
    // A sheet whose content runs past its bottom edge says so the moment it settles:
    // one flash of the indicator, before any scroll — on screen, not on the way in.
    useEffect(() => {
        if (!interactive || !contentShown) return;
        const flash = requestAnimationFrame(() => {
            if (contentHeightRef.current > viewportHeightRef.current) {
                scrollViewRef.current?.flashScrollIndicators();
            }
        });
        return () => cancelAnimationFrame(flash);
    }, [interactive, contentShown, scrollViewRef]);

    const startOpenTween = useCallback(() => {
        translateY.value = withTiming(0, { duration: 300 }, finished => {
            if (finished) scheduleOnRN(markInteractive);
        });
        backdropOpacity.value = withTiming(1, { duration: 200 });
    }, [backdropOpacity, translateY, markInteractive]);

    const restoreOpenPosition = useCallback(() => {
        isClosingRef.current = false;
        startOpenTween();
    }, [startOpenTween]);

    // Each opening asks for one slide, committed together with the content it carries.
    const [slideRequest, setSlideRequest] = useState(0);
    useEffect(() => {
        if (slideRequest === 0) return;
        // The frame after the content's commit: the slide starts with it in place.
        const frame = requestAnimationFrame(() => {
            if (isVisibleRef.current) startOpenTween();
        });
        return () => cancelAnimationFrame(frame);
    }, [slideRequest, startOpenTween]);

    const handleCloseComplete = useCallback(() => {
        if (isDismissBlockedRef.current) {
            restoreOpenPosition();
            return;
        }
        setIsRendered(false);
        onClose();
    }, [onClose, restoreOpenPosition]);

    // Fire onCloseComplete only after the commit that took the sheet off: a state
    // change made inside the callback lands in the NEXT commit, so a follow-up
    // sheet never mounts in the same frame the old one leaves the tree.
    const onCloseCompleteRef = useRef(onCloseComplete);
    onCloseCompleteRef.current = onCloseComplete;
    const wasRenderedRef = useRef(isRendered);
    useEffect(() => {
        if (wasRenderedRef.current && !isRendered) {
            onCloseCompleteRef.current?.();
            releaseClosedSheet(sheetId);
        }
        wasRenderedRef.current = isRendered;
    }, [isRendered]);

    useEffect(() => {
        const isOpening = visible && !wasVisibleRef.current;

        if (visible) {
            setIsRendered(true);
            if (shownRef.current) {
                // The sheet is still up (a reopen catching a closing sheet): slide back.
                startOpenTween();
            } else {
                shownRef.current = true;
                // A field of the screen beneath would keep its keyboard over the sheet,
                // and nothing behind the scrim can be typed into.
                if (Keyboard.isVisible()) Keyboard.dismiss();
                // From below this window's edge: a fold since the last close moved it.
                translateY.value = sheetHeight.value;
                // The surface mounts first, below the screen's edge; the content follows in
                // the next commit, and the slide starts on the frame after it.
                setContentShown(true);
                setSlideRequest(count => count + 1);
            }

            if (isOpening) {
                scrollOffsetRef.current = 0;
                contentAtTopRef.current = true;
                contentAtTop.value = true;
                isClosingRef.current = false;
                if (onOpen) {
                    onOpen();
                }
            }
        } else if (isRendered) {
            setInteractive(false);
            // Parent requested close - animate out.
            // Unmount even when the animation is interrupted (a pan gesture assigning
            // translateY cancels it and reports finished=false): the parent already considers
            // this modal closed, so staying mounted would strand it on screen with a dead
            // onCloseComplete. Reopening also cancels the tween, and there the callback must
            // not unmount the sheet that is now on screen — so it asks what the parent wants.
            translateY.value = withTiming(
                sheetHeight.value,
                { duration: CLOSE_ANIMATION_DURATION },
                () => {
                    scheduleOnRN(finishClose);
                }
            );
            backdropOpacity.value = withTiming(0, { duration: CLOSE_ANIMATION_DURATION });
        }

        wasVisibleRef.current = visible;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible]); // Only depend on visible - onOpen callback changes shouldn't trigger effect

    const animateClose = useCallback(() => {
        if (isDismissBlockedRef.current || isClosingRef.current) return;
        isClosingRef.current = true;
        translateY.value = withTiming(
            sheetHeight.value,
            { duration: CLOSE_ANIMATION_DURATION },
            finished => {
                if (finished) {
                    scheduleOnRN(handleCloseComplete);
                }
            }
        );
        backdropOpacity.value = withTiming(0, { duration: CLOSE_ANIMATION_DURATION });
    }, [handleCloseComplete]);

    // On screen, the sheet says so: a sheet that would open by itself waits for it, or asks
    // the user to close it, since the app shows one sheet at a time; and the host sends
    // Android's back here while this sheet is on top.
    const animateCloseRef = useRef(animateClose);
    animateCloseRef.current = animateClose;
    const sheet = useMemo(
        () => ({
            id: sheetId,
            owner: presenceOwner,
            dismiss: () => {
                if (isDismissBlockedRef.current) return false;
                animateCloseRef.current();
                return true;
            },
            back: () => handleAndroidBackRef.current(),
        }),
        [sheetId, presenceOwner]
    );
    // Before paint, like the layer the host draws: the back listener and the app's
    // accessibility hiding must stand in the same frame the sheet first shows in. On record
    // while open, hidden with its screen too: nothing may open a second sheet over it.
    useLayoutEffect(() => {
        if (!isRendered) return;
        return registerSheet(sheet);
    }, [isRendered, sheet]);

    // Reset closing state when pan gesture snaps modal back to open
    const resetClosingRef = useCallback(() => {
        isClosingRef.current = false;
    }, []);

    /**
     * The Android back button, sent here by `SheetHost` while this sheet is on top.
     *
     * The blocking guard runs first and is absolute: while an overlay is up, back does
     * nothing at all, not even step back inside the sheet. Only then is the host asked
     * whether it has an inner screen to leave; saying no closes the sheet.
     */
    const handleAndroidBack = useCallback(() => {
        if (isNavigationBlockedRef.current || isClosingRef.current) return;
        if (helpRef.current?.closeIfOpen()) return;
        if (onInternalBack?.()) return;
        if (isDismissBlockedRef.current) return;
        animateClose();
    }, [animateClose, onInternalBack]);
    const handleAndroidBackRef = useRef(handleAndroidBack);
    handleAndroidBackRef.current = handleAndroidBack;

    // The swipe half of the contract above: an inner screen steps back, the root
    // ignores it. Never a close — that is what the downward swipe is for.
    const handleBackSwipe = useCallback(() => {
        if (isNavigationBlockedRef.current || isClosingRef.current) return;
        onInternalBack?.();
    }, [onInternalBack]);

    // Mirrored so "back" is a rightward swipe in LTR and a leftward one in Arabic.
    const backSwipeDirection = I18nManager.isRTL ? -1 : 1;

    const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
        const atTop = event.nativeEvent.contentOffset.y <= 0;
        if (atTop !== contentAtTopRef.current) {
            contentAtTopRef.current = atTop;
            contentAtTop.value = atTop;
        }
        onScrollOffset?.(event.nativeEvent.contentOffset.y);
    };

    const handleScrollEndDrag = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, velocity } = event.nativeEvent;
        // If overscrolled significantly OR at top with significant downward velocity
        if (contentOffset.y <= -50 || (contentOffset.y <= 0 && (velocity?.y ?? 0) > 200)) {
            animateClose();
        }
    };

    const animatedModalStyle = useAnimatedStyle(() => ({
        transform: [{ translateY: translateY.value }],
    }));

    const animatedBackdropStyle = useAnimatedStyle(() => ({
        opacity: backdropOpacity.value,
    }));

    // Android only: iOS's scroll view already keeps its drags from the sheet.
    const contentScroll = Gesture.Native()
        .onBegin(() => {
            touchOnContent.value = true;
        })
        .onFinalize(() => {
            touchOnContent.value = false;
        });

    const pan = Gesture.Pan()
        // Off until the sheet has finished opening, for the same reason its content is:
        // a close must not start mid-open. `box-only` keeps the
        // surface itself hit-testable, which would otherwise hand the gesture a drag it
        // must not have — and a drag that cancels the open tween leaves the sheet inert,
        // because only a finished tween marks it interactive.
        .enabled(!isNavigationBlocked && interactive)
        .onStart(() => {
            sheetFollowsDrag.value = !touchOnContent.value || contentAtTop.value;
        })
        .onUpdate(event => {
            if (event.translationY > 0 && sheetFollowsDrag.value) {
                translateY.value = event.translationY;
                backdropOpacity.value = 1 - event.translationY / sheetHeight.value;
            }
        })
        .onEnd(event => {
            if (
                !isDismissBlocked &&
                sheetFollowsDrag.value &&
                (event.translationY > sheetHeight.value * 0.3 || event.velocityY > 500)
            ) {
                translateY.value = withTiming(
                    sheetHeight.value,
                    { duration: CLOSE_ANIMATION_DURATION },
                    finished => {
                        if (finished) {
                            scheduleOnRN(handleCloseComplete);
                        }
                    }
                );
                backdropOpacity.value = withTiming(0, { duration: CLOSE_ANIMATION_DURATION });
            } else {
                // The pan already tracks every drag on the sheet, so the back swipe is
                // read from it rather than a second gesture that would fight this one:
                // decisively horizontal and forward, on a drag that did not dismiss.
                if (
                    Math.abs(event.translationX) > Math.abs(event.translationY) &&
                    (event.translationX * backSwipeDirection > BACK_SWIPE_DISTANCE ||
                        event.velocityX * backSwipeDirection > BACK_SWIPE_VELOCITY)
                ) {
                    scheduleOnRN(handleBackSwipe);
                }
                translateY.value = withTiming(0, { duration: 300 });
                backdropOpacity.value = withTiming(1, { duration: 200 });
                // Reset closing state in case a close was interrupted by the pan gesture
                scheduleOnRN(resetClosingRef);
            }
        });
    const android = Platform.OS === 'android';
    if (android) pan.simultaneousWithExternalGesture(contentScroll);

    if (!isRendered) return null;

    // One reading of "is there an inner screen", so what is drawn and what is hidden from
    // touch and from a screen reader cannot disagree. A host toggling the pane naturally
    // passes `null`, which renders nothing — and `!== undefined` would hide the
    // content behind a pane that was never there.
    const hasOverlayPane = Boolean(overlayPane);

    const titleRow = (fold?: FoldingSearchFold) => (
        <>
            {typeof title === 'string' ? (
                <Text
                    ref={titleRef}
                    accessibilityRole="header"
                    style={[
                        styles(colors, layout).mainTitle,
                        fold && styles(colors, layout).mainTitleBesideSearch,
                    ]}
                >
                    {title}
                </Text>
            ) : (
                title
            )}
            {subtitle && <Text style={styles(colors, layout).subtitle}>{subtitle}</Text>}
            {/* The one labelled way out, on every sheet from this single seam: swipe and the
             * backdrop stay, but neither is discoverable — a door needs a visible handle. The one
             * exception, `closeHidden`: an inner page whose own ‹ is its way out. */}
            <View style={styles(colors, layout).closeButton} onLayout={fold?.onTrailingLayout}>
                {fold?.loupe}
                {!closeHidden && (
                    <HeaderIconButton
                        icon="close"
                        onPress={animateClose}
                        disabled={isDismissBlocked}
                        label="Close"
                        testID="sheet-close"
                    />
                )}
            </View>
        </>
    );

    const scrollView = (
        <ScrollView
            ref={scrollViewRef}
            style={styles(colors, layout).scrollView}
            contentContainerStyle={[
                styles(colors, layout).contentContainer,
                // Risen over the keyboard, the sheet's end sits on it as a footer would.
                keyboardShown && keyboardAvoiding && { paddingBottom: footerKeyboardGap },
            ]}
            // Content taller than the sheet must say so, or the tail simply does not
            // exist to the reader: the indicator stays on, and `flashScrollIndicators`
            // below shows it once at open without waiting for a first scroll.
            showsVerticalScrollIndicator
            onScroll={handleScroll}
            onScrollEndDrag={handleScrollEndDrag}
            scrollEventThrottle={scrollEventThrottleMs}
            bounces={true}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            // At its top Android stretches the content under a downward drag; there the sheet
            // itself follows the drag.
            overScrollMode="never"
            onLayout={event => {
                viewportHeightRef.current = event.nativeEvent.layout.height;
                onScrollViewLayout?.(event.nativeEvent.layout.height);
            }}
            onContentSizeChange={(_width, height) => {
                contentHeightRef.current = height;
                onContentHeightChange?.(height);
            }}
        >
            {contentShown && <View>{children}</View>}
        </ScrollView>
    );
    const content = android ? (
        <GestureDetector gesture={contentScroll}>{scrollView}</GestureDetector>
    ) : (
        scrollView
    );

    // The pinned header and footer belong INSIDE the keyboard avoider: leaving
    // them outside pins them to the bottom of the sheet, where the keyboard
    // covers them (e.g. searching in the account switcher hides its buttons).
    const body = (
        <View style={styles(colors, layout).bodyArea}>
            {/* Covered is not the same as gone. While an inner screen is up, the content
                beneath it is still a real view: it would take a tap meant for the pane, and
                a screen reader would walk straight through the pane into it. Hidden here
                rather than in each host, because forgetting it is silent — and it stays
                hidden for the whole transition, including the way out. */}
            <View
                style={styles(colors, layout).bodyContent}
                pointerEvents={hasOverlayPane ? 'none' : 'auto'}
                accessibilityElementsHidden={hasOverlayPane}
                importantForAccessibility={hasOverlayPane ? 'no-hide-descendants' : 'auto'}
            >
                {header && (
                    <View
                        style={[
                            styles(colors, layout).header,
                            headerGap !== undefined && { gap: headerGap, paddingBottom: headerGap },
                        ]}
                    >
                        {header}
                    </View>
                )}
                {content}
                {footer && (
                    <View
                        style={[
                            styles(colors, layout).footer,
                            // The keyboard covers the home indicator; use the keyboard
                            // gap here and the shared safe-area recipe when it is gone.
                            {
                                paddingBottom: keyboardShown
                                    ? footerKeyboardGap
                                    : footerSafeBottom(insets.bottom),
                            },
                        ]}
                    >
                        {footer}
                    </View>
                )}
            </View>
            {/* Last on purpose. An inner screen of this sheet covers the content by tree
                order, not by `zIndex`: on Android an elevated child of the content — every
                card carries a shadow — paints over a sibling that only claims a higher
                one. Drawn over the body alone, so the title stays where it is and keeps
                working. */}
            {hasOverlayPane && (
                <View style={styles(colors, layout).overlayPane}>{overlayPane}</View>
            )}
        </View>
    );

    const modalBody = !keyboardAvoiding ? (
        body
    ) : (
        <View
            style={[styles(colors, layout).keyboardAvoidingView, { paddingBottom: keyboardLift }]}
        >
            {body}
        </View>
    );

    return (
        // The sheet's layer in the host. On top it is the one thing a screen reader walks;
        // covered by a sheet opened over it, it is out of reach.
        <View
            style={StyleSheet.absoluteFill}
            accessibilityViewIsModal={!covered}
            accessibilityElementsHidden={covered}
            importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
        >
            {/* Help opened from inside a sheet is drawn in the sheet's own layer: it leaves
                with the sheet, and Android's back closes it first. */}
            <HelpProvider backRef={helpRef}>
                <SheetSettledContext.Provider value={interactive}>
                    <View style={styles(colors, layout).modalContainer}>
                        {/* The ✕ in the title row is the labelled way out; the backdrop
                            keeps its label too — swipe and the Android back button remain. */}
                        <TouchableWithoutFeedback
                            onPress={animateClose}
                            accessibilityRole="button"
                            accessibilityLabel="Close"
                            disabled={isDismissBlocked}
                            // While a blocking overlay is up, the overlay is the only
                            // accessible surface: a screen reader must not find a
                            // disabled "Close" underneath it. Gated on the overlay,
                            // not on dismissBlocked — a blocked-but-visible sheet
                            // correctly keeps announcing its disabled exit.
                            accessibilityElementsHidden={hasBlockingOverlay}
                            importantForAccessibility={
                                hasBlockingOverlay ? 'no-hide-descendants' : 'auto'
                            }
                        >
                            <Animated.View
                                style={[styles(colors, layout).backdrop, animatedBackdropStyle]}
                            />
                        </TouchableWithoutFeedback>

                        <GestureDetector gesture={pan}>
                            <Animated.View
                                // `box-only`, not `none`: the surface must swallow the tap. Let
                                // through, it reaches the backdrop underneath and closes the
                                // sheet — the mid-open close this gate exists to prevent.
                                pointerEvents={interactive ? 'auto' : 'box-only'}
                                accessibilityElementsHidden={hasBlockingOverlay}
                                importantForAccessibility={
                                    hasBlockingOverlay ? 'no-hide-descendants' : 'auto'
                                }
                                style={[
                                    styles(colors, layout).modalContent,
                                    {
                                        backgroundColor: colors.background[surface],
                                        maxHeight: windowLayout.sheetMaxHeight,
                                    },
                                    // On a window with room a sheet is 600 wide and centred;
                                    // on a phone, the window's width. Either way clear of a
                                    // side inset (a Duo's rail, a notch on its side).
                                    {
                                        left: windowLayout.sheetLeft,
                                        width: windowLayout.sheetWidth,
                                    },
                                    animatedModalStyle,
                                ]}
                            >
                                <View style={styles(colors, layout).handleContainer}>
                                    <View style={styles(colors, layout).handle} />
                                </View>

                                <View ref={titleBoxRef} style={styles(colors, layout).titleSection}>
                                    {titleSearch ? (
                                        <FoldingSearch
                                            {...titleSearch}
                                            fieldBand={styles(colors, layout).titleSearchBand}
                                        >
                                            {titleRow}
                                        </FoldingSearch>
                                    ) : (
                                        <View>{titleRow()}</View>
                                    )}
                                </View>

                                {modalBody}
                            </Animated.View>
                        </GestureDetector>
                    </View>
                </SheetSettledContext.Provider>
                {blockingOverlay}
            </HelpProvider>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        modalContainer: {
            flex: 1,
        },
        backdrop: {
            ...StyleSheet.absoluteFill,
            backgroundColor: colors.background.sheetScrim,
        },
        // The sheet stands as tall as its content, the old fixed height now only its cap —
        // the system sheets' own behavior (2026-10-23): no half-empty sheet.
        modalContent: {
            position: 'absolute',
            bottom: 0,
            borderTopLeftRadius: layout.radius.sheet,
            borderTopRightRadius: layout.radius.sheet,
        },
        handleContainer: {
            alignItems: 'center',
            paddingVertical: spacing.md,
        },
        handle: {
            width: componentSizes.sheet.handleWidth,
            height: componentSizes.sheet.handleHeight,
            backgroundColor: colors.border.medium,
            borderRadius: layout.radius.pill,
        },
        // Symmetric on purpose: a centred title must centre on the sheet, not on the
        // space left of the ✕ — the close control floats above, the way a sheet's
        // corner control always does. Only the default string title reserves room,
        // below; a host's own node owns its width.
        titleSection: {
            paddingHorizontal: layout.screenPadding,
            marginBottom: sheetTitleGap,
        },
        // Level with the title's first line, flush to the sheet's corner. Absolute, so
        // hosts that pass their own title node get the same door in the same place.
        // Its controls stand touch target to touch target, a hair apart: each keeps its whole
        // 44, a lit one's fill never runs into its neighbour's, and the glyphs read as one group
        // (2026-10-28).
        closeButton: {
            position: 'absolute',
            top: -spacing.sm,
            right: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xxs,
        },
        // The open title search lies exactly where the loupe and the ✕ do.
        titleSearchBand: {
            top: -spacing.sm,
            height: componentSizes.touchTarget,
        },
        mainTitle: {
            ...textStyles(colors).h2,
            color: colors.text.primary,
            // The left-set default title is the one that can run under the ✕.
            paddingRight: componentSizes.touchTarget,
        },
        mainTitleBesideSearch: {
            paddingRight: componentSizes.touchTarget + spacing.xxs + componentSizes.touchTarget,
        },
        subtitle: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
            marginTop: spacing.xs,
        },
        // Shrink with short content, never grow past the cap: flex: 1 would stretch the
        // sheet back to its old fixed height.
        keyboardAvoidingView: {
            flexShrink: 1,
        },
        bodyArea: {
            flexShrink: 1,
        },
        bodyContent: {
            flexShrink: 1,
        },
        overlayPane: {
            ...StyleSheet.absoluteFill,
            // The pane inside slides in from the edge; without this it would draw across
            // the sheet's rounded corners on its way.
            overflow: 'hidden',
        },
        scrollView: {
            flexGrow: 0,
            flexShrink: 1,
        },
        contentContainer: {
            paddingHorizontal: layout.screenPadding,
            paddingBottom: spacing.xxxl,
        },
        header: {
            paddingHorizontal: layout.screenPadding,
            paddingBottom: sheetTitleGap,
        },
        footer: {
            paddingTop: spacing.sm,
            paddingHorizontal: layout.screenPadding,
        },
        /** No close button, no reserve: the footer centres on the sheet's true middle. */
    })
);
