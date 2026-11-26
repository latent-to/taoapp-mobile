/**
 * The words and figures drawn inside the welcome slides' illustrations: the TAO price under
 * the sphere, the stake counter, the swap turning into cipher, Savant's answer, the key
 * chips, the watch face, the alert's target and its push.
 *
 * Every word comes from `WELCOME_ILLUSTRATION_COPY`; every figure but the TAO price is a
 * sample from `WELCOME_SAMPLE_FIGURES`. Each piece fades with its slide (`SlideLayer`).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Canvas, RoundedRect, SweepGradient, vec } from '@shopify/react-native-skia';
import Animated, {
    FadeIn,
    useAnimatedStyle,
    useDerivedValue,
    useSharedValue,
    withSpring,
    withTiming,
    type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AmountText } from '@/src/components/ui/AmountText';
import { TaoLettermark } from '@/src/components/ui/TaoLettermark';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { useTaoUsdPrice } from '@/src/contexts/TaoUsdPriceContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { offers } from '@/src/backendless/features';
import { fiatPerTaoNumber } from '@/src/lib/currency-preference';
import { formatPercentChange, formatPortfolioNumber } from '@/src/lib/format-utils';
import { groupThousands } from '@/src/lib/group-thousands';
import { clamp01 } from '@/src/lib/welcome/motion';
import { SAVANT_CHAT, SHIELD, WATCH } from '@/src/lib/welcome/network-scenes';
import {
    fillCopy,
    WELCOME_ILLUSTRATION_COPY as COPY,
    WELCOME_SAMPLE_FIGURES as SAMPLE,
} from '@/src/lib/welcome/slides';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    alpha,
    amountFigures,
    cinematicColors,
    componentSizes,
    figureFitProps,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

/** How far a slide's art slides sideways as its page moves away. */
const PARALLAX = 40;

/** One slide's art: visible on its own page, gone a page away. */
export function SlideLayer({
    index,
    progress,
    presence,
    style,
    children,
}: {
    index: number;
    progress: SharedValue<number>;
    presence: SharedValue<number>;
    style?: StyleProp<ViewStyle>;
    children: ReactNode;
}) {
    const animated = useAnimatedStyle(() => {
        const w = clamp01(1 - Math.abs(progress.value - index));
        return {
            opacity: w * w * presence.value,
            transform: [{ translateX: (index - progress.value) * PARALLAX }],
        };
    });
    return (
        <Animated.View pointerEvents="none" style={[artStyles.layer, style, animated]}>
            {children}
        </Animated.View>
    );
}

/** TAO's live price under the sphere; nothing at all while it is unknown. */
export function PriceLine() {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    const { capabilities } = useNetwork();
    const { taoUsdPriceObservation } = useTaoUsdPrice();
    const { fxNumber, meta: fiat } = useFiatCurrency();
    if (!offers(capabilities, 'usd') || taoUsdPriceObservation === null) return null;
    const perTao = fiatPerTaoNumber(taoUsdPriceObservation.priceUsd, fxNumber);
    if (perTao === null) return null;
    return (
        <Animated.View entering={FadeIn.duration(350)} style={s.priceRow}>
            <Text style={s.priceSymbol}>{COPY.priceSymbol}</Text>
            <AmountText style={s.price}>
                {formatPortfolioNumber(perTao, fiat, fiat.minorUnits)}
            </AmountText>
        </Animated.View>
    );
}

/** A sample stake that grows while its slide is on screen. */
export function StakeCounter({ active, reduced }: { active: boolean; reduced: boolean }) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    const [steps, setSteps] = useState(0);
    useEffect(() => {
        if (!active || reduced) return;
        const timer = setInterval(() => setSteps(n => n + 1), 400);
        return () => clearInterval(timer);
    }, [active, reduced]);
    const amount = groupThousands((SAMPLE.stakeAlpha + steps * SAMPLE.stakeStepAlpha).toFixed(4));
    return (
        <View style={s.stack}>
            <Text style={s.caption}>{COPY.stakeLabel}</Text>
            <AmountText style={s.stakeAmount}>
                {fillCopy(COPY.stakeAmount, { amount })}
                <Text style={s.alphaUnit}> α</Text>
            </AmountText>
        </View>
    );
}

const CIPHER_DIGITS = '0123456789abcdef';
/** One cycle: the plain swap, the sweep into cipher, the sealed swap. */
const CIPHER_CYCLE_MS = 3400;
const CIPHER_PLAIN_MS = 900;
const CIPHER_SWEEP_MS = 700;

/** The swap, sweeping into cipher and sealed until it lands. */
export function SwapCipher({
    active,
    reduced,
    scale,
}: {
    active: boolean;
    reduced: boolean;
    /** The design box's scale, so the words stay inside the shield. */
    scale: number;
}) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    const plain = COPY.swapPlain;
    const [elapsed, setElapsed] = useState(reduced ? CIPHER_PLAIN_MS + CIPHER_SWEEP_MS : 0);
    useEffect(() => {
        if (!active || reduced) return;
        const started = Date.now();
        const timer = setInterval(() => setElapsed(Date.now() - started), 60);
        return () => clearInterval(timer);
    }, [active, reduced]);
    const phase = elapsed % CIPHER_CYCLE_MS;
    const sealed = phase > CIPHER_PLAIN_MS + CIPHER_SWEEP_MS;
    const swept = reduced ? 1 : clamp01((phase - CIPHER_PLAIN_MS) / CIPHER_SWEEP_MS);
    const chars = Array.from(plain);
    const text = chars
        .map((ch, i) =>
            ch !== ' ' && swept > i / chars.length
                ? CIPHER_DIGITS[(i * 7 + Math.floor(elapsed / 60) * 13) % CIPHER_DIGITS.length]
                : ch
        )
        .join('');
    return (
        <View style={s.stack}>
            <Text style={s.cipher}>{text}</Text>
            <Text style={[s.caption, { maxWidth: SHIELD.radius * 1.4 * scale }]}>
                {sealed || reduced ? COPY.swapCaptionSealed : COPY.swapCaptionPlain}
            </Text>
        </View>
    );
}

export function ShieldPill() {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    return (
        <View style={s.pill}>
            <Icon name="security" role="inline" color={colors.accent.primary} />
            <Text style={s.pillText}>{COPY.shieldPill}</Text>
        </View>
    );
}

/** How long Savant "thinks", and how long its answer takes to type — in any language. */
const SAVANT_THINK_MS = SAVANT_CHAT.thinkMs;
const SAVANT_TYPE_MS = SAVANT_CHAT.typeMs;

/** The question and Savant's answer, typed out inside its glow. */
export function SavantChat({
    active,
    reduced,
    clock,
    visible,
}: {
    active: boolean;
    reduced: boolean;
    clock: SharedValue<number>;
    visible: SharedValue<boolean>;
}) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    const answer = fillCopy(COPY.savantAnswer, {
        amount: SAMPLE.savantTao.toFixed(2),
        percent: SAMPLE.savantPercent.toFixed(2),
    });
    const [elapsed, setElapsed] = useState(-1);
    useEffect(() => {
        if (!active) {
            setElapsed(-1);
            return;
        }
        if (reduced) {
            setElapsed(SAVANT_THINK_MS + SAVANT_TYPE_MS);
            return;
        }
        const started = Date.now();
        const timer = setInterval(() => {
            const now = Date.now() - started;
            setElapsed(now);
            if (now > SAVANT_THINK_MS + SAVANT_TYPE_MS) clearInterval(timer);
        }, 40);
        return () => clearInterval(timer);
    }, [active, reduced]);
    const chars = Array.from(answer);
    const shown =
        elapsed < SAVANT_THINK_MS
            ? null
            : chars
                  .slice(
                      0,
                      Math.ceil((chars.length * (elapsed - SAVANT_THINK_MS)) / SAVANT_TYPE_MS)
                  )
                  .join('');
    return (
        <View style={s.chat}>
            <View style={s.question}>
                <Text style={s.bubbleText}>{COPY.savantQuestion}</Text>
            </View>
            <View style={s.answer}>
                <BubbleGlow clock={clock} reduced={reduced} visible={visible} />
                {shown === null ? (
                    <Text style={s.thinking} accessibilityElementsHidden>
                        •••
                    </Text>
                ) : (
                    <AmountText style={s.bubbleText}>{shown}</AmountText>
                )}
            </View>
        </View>
    );
}

/** Savant's ring around the answer: the accent and lavender turning slowly. */
function BubbleGlow({
    clock,
    reduced,
    visible,
}: {
    clock: SharedValue<number>;
    reduced: boolean;
    visible: SharedValue<boolean>;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const [size, setSize] = useState({ width: 0, height: 0 });
    const stillTurn = useMemo(() => [{ rotate: 0 }], []);
    const turn = useDerivedValue(() => {
        if (reduced || !visible.value) return stillTurn;
        return [{ rotate: (clock.value / 3.2) * Math.PI * 2 }];
    });
    const ring = [
        colors.accent.primary,
        colors.accent.secondary,
        colors.background.primary,
        colors.accent.primary,
        colors.accent.secondary,
        colors.accent.primary,
    ];
    return (
        <View
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            onLayout={e => setSize(e.nativeEvent.layout)}
        >
            {size.width > 0 ? (
                <Canvas style={StyleSheet.absoluteFill}>
                    <RoundedRect
                        x={0.75}
                        y={0.75}
                        width={size.width - 1.5}
                        height={size.height - 1.5}
                        r={layout.radius.control}
                        style="stroke"
                        strokeWidth={1.5}
                    >
                        <SweepGradient
                            c={vec(size.width / 2, size.height / 2)}
                            colors={ring}
                            origin={vec(size.width / 2, size.height / 2)}
                            transform={turn}
                        />
                    </RoundedRect>
                </Canvas>
            ) : null}
        </View>
    );
}

export function KeyChips() {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    return (
        <View style={s.chips}>
            <View style={s.chip}>
                <Icon name="face-id" role="inline" color={colors.accent.primary} />
                <Text style={s.chipText}>{COPY.chipFaceId}</Text>
            </View>
            <View style={s.chip}>
                <Icon name="ledger" role="inline" color={colors.accent.primary} />
                <Text style={s.chipText}>{COPY.chipLedger}</Text>
            </View>
            <View style={s.chip}>
                <Icon name="locked" role="inline" color={colors.accent.primary} />
                <Text style={s.chipText}>{COPY.chipBackup}</Text>
            </View>
        </View>
    );
}

/** The room the case's rim and corners take from the face's width. */
const WATCH_FACE_MARGIN = 30;

/** The watch's face, fitted inside the case. */
export function WatchFace({ scale }: { scale: number }) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    return (
        <View style={s.stack}>
            <Text style={s.watchLabel}>{COPY.watchLabel}</Text>
            <AmountText
                style={[s.watchValue, { maxWidth: (WATCH.width - WATCH_FACE_MARGIN) * scale }]}
                {...figureFitProps}
            >
                {'$' + groupThousands(String(SAMPLE.watchUsd))}
            </AmountText>
            <AmountText style={s.watchFigure}>
                {'τ ' + groupThousands(SAMPLE.watchTao.toFixed(2))}
            </AmountText>
            <Text style={s.watchFigure}>{formatPercentChange(SAMPLE.watchChangePercent)} 24h</Text>
        </View>
    );
}

export function AlertTargetPill() {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    return (
        <View style={s.pill}>
            <Text style={s.pillText}>{COPY.alertTarget}</Text>
        </View>
    );
}

/** The push the alert sends, dropping from the top of the screen. */
export function AlertBanner({ visible }: { visible: boolean }) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    const insets = useSafeAreaInsets();
    const shown = useSharedValue(0);
    useEffect(() => {
        shown.value = visible
            ? withSpring(1, { damping: 16, stiffness: 180 })
            : withTiming(0, { duration: 250 });
    }, [visible, shown]);
    const drop = useAnimatedStyle(() => ({
        opacity: Math.min(1, shown.value * 2),
        transform: [{ translateY: (shown.value - 1) * 140 }],
    }));
    const body = fillCopy(COPY.alertBody, { amount: SAMPLE.alertTargetTao.toFixed(4) });
    return (
        <Animated.View
            pointerEvents="none"
            accessibilityElementsHidden={!visible}
            style={[s.banner, { top: insets.top + spacing.xs }, drop]}
        >
            <View style={s.bannerIcon}>
                <TaoLettermark size={typography.fontSize.xl} color={cinematicColors.foreground} />
            </View>
            <View style={s.bannerText}>
                <View style={s.bannerHead}>
                    <Text style={s.bannerTitle}>{COPY.alertTitle}</Text>
                    <Text style={s.caption}>{COPY.alertWhen}</Text>
                </View>
                <AmountText style={s.bannerBody}>{body}</AmountText>
            </View>
        </Animated.View>
    );
}

const artStyles = StyleSheet.create({
    layer: {
        position: 'absolute',
        left: 0,
        right: 0,
        alignItems: 'center',
    },
});

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        stack: {
            alignItems: 'center',
            gap: spacing.xs,
        },
        caption: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            textAlign: 'center',
        },
        priceRow: {
            flexDirection: 'row',
            alignItems: 'baseline',
            gap: spacing.md,
        },
        priceSymbol: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.address,
            color: colors.text.tertiary,
        },
        price: {
            ...amountFigures,
            fontSize: typography.fontSize.md,
            color: colors.text.primary,
        },
        stakeAmount: {
            ...amountFigures,
            fontSize: typography.fontSize.xxl,
            color: colors.text.primary,
        },
        alphaUnit: {
            fontFamily: typography.fontFamily.symbol,
            fontSize: typography.fontSize.lg,
            color: colors.accent.secondary,
        },
        cipher: {
            fontFamily: typography.fontFamily.address,
            fontSize: typography.fontSize.sm,
            color: colors.text.primary,
            textAlign: 'center',
        },
        pill: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.md,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.accent.primary + alpha.tint,
        },
        pillText: {
            ...textStyles(colors).label,
            color: colors.accent.primary,
        },
        chat: {
            alignSelf: 'stretch',
            gap: spacing.sm,
            paddingHorizontal: spacing.xl,
        },
        question: {
            alignSelf: 'flex-end',
            maxWidth: '86%',
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.control,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.md,
        },
        answer: {
            alignSelf: 'flex-start',
            maxWidth: '86%',
            minHeight: componentSizes.touchTarget,
            justifyContent: 'center',
            backgroundColor: colors.background.primary,
            borderRadius: layout.radius.control,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.md,
        },
        bubbleText: {
            ...textStyles(colors).body,
            fontSize: typography.fontSize.sm,
            color: colors.text.primary,
        },
        thinking: {
            ...textStyles(colors).body,
            color: colors.accent.secondary,
            letterSpacing: spacing.xs,
        },
        chips: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: spacing.sm,
            paddingHorizontal: spacing.lg,
        },
        chip: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.md,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.background.secondary,
        },
        chipText: {
            ...textStyles(colors).label,
            color: colors.text.primary,
        },
        watchLabel: {
            ...textStyles(colors).label,
            color: cinematicColors.foregroundMuted,
        },
        watchValue: {
            ...amountFigures,
            fontSize: typography.fontSize.xxl,
            color: cinematicColors.foreground,
        },
        watchFigure: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: cinematicColors.accent,
        },
        banner: {
            position: 'absolute',
            left: spacing.sm,
            right: spacing.sm,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            padding: spacing.md,
            borderRadius: layout.radius.card,
            backgroundColor: colors.background.elevated,
            zIndex: 9,
        },
        bannerIcon: {
            width: componentSizes.touchTarget - spacing.xs,
            height: componentSizes.touchTarget - spacing.xs,
            borderRadius: layout.radius.control - spacing.xs,
            backgroundColor: cinematicColors.trueBlack,
            alignItems: 'center',
            justifyContent: 'center',
        },
        bannerText: {
            flex: 1,
            minWidth: 0,
            gap: spacing.xs / 2,
        },
        bannerHead: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'baseline',
        },
        bannerTitle: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.semiBold,
            fontSize: typography.fontSize.sm,
            color: colors.text.primary,
        },
        bannerBody: {
            ...textStyles(colors).body,
            fontSize: typography.fontSize.sm,
            color: colors.text.secondary,
        },
    })
);
