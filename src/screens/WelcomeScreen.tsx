import { openLink } from '@/src/lib/open-link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    Platform,
    Pressable,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type LayoutChangeEvent,
} from 'react-native';
import { Icon, type IconName } from '@/src/components/icons';
import * as Haptics from 'expo-haptics';
import { useIsFocused } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
    cancelAnimation,
    Easing,
    ReduceMotion,
    scrollTo,
    useAnimatedReaction,
    useAnimatedRef,
    useAnimatedScrollHandler,
    useAnimatedStyle,
    useDerivedValue,
    useFrameCallback,
    type FrameInfo,
    useReducedMotion,
    useSharedValue,
    withTiming,
    type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { TaoLettermark } from '@/src/components/ui/TaoLettermark';
import { useLiveAccessibility } from '@/src/hooks/useLiveAccessibility';
import { WelcomeGrid } from '@/src/components/welcome/WelcomeGrid';
import { WelcomeNetwork } from '@/src/components/welcome/WelcomeNetwork';
import {
    AlertBanner,
    AlertTargetPill,
    KeyChips,
    PriceLine,
    SavantChat,
    ShieldPill,
    SlideLayer,
    StakeCounter,
    SwapCipher,
    WatchFace,
} from '@/src/components/welcome/WelcomeSlideArt';
import { useSubnetList } from '@/src/backendless/useSubnetList';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { getNextThemePreference, type ThemePreference } from '@/src/lib/theme-preference';
import { welcomePreferenceRepository } from '@/src/lib/welcome-preference';
import { getWelcomeResetRoutes } from '@/src/lib/welcome-routing';
import { notificationNavigationQueue } from '@/src/lib/notification-navigation';
import { markAppSettled } from '@/src/lib/app-surface-readiness';
import {
    markFirstScreenDrawn,
    markWelcomeCompleted,
    onLaunchRevealDone,
    onLaunchRevealOpening,
} from '@/src/lib/launch-reveal';
import { clamp01, welcomeFrameStep } from '@/src/lib/welcome/motion';
import {
    ALERTS,
    alertHeadY,
    alertShiftAt,
    savantPace,
    createWelcomeNetworkModel,
    inkFromHex,
    SCENE,
    WELCOME_DESIGN,
    welcomeNodeCount,
    type WelcomeSceneId,
} from '@/src/lib/welcome/network-scenes';
import {
    splitCopy,
    visibleWelcomeSlides,
    WELCOME_BRAND,
    WELCOME_LEGAL_COPY,
    type WelcomeSlide,
} from '@/src/lib/welcome/slides';
import { LEGAL_LINKS } from '@/src/lib/about-links';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    cinematicColors,
    componentSizes,
    scrollEventThrottleMs,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';
import { clearOfSideInsets, pageSides } from '@/src/theme/window-layout';

interface WelcomeScreenProps {
    navigation: StackNavigationProp<RootStackParamList, 'Welcome'>;
}

/**
 * The network unfolds out of the lettermark as the launch reveal opens, and folds back
 * into it on the way out.
 */
const MOTION_MS = { intro: 1000, exit: 850, reduced: 300 } as const;
/** The room the slide text is given before it has been measured. */
const TEXT_ROOM_GUESS = 150;
/** How long the push stays after an alert fires. */
const ALERT_SHOWN_MS = 3000;
/**
 * The pager turns itself: each slide stays this long — its dot fills meanwhile — and the
 * last one morphs straight back into the first. A finger on the screen holds it; the first
 * swipe or tap on a dot hands the pager to the person for good.
 */
const AUTOPLAY_MS = { dwell: 5000, wrap: 900, veilIn: 350, dotEmpty: 200 } as const;
/** How long after its own turn a reported drag may still be that turn, not a person. */
const SELF_SCROLL_MS = 700;
/** How strong the ground's graph paper is on each theme: its minor dots. */
const GRID_STRENGTH = { dark: 0.07, light: 0.08 } as const;

const THEME_ICONS: Record<ThemePreference, IconName> = {
    system: 'theme-system',
    dark: 'theme-dark',
    light: 'theme-light',
};

const THEME_LABELS: Record<ThemePreference, string> = {
    system: 'System',
    dark: 'Dark',
    light: 'Light',
};

/** One page of slide text, fading as it leaves the middle. */
function SlidePage({
    slide,
    index,
    width,
    height,
    textRoom,
    progress,
    veil,
    onTextLayout,
}: {
    slide: WelcomeSlide;
    index: number;
    width: number;
    height: number;
    textRoom: number;
    progress: SharedValue<number>;
    /** 1 while the words are hidden for the pager's wrap back to the start. */
    veil: SharedValue<number>;
    onTextLayout: (index: number, height: number) => void;
}) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    const { columnWidth } = useWindowLayout();
    const fade = useAnimatedStyle(() => ({
        opacity: clamp01(1 - Math.abs(progress.value - index) * 1.6) * (1 - veil.value),
    }));
    return (
        <View style={{ width, height, paddingTop: Math.max(0, height - textRoom) }}>
            <Animated.View
                style={[s.pageText, { maxWidth: columnWidth }, fade]}
                onLayout={e => onTextLayout(index, e.nativeEvent.layout.height)}
            >
                <Text accessibilityRole="header" style={s.pageTitle}>
                    {slide.title}
                </Text>
                <Text style={s.pageBody}>{slide.body}</Text>
            </Animated.View>
        </View>
    );
}

function PageDot({
    index,
    progress,
    dwell,
    filling,
    onPress,
    label,
}: {
    index: number;
    progress: SharedValue<number>;
    /** How far the shown slide's stay has run, [0, 1]. */
    dwell: SharedValue<number>;
    /** 1 while the pager turns itself; the shown slide's dot fills with its stay. */
    filling: SharedValue<number>;
    onPress: (index: number) => void;
    label: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    const track = useAnimatedStyle(() => {
        const w = clamp01(1 - Math.abs(progress.value - index));
        return { width: spacing.sm + spacing.base * w };
    });
    const ground = useAnimatedStyle(() => {
        const w = clamp01(1 - Math.abs(progress.value - index));
        return { opacity: 0.22 + 0.7 * w * (1 - filling.value * 0.6) };
    });
    // The shown page's dot fills with its stay; a page left behind keeps its dot full and lets
    // it fade as the dot narrows, instead of emptying it in one frame.
    const fill = useAnimatedStyle(() => {
        const p = progress.value;
        const shown = Math.round(p) === index;
        const amount = shown ? dwell.value : index < p ? 1 : 0;
        const w = clamp01(1 - Math.abs(p - index));
        return {
            width: `${amount * 100}%`,
            opacity: filling.value * (shown ? 1 : w),
        };
    });
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            hitSlop={componentSizes.touchHitSlop}
            onPress={() => onPress(index)}
            style={s.dotHit}
        >
            <Animated.View style={[s.dot, track]}>
                <Animated.View style={[s.dotGround, ground]} />
                <Animated.View style={[s.dotFill, fill]} />
            </Animated.View>
        </Pressable>
    );
}

/** The documents the buttons above accept: the same links the About screen lists. */
const LEGAL_SLOTS = {
    terms: { label: WELCOME_LEGAL_COPY.terms, url: LEGAL_LINKS.terms },
    privacy: { label: WELCOME_LEGAL_COPY.privacy, url: LEGAL_LINKS.privacy },
} as const;

function LegalLine() {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    const open = (url: string) => {
        openLink(url, colors).catch(error => console.error('Failed to open URL:', error));
    };
    return (
        <Text style={s.legal}>
            {splitCopy(WELCOME_LEGAL_COPY.sentence).map((part, i) => {
                if ('text' in part) return part.text;
                const slot = LEGAL_SLOTS[part.slot as keyof typeof LEGAL_SLOTS];
                if (!slot) return null;
                return (
                    <Text
                        key={i}
                        accessibilityRole="link"
                        onPress={() => open(slot.url)}
                        style={s.legalLink}
                        suppressHighlighting={false}
                    >
                        {slot.label}
                    </Text>
                );
            })}
        </Text>
    );
}

export function WelcomeScreen({ navigation }: WelcomeScreenProps) {
    const { colors, themeMode, themePreference, setThemePreference } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const isFocused = useIsFocused();
    const insets = useSafeAreaInsets();
    const welcomeWindow = useWindowLayout();
    const { width: screenWidth, height: screenHeight, sideInsets } = welcomeWindow;
    // The title row and the buttons stand in the column on a window with room; the pages
    // turn across the window clear of its side insets (a Duo's rail), each drawing centred.
    const inColumn = pageSides(layout.screenPadding, welcomeWindow.columnInset);
    const pagerWidth = welcomeWindow.usableWidth;
    const reducedMotion = useReducedMotion();
    const subnets = useSubnetList();
    const [isCompleting, setIsCompleting] = useState(false);
    const [isChangingTheme, setIsChangingTheme] = useState(false);

    // What is shown is decided once: slides do not appear or vanish under the finger.
    const [slides] = useState(() => visibleWelcomeSlides({ hasWatchApp: Platform.OS === 'ios' }));
    const scenes = useMemo(() => slides.map(slide => SCENE[slide.id]), [slides]);
    const indexOf = (id: WelcomeSceneId) => slides.findIndex(slide => slide.id === id);
    const [nodeCount] = useState(() => welcomeNodeCount(subnets.length));
    const model = useMemo(() => createWelcomeNetworkModel(nodeCount), [nodeCount]);
    const inks = useMemo(
        () => ({
            accent: inkFromHex(colors.accent.primary),
            lavender: inkFromHex(colors.accent.secondary),
            red: inkFromHex(colors.status.error),
            ink: inkFromHex(colors.brand.lettermark),
        }),
        [colors]
    );

    const progress = useSharedValue(0);
    const clock = useSharedValue(0);
    const frameElapsedMs = useSharedValue(0);
    const frameBudgetMs = useSharedValue(0);
    const drawnProgress = useSharedValue(0);
    const drawnIntro = useSharedValue(0);
    const drawnExit = useSharedValue(0);
    const drawnWrap = useSharedValue(0);
    const drawnDrift = useSharedValue(0);
    const intro = useSharedValue(0);
    const exit = useSharedValue(0);
    const alertFiredAt = useSharedValue(-10);
    const alertStartedAt = useSharedValue(0);
    const alertAbove = useSharedValue(true);
    const savantStartedAt = useSharedValue(0);
    const savantWave = useSharedValue(0);
    const savantOutput = useSharedValue(0);
    const dwell = useSharedValue(0);
    const filling = useSharedValue(0);
    const wrap = useSharedValue(0);
    const veil = useSharedValue(0);
    const laps = useSharedValue(0);
    /** The page the pager is turning to by itself: reaching it does not tick. */
    const autoTarget = useSharedValue(-1);
    const [activeIndex, setActiveIndex] = useState(0);
    const [alertShown, setAlertShown] = useState(false);

    // The ambient clock, Savant's wave and the alert's crossing — while the screen is up.
    const alertIndex = indexOf('alerts');
    const savantIndex = indexOf('savant');
    const fireAlert = useCallback(() => setAlertShown(true), []);
    const onFrame = useCallback(
        (info: FrameInfo) => {
            'worklet';
            const next = welcomeFrameStep(
                frameBudgetMs.value,
                frameElapsedMs.value,
                info.timeSincePreviousFrame
            );
            frameBudgetMs.value = next.budget;
            frameElapsedMs.value = next.elapsed;
            if (next.dt === 0) return;
            const dt = next.dt;
            // Sample transitions too: Skia must not redraw between ambient ticks.
            drawnProgress.value = progress.value;
            drawnIntro.value = intro.value;
            drawnExit.value = exit.value;
            drawnWrap.value = wrap.value;
            drawnDrift.value = progress.value + laps.value + wrap.value;
            clock.value += dt;
            // Savant's net runs at the pace of its chat, timed from when its slide came on screen.
            const pace = savantPace((clock.value - savantStartedAt.value) * 1000);
            savantWave.value += dt * pace[0];
            savantOutput.value = pace[1];
            // The alert fires as the price line's head crosses the target upwards, on its slide.
            if (alertIndex >= 0) {
                const above =
                    alertHeadY(alertShiftAt(clock.value, alertStartedAt.value)) < ALERTS.threshold;
                const onSlide = Math.abs(progress.value - alertIndex) < 0.4 && intro.value >= 1;
                if (above && !alertAbove.value && onSlide) {
                    alertFiredAt.value = clock.value;
                    scheduleOnRN(fireAlert);
                }
                alertAbove.value = above;
            }
        },
        [
            frameBudgetMs,
            frameElapsedMs,
            drawnProgress,
            progress,
            drawnIntro,
            intro,
            drawnExit,
            exit,
            drawnWrap,
            wrap,
            drawnDrift,
            laps,
            clock,
            savantStartedAt,
            savantWave,
            savantOutput,
            alertIndex,
            alertStartedAt,
            alertAbove,
            alertFiredAt,
            fireAlert,
        ]
    );
    const frame = useFrameCallback(onFrame, false);
    const motionOn = isFocused && !reducedMotion;
    useEffect(() => {
        frame.setActive(motionOn);
        return () => frame.setActive(false);
    }, [frame, motionOn]);

    useEffect(() => {
        if (!alertShown) return;
        const timer = setTimeout(() => setAlertShown(false), ALERT_SHOWN_MS);
        return () => clearTimeout(timer);
    }, [alertShown]);
    // The alert's line starts its run as its slide comes on screen, so it fires on cue.
    useEffect(() => {
        if (activeIndex === alertIndex) alertStartedAt.value = clock.value;
        else setAlertShown(false);
    }, [activeIndex, alertIndex, alertStartedAt, clock]);
    // Savant's chat starts over as its slide comes on screen, and the wave with it.
    useEffect(() => {
        if (activeIndex !== savantIndex) return;
        savantStartedAt.value = clock.value;
        savantWave.value = 0;
    }, [activeIndex, savantIndex, savantStartedAt, savantWave, clock]);

    // The network unfolds as the launch reveal opens; the app has settled once it has.
    useEffect(
        () =>
            onLaunchRevealOpening(() => {
                const settle = () => {
                    setIntroDone(true);
                    onLaunchRevealDone(markAppSettled);
                };
                intro.value = withTiming(
                    1,
                    {
                        duration: reducedMotion ? MOTION_MS.reduced : MOTION_MS.intro,
                        easing: Easing.out(Easing.cubic),
                        // Under Reduce Motion the short fade is the reduced form; it still plays.
                        reduceMotion: ReduceMotion.Never,
                    },
                    finished => {
                        if (finished) scheduleOnRN(settle);
                    }
                );
            }),
        // Once per mount: the reveal opens once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        []
    );

    // The pager: its position drives everything; a new page ticks.
    const scrollRef = useAnimatedRef<Animated.ScrollView>();
    const [autoplay, setAutoplay] = useState(true);
    const fingerDown = useSharedValue(false);
    /** When the pager last scrolled by itself, on the UI thread's clock. */
    const selfScrollAt = useSharedValue(0);
    const stopAutoplay = useCallback(() => setAutoplay(false), []);
    const onScroll = useAnimatedScrollHandler({
        onScroll: event => {
            progress.value = event.contentOffset.x / Math.max(1, pagerWidth);
        },
        onBeginDrag: () => {
            // Only a finger hands the pager over: Android reports a drag for a scroll the
            // pager made itself too.
            // Only a person hands the pager over. Android reports a drag for a scroll the pager
            // made itself too, so a drag right after its own turn counts only with a finger
            // down; any other drag — a fast flick the finger flag has not caught up with —
            // stops it.
            const selfTurn = Date.now() - selfScrollAt.value < SELF_SCROLL_MS;
            if (!selfTurn || fingerDown.value) scheduleOnRN(stopAutoplay);
        },
    });
    useAnimatedReaction(
        () => Math.round(progress.value),
        (page, previous) => {
            if (previous === null || page === previous) return;
            scheduleOnRN(setActiveIndex, page);
            // A page the pager turned to by itself arrives without a tick.
            if (page === autoTarget.value) autoTarget.value = -1;
            else scheduleOnRN(Haptics.selectionAsync);
        }
    );
    const goTo = useCallback(
        (index: number) => {
            scheduleOnUI(() => {
                'worklet';
                selfScrollAt.value = Date.now();
                scrollTo(scrollRef, index * pagerWidth, 0, true);
            });
        },
        [scrollRef, pagerWidth, selfScrollAt]
    );
    // A dot tapped while the pager wraps is kept and honoured once the wrap has landed: a
    // turn made then would be overtaken by the wrap's own landing on the first page.
    const wrappingRef = useRef(false);
    const pendingDot = useRef<number | null>(null);
    const pressDot = useCallback(
        (index: number) => {
            setAutoplay(false);
            if (wrappingRef.current) pendingDot.current = index;
            else goTo(index);
        },
        [goTo]
    );

    // The pager turning itself: never for a screen reader, whose page must not move under
    // it, nor under Reduce Motion; held while a finger is on the screen.
    // Off until the system has answered, from the app's one accessibility store.
    const screenReader = useLiveAccessibility().screenReader === true;
    const [introDone, setIntroDone] = useState(false);
    const [touching, setTouching] = useState(false);
    const [wrapping, setWrapping] = useState(false);
    wrappingRef.current = wrapping;
    const turning =
        autoplay &&
        introDone &&
        isFocused &&
        !reducedMotion &&
        !screenReader &&
        !isCompleting &&
        slides.length > 1;
    const activeRef = useRef(activeIndex);
    activeRef.current = activeIndex;
    // A page is the pager's width: when the window changes width (a fold, a turn), the pager
    // stands on the page it showed, not half-turned at the old width's offset.
    const pagedWidth = useRef(pagerWidth);
    useEffect(() => {
        if (pagedWidth.current === pagerWidth) return;
        pagedWidth.current = pagerWidth;
        const page = activeRef.current;
        scheduleOnUI(() => {
            'worklet';
            scrollTo(scrollRef, page * pagerWidth, 0, false);
        });
    }, [pagerWidth, scrollRef]);
    /** The page whose stay the dwell timer is counting. */
    const dwellPage = useRef(-1);

    const finishWrap = useCallback(() => {
        scheduleOnUI(() => {
            'worklet';
            // Back on the first page without travelling through the others: the network has
            // already become the first slide, so the jump is invisible.
            selfScrollAt.value = Date.now();
            scrollTo(scrollRef, 0, 0, false);
            progress.value = 0;
            laps.value += slides.length;
            wrap.value = 0;
            // The first page's words come back — unless the screen is already leaving.
            if (exit.value === 0) veil.value = withTiming(0, { duration: AUTOPLAY_MS.veilIn });
        });
        // The first page and the end of the wrap land together, so its stay starts afresh
        // rather than the last page's finished one firing again.
        setActiveIndex(0);
        setWrapping(false);
        const tapped = pendingDot.current;
        pendingDot.current = null;
        if (tapped !== null && tapped !== 0) goTo(tapped);
    }, [exit, goTo, laps, progress, scrollRef, selfScrollAt, slides.length, veil, wrap]);

    const turnPage = useCallback(() => {
        const next = activeRef.current + 1;
        if (next < slides.length) {
            autoTarget.value = next;
            goTo(next);
            return;
        }
        autoTarget.value = 0;
        dwellPage.current = -1;
        setWrapping(true);
        veil.value = withTiming(1, { duration: AUTOPLAY_MS.wrap / 2 });
        wrap.value = withTiming(
            1,
            { duration: AUTOPLAY_MS.wrap, easing: Easing.inOut(Easing.cubic) },
            finished => {
                if (finished) scheduleOnRN(finishWrap);
            }
        );
    }, [autoTarget, finishWrap, goTo, slides.length, veil, wrap]);

    useEffect(() => {
        filling.value = withTiming(turning ? 1 : 0, { duration: AUTOPLAY_MS.dotEmpty });
        if (!turning || wrapping) {
            cancelAnimation(dwell);
            return;
        }
        // A new page starts its stay from empty; a held one resumes where it stopped.
        const fresh = dwellPage.current !== activeIndex;
        dwellPage.current = activeIndex;
        if (touching) {
            cancelAnimation(dwell);
            if (fresh) dwell.value = 0;
            return;
        }
        // Started on the UI thread: the stay's remainder is read where the value lives — a
        // value just reset from JavaScript still reads as the old one there for a moment.
        scheduleOnUI(() => {
            'worklet';
            if (fresh) dwell.value = 0;
            dwell.value = withTiming(
                1,
                { duration: (1 - dwell.value) * AUTOPLAY_MS.dwell, easing: Easing.linear },
                finished => {
                    if (finished) scheduleOnRN(turnPage);
                }
            );
        });
        return () => cancelAnimation(dwell);
    }, [activeIndex, dwell, filling, touching, turnPage, turning, wrapping]);

    // Choosing accounts does NOT complete Welcome: the first-start list sits
    // on top of it, and backing out must land back here. Welcome completes
    // only when the person truly enters — exploring, or finishing a flow.
    const openStartOptions = () => {
        if (isCompleting) return;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        navigation.navigate('StartOptions');
    };

    const completeWelcome = async () => {
        if (isCompleting) return;
        setIsCompleting(true);
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        const folded = new Promise<void>(resolve => {
            exit.value = withTiming(
                1,
                {
                    duration: reducedMotion ? MOTION_MS.reduced : MOTION_MS.exit,
                    easing: Easing.inOut(Easing.cubic),
                    reduceMotion: ReduceMotion.Never,
                },
                () => scheduleOnRN(resolve)
            );
        });
        const result = await welcomePreferenceRepository.complete();
        if (!result.ok) {
            exit.value = withTiming(0, { duration: MOTION_MS.reduced });
            setIsCompleting(false);
            Alert.alert(
                'Welcome progress not saved',
                'TAOApp could not save this choice. Try again before continuing.'
            );
            return;
        }
        await folded;
        markWelcomeCompleted();
        const routes = getWelcomeResetRoutes('app');
        navigation.reset({
            index: routes.length - 1,
            routes,
        });
        notificationNavigationQueue.setWelcomeReady(true);
    };

    const cycleTheme = async () => {
        if (isChangingTheme) return;
        setIsChangingTheme(true);
        try {
            await setThemePreference(getNextThemePreference(themePreference));
        } catch {
            Alert.alert('Theme not saved', 'Your previous theme is still active.');
        } finally {
            setIsChangingTheme(false);
        }
    };
    const nextTheme = getNextThemePreference(themePreference);

    // The pager's room: the network above, the slide's words under it.
    const [middle, setMiddle] = useState({ width: 0, height: 0 });
    const [textHeights, setTextHeights] = useState<Record<number, number>>({});
    const onTextLayout = useCallback((index: number, height: number) => {
        setTextHeights(current =>
            current[index] === height ? current : { ...current, [index]: height }
        );
    }, []);
    const measured = Object.values(textHeights);
    const textRoom = (measured.length ? Math.max(...measured) : TEXT_ROOM_GUESS) + spacing.md;
    const heroHeight = Math.max(0, middle.height - textRoom);
    // The art is drawn at most as wide as the column (an iPad in portrait would otherwise
    // blow it past it); a phone's column is its window.
    const heroScale = Math.min(
        Math.min(middle.width, welcomeWindow.columnWidth) / WELCOME_DESIGN.width,
        heroHeight / WELCOME_DESIGN.height
    );
    const heroTop = (heroHeight - WELCOME_DESIGN.height * heroScale) / 2;
    const at = (designY: number) => ({ top: heroTop + designY * heroScale });

    // The screen fades out at the very end of the exit, once the network has folded.
    const presence = useDerivedValue(() => Math.min(intro.value, 1 - exit.value));
    // The slides' own words and art also step aside for the wrap back to the start.
    const artPresence = useDerivedValue(() => presence.value * (1 - veil.value));
    // The ground drifts on with every page, through the wrap too, never back.
    const drift = useDerivedValue(() => progress.value + laps.value + wrap.value);
    const drawnPresence = useDerivedValue(() => Math.min(drawnIntro.value, 1 - drawnExit.value));
    const leaving = useAnimatedStyle(() => ({
        opacity: 1 - clamp01((exit.value - 0.7) / 0.3),
    }));
    const chrome = useAnimatedStyle(() => ({
        opacity: 1 - clamp01((exit.value - 0.2) / 0.4),
    }));

    const [drawnOnce, setDrawnOnce] = useState(false);
    const onRootLayout = () => {
        if (drawnOnce) return;
        setDrawnOnce(true);
        markFirstScreenDrawn();
    };

    const index = {
        network: indexOf('network'),
        stake: indexOf('stake'),
        swap: indexOf('swap'),
        savant: indexOf('savant'),
        keys: indexOf('keys'),
        watch: indexOf('watch'),
        alerts: alertIndex,
    };
    const ambient = !reducedMotion;
    const dark = themeMode === 'dark';
    const artProgress = motionOn ? drawnProgress : progress;
    const artShown = motionOn ? drawnPresence : presence;
    const savantVisible = useDerivedValue(
        () => Math.abs(artProgress.value - savantIndex) < 1 && artShown.value > 0
    );

    return (
        <Animated.View style={[s.screen, leaving]} onLayout={onRootLayout}>
            <WelcomeGrid
                width={screenWidth}
                height={screenHeight}
                clock={clock}
                progress={motionOn ? drawnDrift : drift}
                presence={motionOn ? drawnPresence : presence}
                still={reducedMotion}
                ink={colors.text.primary}
                accent={colors.accent.primary}
                strength={dark ? GRID_STRENGTH.dark : GRID_STRENGTH.light}
            />
            <Animated.View
                style={[s.header, inColumn, { paddingTop: insets.top + spacing.xs }, chrome]}
            >
                {/* Keeps the brand centred against the theme button on the other side. */}
                <View style={s.headerSide} />
                <View
                    accessible
                    accessibilityRole="header"
                    accessibilityLabel={WELCOME_BRAND}
                    style={s.brand}
                >
                    <TaoLettermark size={typography.fontSize.xl} color={colors.brand.lettermark} />
                    <Text style={s.brandName}>{WELCOME_BRAND}</Text>
                </View>
                <TouchableOpacity
                    testID="welcome-theme-cycle"
                    accessibilityRole="button"
                    accessibilityLabel={`${THEME_LABELS[themePreference]} theme`}
                    accessibilityHint={`Switches to ${THEME_LABELS[nextTheme]} theme`}
                    accessibilityState={{ disabled: isChangingTheme }}
                    disabled={isChangingTheme}
                    activeOpacity={0.7}
                    onPress={() => void cycleTheme()}
                    style={s.themeButton}
                >
                    <Icon
                        name={THEME_ICONS[themePreference]}
                        role="control"
                        color={colors.text.primary}
                    />
                </TouchableOpacity>
            </Animated.View>

            <View
                style={[s.middle, clearOfSideInsets(sideInsets)]}
                onLayout={(e: LayoutChangeEvent) => {
                    const { width, height } = e.nativeEvent.layout;
                    setMiddle(m =>
                        m.width === width && m.height === height ? m : { width, height }
                    );
                }}
            >
                {heroHeight > 0 ? (
                    <View
                        pointerEvents="none"
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                        style={[s.hero, { height: heroHeight }]}
                    >
                        <WelcomeNetwork
                            width={middle.width}
                            height={heroHeight}
                            model={model}
                            scenes={scenes}
                            progress={motionOn ? drawnProgress : progress}
                            clock={clock}
                            intro={motionOn ? drawnIntro : intro}
                            exit={motionOn ? drawnExit : exit}
                            alertFiredAt={alertFiredAt}
                            alertStartedAt={alertStartedAt}
                            wrap={motionOn ? drawnWrap : wrap}
                            savantWave={savantWave}
                            savantOutput={savantOutput}
                            reduced={reducedMotion}
                            dark={dark}
                            inks={inks}
                            colors={{
                                accent: colors.accent.primary,
                                lavender: colors.accent.secondary,
                                watchScreen: cinematicColors.trueBlack,
                            }}
                        />
                        {index.network >= 0 ? (
                            <SlideLayer
                                index={index.network}
                                progress={progress}
                                presence={artPresence}
                                style={at(356)}
                            >
                                <PriceLine />
                            </SlideLayer>
                        ) : null}
                        {index.stake >= 0 ? (
                            <SlideLayer
                                index={index.stake}
                                progress={progress}
                                presence={artPresence}
                                style={at(308)}
                            >
                                <StakeCounter
                                    active={activeIndex === index.stake}
                                    reduced={!ambient}
                                />
                            </SlideLayer>
                        ) : null}
                        {index.swap >= 0 ? (
                            <>
                                <SlideLayer
                                    index={index.swap}
                                    progress={progress}
                                    presence={artPresence}
                                    style={at(184)}
                                >
                                    <SwapCipher
                                        active={activeIndex === index.swap}
                                        reduced={!ambient}
                                        scale={heroScale}
                                    />
                                </SlideLayer>
                                <SlideLayer
                                    index={index.swap}
                                    progress={progress}
                                    presence={artPresence}
                                    style={at(340)}
                                >
                                    <ShieldPill />
                                </SlideLayer>
                            </>
                        ) : null}
                        {index.savant >= 0 ? (
                            <SlideLayer
                                index={index.savant}
                                progress={progress}
                                presence={artPresence}
                                style={at(278)}
                            >
                                <SavantChat
                                    active={activeIndex === index.savant}
                                    reduced={!ambient}
                                    clock={clock}
                                    visible={savantVisible}
                                />
                            </SlideLayer>
                        ) : null}
                        {index.keys >= 0 ? (
                            <SlideLayer
                                index={index.keys}
                                progress={progress}
                                presence={artPresence}
                                style={at(334)}
                            >
                                <KeyChips />
                            </SlideLayer>
                        ) : null}
                        {index.watch >= 0 ? (
                            <SlideLayer
                                index={index.watch}
                                progress={progress}
                                presence={artPresence}
                                style={at(140)}
                            >
                                <WatchFace scale={heroScale} />
                            </SlideLayer>
                        ) : null}
                        {index.alerts >= 0 ? (
                            <SlideLayer
                                index={index.alerts}
                                progress={progress}
                                presence={artPresence}
                                style={[at(ALERTS.threshold - 38), s.alertTarget]}
                            >
                                <AlertTargetPill />
                            </SlideLayer>
                        ) : null}
                    </View>
                ) : null}
                <Animated.ScrollView
                    ref={scrollRef}
                    horizontal
                    pagingEnabled
                    bounces={false}
                    showsHorizontalScrollIndicator={false}
                    onScroll={onScroll}
                    scrollEventThrottle={scrollEventThrottleMs}
                    scrollEnabled={!wrapping}
                    onTouchStart={() => {
                        fingerDown.value = true;
                        setTouching(true);
                    }}
                    onTouchEnd={() => {
                        fingerDown.value = false;
                        setTouching(false);
                    }}
                    onTouchCancel={() => {
                        fingerDown.value = false;
                        setTouching(false);
                    }}
                    style={StyleSheet.absoluteFill}
                >
                    {slides.map((slide, i) => (
                        <SlidePage
                            key={slide.id}
                            slide={slide}
                            index={i}
                            width={pagerWidth}
                            height={middle.height}
                            textRoom={textRoom}
                            progress={progress}
                            veil={veil}
                            onTextLayout={onTextLayout}
                        />
                    ))}
                </Animated.ScrollView>
            </View>

            <Animated.View
                style={[s.footer, inColumn, { paddingBottom: insets.bottom + spacing.md }, chrome]}
            >
                <View style={s.dots}>
                    {slides.map((slide, i) => (
                        <PageDot
                            key={slide.id}
                            index={i}
                            progress={progress}
                            dwell={dwell}
                            filling={filling}
                            onPress={pressDot}
                            label={`${slide.title}, ${i + 1} of ${slides.length}`}
                        />
                    ))}
                </View>
                <TouchableOpacity
                    testID="welcome-wallet-setup"
                    accessibilityRole="button"
                    accessibilityLabel="Get started"
                    accessibilityHint="Choose how to add your first account"
                    accessibilityState={{ disabled: isCompleting }}
                    disabled={isCompleting}
                    activeOpacity={0.8}
                    onPress={openStartOptions}
                    style={s.primaryButton}
                >
                    <Text style={s.primaryButtonText}>Get started</Text>
                </TouchableOpacity>
                <TouchableOpacity
                    testID="welcome-continue"
                    accessibilityRole="button"
                    accessibilityLabel="Explore without an account"
                    accessibilityState={{ disabled: isCompleting, busy: isCompleting }}
                    disabled={isCompleting}
                    onPress={() => void completeWelcome()}
                    style={s.secondaryButton}
                >
                    <Text style={s.secondaryButtonText}>Explore without an account</Text>
                </TouchableOpacity>
                <LegalLine />
            </Animated.View>

            {index.alerts >= 0 ? <AlertBanner visible={alertShown} /> : null}
        </Animated.View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        screen: {
            flex: 1,
            backgroundColor: colors.background.primary,
        },
        header: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
        },
        themeButton: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        middle: {
            flex: 1,
        },
        hero: {
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
        },
        headerSide: {
            width: componentSizes.touchTarget,
        },
        brand: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        brandName: {
            ...textStyles(colors).bodyLarge,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
        alertTarget: {
            alignItems: 'flex-start',
            paddingLeft: layout.screenPadding,
        },
        pageText: {
            paddingHorizontal: layout.screenPadding,
            // A page's words keep the column's measure on a wide window (inline, from the module).
            width: '100%',
            alignSelf: 'center',
            gap: spacing.sm,
        },
        pageTitle: {
            ...textStyles(colors).h2,
            color: colors.text.primary,
            textAlign: 'center',
        },
        pageBody: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            textAlign: 'center',
        },
        footer: {
            gap: spacing.sm,
        },
        dots: {
            flexDirection: 'row',
            justifyContent: 'center',
            alignItems: 'center',
            gap: spacing.xs,
            paddingBottom: spacing.sm,
        },
        dotHit: {
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.xs / 2,
        },
        dot: {
            height: spacing.sm,
            borderRadius: layout.radius.pill,
            overflow: 'hidden',
        },
        dotGround: {
            ...StyleSheet.absoluteFill,
            backgroundColor: colors.text.primary,
        },
        dotFill: {
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.accent.primary,
        },
        primaryButton: {
            minHeight: componentSizes.touchTarget + spacing.sm,
            borderRadius: layout.radius.control,
            backgroundColor: colors.accent.primary,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: spacing.base,
        },
        primaryButtonText: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.on,
            textAlign: 'center',
        },
        secondaryButton: {
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: spacing.base,
        },
        secondaryButtonText: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.secondary,
            textAlign: 'center',
        },
        legal: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            textAlign: 'center',
        },
        legalLink: {
            color: colors.text.secondary,
            textDecorationLine: 'underline',
        },
    })
);
