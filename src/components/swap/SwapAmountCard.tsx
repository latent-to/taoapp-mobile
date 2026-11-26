/**
 * One side of the swap form: an amount, the token it is denominated in, and the balance
 * behind it.
 *
 * Both sides use this component and both are editable — typing into either one computes
 * the other. While that computation is in flight the figure is replaced by a skeleton of
 * the same height, so the card never changes shape and nothing below it moves.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
    Pressable,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type TextInputInstance,
} from 'react-native';
import Animated, {
    cancelAnimation,
    interpolateColor,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withDelay,
    withRepeat,
    withSequence,
    withTiming,
} from 'react-native-reanimated';
import { AccentRing } from '@/src/components/ui/AccentRing';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import { SUBNET_LOGO_DIMENSIONS, SubnetLogo } from '@/src/components/SubnetLogo';
import { SubstrateIdenticon } from '@/src/components/ui/SubstrateIdenticon';
import {
    alpha,
    amountFigures,
    chromeLabelProps,
    chromeMaxFontMultiplier,
    type ColorPalette,
    commandDress,
    figureFitProps,
    figureStyle,
    type ModeLayout,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { nextAmountText } from '@/src/lib/amount-input';
import { useAmountField } from '@/src/hooks/useAmountField';
import type { SwapSide } from '@/src/lib/swap/types';
import { AmountText } from '@/src/components/ui/AmountText';
import { HeldFigure } from '@/src/components/ui/HeldFigure';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { LiveHelpHint } from '@/src/components/swap/DetailsGroup';
import type { HelpContent } from '@/src/lib/help-topics';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon, type IconName } from '@/src/components/icons';
import { useFontScale } from '@/src/hooks/useFontScale';

interface SwapAmountCardProps {
    label: string;
    /** Optional spot price for a selected subnet; absent for Available TAO and fixed-token forms. */
    price?: { value: string; live?: boolean } | null;
    value: string;
    onChangeValue: (value: string) => void;
    /**
     * What is traded, as a button that changes it. Absent where the token is fixed (Send's
     * TAO): the card is then the figure alone, the full width, with nothing beside it.
     */
    token?: {
        side: SwapSide;
        label: string;
        onPress: () => void;
        testID: string;
    };
    /** The unit drawn before the figure: a fiat sign, τ, or the subnet's symbol. */
    unit: string;
    /**
     * The unit as VoiceOver should say it, where the sign alone is ambiguous or unsayable —
     * "kr" is three currencies, "CA$" reads as letters. Defaults to the drawn unit.
     */
    unitName?: string;
    /**
     * Where the unit is the fast currency-mode handle; the field itself still owns the
     * digits. Without it the unit is plain ink, and a tap on it lands in the field.
     */
    onPressUnit?: () => void;
    unitAccessibilityLabel?: string;
    unitDisabled?: boolean;
    /**
     * Point the switch out: each time this turns on — the page coming into view — the unit
     * glows three times in the accent and settles back, to say it can be tapped. Still
     * under Reduce Motion.
     */
    unitHint?: boolean;
    /**
     * The figure in the other unit, "≈ 1.83 τ" or "≈ $499.72", between the figure and the
     * balance, while the page speaks fiat (`showEquivalent`). Its line is always held,
     * empty in tokens: the figure and the balance never move, whatever the money.
     */
    equivalentText?: string | null;
    showEquivalent?: boolean;
    /**
     * The account's swap is in the air and this card is display only: its controls step
     * back to 40%, its figure keeps full ink in the secondary colour — dimming the number
     * itself put the light theme's trade below reading contrast.
     */
    held?: boolean;
    /** MAX keeps its place but waits: the balance it would fill is not the chain's yet. */
    maxDisabled?: boolean;
    /**
     * The card as a single field (Send's amount): the host names it above, as it names
     * every field; no balance line; the other unit's line only while it has something to
     * say. `label` still names the field to assistive tech.
     */
    compact?: boolean;
    /**
     * What the small figure is: Balance, Available, Staked. Drawn as a word, or as
     * `balanceIcon` — the word is then what assistive tech reads. Absent on a compact card.
     */
    balanceLabel?: string;
    balanceIcon?: IconName;
    balanceText?: string;
    /** The balance is being recomputed: a skeleton of its size covers it. */
    balanceHeld?: boolean;
    /**
     * Why the figure is less than what is held there, with both figures: beside it, so the
     * line itself stays one figure long.
     */
    balanceHelp?: HelpContent | null;
    onMax?: () => void;
    /**
     * The places the field's unit carries — the fiat's minor unit while it takes fiat,
     * none for yen — so a hardware key or a paste is cut by the same rule as the keypad.
     */
    maxDecimals?: number;
    /** Replaces the figure with a skeleton while the other side is being computed. */
    computing?: boolean;
    /**
     * The validator this side's stake leaves or lands on, when that choice is the user's:
     * a pill under the token's, since it names where on that token the stake sits.
     */
    /**
     * The side's choices are not open yet: the holdings the pickers sort and gate on are
     * still arriving. The pills keep their place and step back, never opening a sheet
     * over a form that is about to redraw itself.
     */
    choicesPending?: boolean;
    /** The card being worked on — its field, its token or its validator — wears the ring. */
    active?: boolean;
    /** Its amount is what blocks the trade: the ring turns to the error ink, over focus. */
    error?: boolean;
    onFocusChange?: (focused: boolean) => void;
    /** The field itself, for a control elsewhere that moves the typing here. */
    inputRef?: React.RefObject<TextInputInstance | null>;
    validator?: {
        /** What the choice is, for assistive tech: "From validator", "To validator". */
        label: string;
        hotkey: string;
        name: string;
        onPress: () => void;
        testID: string;
    };
    testID: string;
}

export function SwapAmountCard({
    label,
    price,
    value,
    onChangeValue,
    token,
    unit,
    unitName,
    onPressUnit,
    unitAccessibilityLabel,
    unitDisabled = false,
    unitHint = false,
    equivalentText = null,
    showEquivalent = false,
    compact = false,
    balanceLabel,
    balanceIcon,
    balanceText,
    balanceHeld = false,
    balanceHelp = null,
    held = false,
    maxDisabled = false,
    choicesPending = false,
    onMax,
    maxDecimals,
    computing = false,
    active = false,
    error = false,
    onFocusChange,
    inputRef: externalInputRef,
    validator,
    testID,
}: SwapAmountCardProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    // The field's own height follows the system font size; the skeleton that stands in
    // for it has no text to follow it with, so it gets the same room by arithmetic.
    const fontScale = useFontScale();
    const ownInputRef = useRef<TextInputInstance>(null);
    const inputRef = externalInputRef ?? ownInputRef;
    const amountField = useAmountField(value);
    const amountLineHeight = Math.round(AMOUNT_LINE_HEIGHT * fontScale);
    // The unit's glow, each time the hint turns on. Always attached, at rest
    // in the unit's own ink, so the glow never lingers in the accent when it stops midway:
    // cancelled, it is put back to rest, and the style follows.
    const reducedMotion = useReducedMotion();
    const unitGlow = useSharedValue(0);
    useEffect(() => {
        if (!unitHint || reducedMotion) return;
        unitGlow.value = withDelay(
            UNIT_HINT.delayMs,
            withRepeat(
                withSequence(
                    withTiming(1, { duration: UNIT_HINT.riseMs }),
                    withTiming(0, { duration: UNIT_HINT.fallMs })
                ),
                UNIT_HINT.times
            )
        );
        return () => {
            cancelAnimation(unitGlow);
            unitGlow.value = 0;
        };
    }, [unitHint, reducedMotion, unitGlow]);
    const restInk = held ? colors.text.secondary : colors.text.tertiary;
    const unitGlowStyle = useAnimatedStyle(
        () => ({
            color: interpolateColor(unitGlow.value, [0, 1], [restInk, colors.accent.primary]),
            transform: [{ scale: 1 + UNIT_HINT.swell * unitGlow.value }],
        }),
        [restInk, colors.accent.primary]
    );
    // The card's measured size, for the accent ring the chosen card wears.
    const [cardSize, setCardSize] = useState({ width: 0, height: 0 });

    // The figure shrinks to fit rather than scroll its first digits out of sight: the
    // unit and the number are measured at full size, off screen, and both are set as
    // large as the row allows — never below MIN_FIGURE_SCALE, where scrolling takes over.
    // Measured, not estimated: the digits, the point and the system font size are all
    // in the one width. The line height stays, so the card does not move as it shrinks.
    const [rowWidth, setRowWidth] = useState(0);
    const [naturalWidth, setNaturalWidth] = useState(0);
    const figureScale =
        rowWidth > 0 && naturalWidth > 0
            ? Math.max(
                  MIN_FIGURE_SCALE,
                  Math.min(
                      1,
                      Math.floor(((rowWidth - spacing.xs - CARET_ROOM) / naturalWidth) * 100) / 100
                  )
              )
            : 1;
    // Both lines shrink with the figure and are centred in a row that keeps the full
    // line's height: iOS sets a smaller figure at the bottom of a taller line, and the
    // fixed row is what holds the card still while the figure changes size.
    const figureSize = {
        fontSize: typography.fontSize.xxl * figureScale,
        lineHeight: AMOUNT_LINE_HEIGHT * figureScale,
    };

    // MAX: beside the balance where a token pill holds the right; in the pill's place
    // where the token is fixed and the card is the figure alone.
    const maxButton = onMax ? (
        <TouchableOpacity
            onPress={onMax}
            disabled={maxDisabled}
            style={[s.maxButton, (held || maxDisabled) && s.heldChrome]}
            hitSlop={MAX_HIT_SLOP}
            accessibilityRole="button"
            accessibilityState={{
                disabled: maxDisabled,
                busy: maxDisabled,
            }}
            accessibilityHint="Fills in the most this balance allows"
        >
            <Text style={s.maxText} maxFontSizeMultiplier={chromeMaxFontMultiplier}>
                MAX
            </Text>
        </TouchableOpacity>
    ) : null;

    return (
        // The whole card is the field's landing zone: a tap anywhere on it — the
        // label, the balance line, plain ground — hands the focus to its input. The
        // controls it hosts (the token pill, the validator row, MAX) answer their own
        // taps first, as nested touchables do. Invisible to assistive tech: the card's
        // parts speak for themselves.
        <Pressable
            style={[s.card, error && s.cardError]}
            accessible={false}
            onPress={() => inputRef.current?.focus()}
            onLayout={event => {
                const { width, height } = event.nativeEvent.layout;
                setCardSize(previous =>
                    previous.width === width && previous.height === height
                        ? previous
                        : { width, height }
                );
            }}
        >
            {/* The chosen card's edge: the flip button's gradient ring at half
             * strength, over the border slot the chrome line vacated. Error keeps
             * the plain red border — a wrong amount outranks where the focus is. */}
            {active && !error && cardSize.width > 0 && (
                <View style={s.ringDim} pointerEvents="none">
                    <AccentRing
                        width={cardSize.width}
                        height={cardSize.height}
                        radius={layout.radius.card}
                        stroke={1}
                    />
                </View>
            )}
            {/* The swap's heading owns its row; the unchanged picker stack is centered
             * in the body below it. Fixed-token forms retain their existing layout. */}
            {!compact && token && (
                <View style={s.heading}>
                    <Text style={s.label} {...chromeLabelProps}>
                        {label}
                    </Text>
                    {price && (
                        <View style={s.priceRow}>
                            <AmountText
                                style={s.price}
                                {...figureFitProps}
                                maxFontSizeMultiplier={chromeMaxFontMultiplier}
                                accessibilityLabel={`${token.label} price: ${price.value}`}
                                testID={`${testID}-price`}
                            >
                                {`Price ${price.value}`}
                            </AmountText>
                            {price.live === false && <HelpHint topic="swap-price-not-live" />}
                        </View>
                    )}
                </View>
            )}
            <View style={s.main}>
                <View style={[s.figureColumn, token && s.figureColumnHalf]}>
                    {/* Chrome, capped: the pair of cards keeps one height at any system
                     * font size, and the label never wraps beside the token button. */}
                    {!compact && !token && (
                        <Text style={s.label} {...chromeLabelProps}>
                            {label}
                        </Text>
                    )}
                    {/* The field stays mounted through a recompute; the skeleton only
                     * covers it, so the keyboard and the focus survive the figure landing. */}
                    <View>
                        {/* The unit and the figure at full size, where nobody sees them: the
                         * width they would need, for the scale above. */}
                        <View
                            style={s.measure}
                            pointerEvents="none"
                            accessibilityElementsHidden
                            importantForAccessibility="no-hide-descendants"
                        >
                            <View
                                style={s.measureRow}
                                onLayout={event => {
                                    const { width } = event.nativeEvent.layout;
                                    setNaturalWidth(previous =>
                                        previous === width ? previous : width
                                    );
                                }}
                            >
                                <Text style={s.unit}>{unit}</Text>
                                <Text style={s.amountMeasure}>{value || '0'}</Text>
                            </View>
                        </View>
                        {/* The unit leads the figure, the way a price tag reads — quiet ink,
                         * so the number stays the loudest thing on the card. A tap on it
                         * lands in the field, like a tap on the digits. */}
                        <View
                            style={[
                                s.amountRow,
                                { height: amountLineHeight + spacing.base },
                                computing && s.hidden,
                            ]}
                            pointerEvents={computing ? 'none' : 'auto'}
                            onLayout={event => {
                                const { width } = event.nativeEvent.layout;
                                // The row carries left-side touch space outside its visual bounds.
                                // Keep figure fitting tied to the original content width.
                                const visualWidth = Math.max(0, width - spacing.xxl);
                                setRowWidth(previous =>
                                    previous === visualWidth ? previous : visualWidth
                                );
                            }}
                        >
                            {onPressUnit ? (
                                <TouchableOpacity
                                    onPress={onPressUnit}
                                    hitSlop={UNIT_HIT_SLOP}
                                    disabled={unitDisabled}
                                    accessibilityRole="button"
                                    accessibilityLabel={unitAccessibilityLabel}
                                    accessibilityState={{ disabled: unitDisabled }}
                                >
                                    <Animated.Text style={[s.unit, figureSize, unitGlowStyle]}>
                                        {unit}
                                    </Animated.Text>
                                </TouchableOpacity>
                            ) : (
                                <Text
                                    style={[s.unit, figureSize, held && s.heldInk]}
                                    onPress={() => inputRef.current?.focus()}
                                    accessibilityElementsHidden
                                    importantForAccessibility="no"
                                >
                                    {unit}
                                </Text>
                            )}
                            <AppTextInput
                                ref={inputRef}
                                accessibilityLabel={`${label}, ${unitName ?? unit}`}
                                style={[s.amount, figureSize, held && s.heldInk]}
                                value={value}
                                onChangeText={next =>
                                    onChangeValue(nextAmountText(value, next, maxDecimals))
                                }
                                {...amountField}
                                placeholder="0"
                                placeholderTextColor={colors.text.tertiary}
                                keyboardType="decimal-pad"
                                /* The page's own pad does the typing; the system keyboard
                                 * stays down. The field remains a real text input — focus
                                 * routes the pad's keys, and a hardware keyboard still
                                 * types through the same filter. The caret is the native
                                 * blinking one, pinned to the end: the pad appends and
                                 * cuts there, so the end IS the place of input, and a
                                 * caret a tap could park mid-string would lie. */
                                showSoftInputOnFocus={false}
                                selection={{ start: value.length, end: value.length }}
                                selectionColor={colors.accent.primary}
                                onFocus={() => onFocusChange?.(true)}
                                onBlur={() => onFocusChange?.(false)}
                                testID={testID}
                            />
                        </View>
                        {computing && (
                            <View
                                style={[s.amountSkeleton, { height: amountLineHeight }]}
                                pointerEvents="none"
                            >
                                <SkeletonBox
                                    width="60%"
                                    height={Math.round(typography.fontSize.xxl * fontScale)}
                                />
                            </View>
                        )}
                    </View>

                    {/* The figure in the other unit, under it, while the page speaks
                     * fiat. The line is there before its figure is, so nothing below
                     * moves when it lands; a compact card keeps it only while fiat
                     * is spoken. */}
                    {(!compact || showEquivalent) && (
                        <AmountText
                            style={s.equivalent}
                            // A long figure shrinks in place rather than losing its end: the
                            // line's height is fixed, so the card does not move.
                            {...figureFitProps}
                            maxFontSizeMultiplier={chromeMaxFontMultiplier}
                            testID={`${testID}-equivalent`}
                        >
                            {(showEquivalent && equivalentText) || ' '}
                        </AmountText>
                    )}

                    {/* The balance under the figures it limits, in the same half: it names
                     * itself, MAX right after it. */}
                    {!compact && (
                        <View style={s.footer}>
                            <View style={s.balanceGroup}>
                                {/* The icon in a row of its own beside the figure, never inside
                                 * its text: a figure that shrinks to fit shrinks alone. */}
                                {balanceIcon ? (
                                    <Icon
                                        name={balanceIcon}
                                        role="inline"
                                        color={colors.text.tertiary}
                                    />
                                ) : null}
                                <HeldFigure held={balanceHeld} style={s.balanceHold}>
                                    <AmountText
                                        style={s.balance}
                                        // Beside MAX in half a card: a large holding shrinks to
                                        // fit instead of cutting off its last digits and its unit.
                                        {...figureFitProps}
                                        maxFontSizeMultiplier={chromeMaxFontMultiplier}
                                        accessibilityLabel={`${balanceLabel} ${balanceText}`}
                                        testID={`${testID}-balance`}
                                    >
                                        {balanceIcon ? null : (
                                            <Text style={s.balanceLabel}>{balanceLabel} </Text>
                                        )}
                                        {balanceText}
                                    </AmountText>
                                </HeldFigure>
                                {balanceHelp ? <LiveHelpHint content={balanceHelp} /> : null}
                                {token ? maxButton : null}
                            </View>
                        </View>
                    )}
                </View>

                {/* The side's choices, one column: what is traded and, when the choice
                 * exists, where it sits. One select idiom for both rows — mark in a
                 * shared slot, name off the left edge, chevron on the right — and one
                 * width, the wider row's, so the pair reads as a single control.
                 * Centred against the card whether it is one row or two. */}
                {!token && maxButton ? <View style={s.maxColumn}>{maxButton}</View> : null}
                {token && (
                    <View style={s.pillColumn}>
                        <TouchableOpacity
                            style={[s.sidePill, (held || choicesPending) && s.heldChrome]}
                            onPress={token.onPress}
                            disabled={choicesPending}
                            activeOpacity={0.7}
                            hitSlop={PILL_HIT_SLOP}
                            accessibilityRole="button"
                            accessibilityState={{ disabled: choicesPending, busy: choicesPending }}
                            // Which side, and what is on it — not the mark and the chevron glyph.
                            accessibilityLabel={`${label}: ${token.label}`}
                            accessibilityHint="Choose a token"
                            testID={token.testID}
                        >
                            {/* Free TAO wears the same white τ disc the wallet's rows wear:
                            the token's identity is the pill's one bright mark. */}
                            <SubnetLogo
                                netuid={token.side.kind === 'netuid' ? token.side.netuid : 0}
                                size="md"
                            />
                            <Text
                                style={s.sideLabel}
                                numberOfLines={1}
                                maxFontSizeMultiplier={chromeMaxFontMultiplier}
                            >
                                {token.label}
                            </Text>
                            <Icon
                                name="expand"
                                role="control"
                                color={colors.text.tertiary}
                                style={s.pillChevron}
                            />
                        </TouchableOpacity>
                        {validator && (
                            <TouchableOpacity
                                style={[s.validatorPill, (held || choicesPending) && s.heldChrome]}
                                onPress={validator.onPress}
                                disabled={choicesPending}
                                activeOpacity={0.7}
                                hitSlop={PILL_HIT_SLOP}
                                accessibilityRole="button"
                                accessibilityState={{
                                    disabled: choicesPending,
                                    busy: choicesPending,
                                }}
                                accessibilityLabel={`${validator.label}: ${validator.name}`}
                                accessibilityHint="Choose a validator"
                                testID={validator.testID}
                            >
                                {/* The identicon centred in the token mark's slot, so the two
                                 * names share a left edge to the pixel. */}
                                <View style={s.markSlot}>
                                    {validator.hotkey !== '' && (
                                        <SubstrateIdenticon
                                            value={validator.hotkey}
                                            size={VALIDATOR_MARK_SIZE}
                                        />
                                    )}
                                </View>
                                <Text
                                    style={s.validatorName}
                                    numberOfLines={1}
                                    maxFontSizeMultiplier={chromeMaxFontMultiplier}
                                >
                                    {validator.name}
                                </Text>
                                <Icon
                                    name="expand"
                                    role="control"
                                    color={colors.text.tertiary}
                                    style={s.pillChevron}
                                />
                            </TouchableOpacity>
                        )}
                    </View>
                )}
            </View>
        </Pressable>
    );
}

/** The validator's identicon, a notch under the token logo it sits beneath. */
const VALIDATOR_MARK_SIZE = 16;
/** The pills' painted height; the touch target reaches 44pt through the hit slop. */
const PILL_MIN_HEIGHT = 36;
/**
 * The capsule is concentric on both ends: each glyph's inset from its edge
 * equals that same glyph's own gap above and below. The disc and the chevron
 * are different sizes, so the two ends carry different paddings — one formula,
 * two readings. A shared side padding reads as the mark floating loose on one
 * end and the chevron pressed to the other.
 */
const PILL_INSET = (PILL_MIN_HEIGHT - SUBNET_LOGO_DIMENSIONS.md.height) / 2;
const CHEVRON_INSET = (PILL_MIN_HEIGHT - typography.fontSize.sm) / 2;
/** Tops the painted 36 up to the 44pt the HIG asks of the finger. */
const PILL_HIT_SLOP = { top: spacing.xs, bottom: spacing.xs };
/**
 * The MAX chip paints ~26pt; the slop takes the finger's target toward the 44pt the
 * HIG asks. Vertical only, and a miss above it still lands in the field the chip
 * fills — the neighbours all serve the same amount.
 */
const MAX_HIT_SLOP = { top: spacing.sm, bottom: spacing.sm };
/**
 * The amount row extends invisibly left and vertically (see its cancelling padding/margins),
 * so this full target stays inside its parent without taking taps from the field on the right.
 */
const UNIT_HIT_SLOP = { top: spacing.sm, bottom: spacing.sm, left: spacing.xxl };
/**
 * The unit's glow: after the card has settled, up to the accent quickly and back to its
 * ink slowly, three times over — enough to be seen, then it rests. It swells a little as
 * it glows: on the light page the accent and the unit's ink are nearly one lightness, and
 * colour alone would pass unseen. A transform, so nothing around it moves.
 */
const UNIT_HINT = { delayMs: 600, riseMs: 350, fallMs: 650, times: 3, swell: 0.2 } as const;
/**
 * How far the equivalent line is let down from its tucked place, so its ink stands midway
 * between the digits above and the balance line below. Measured on device at the default
 * text size: 5pt above and 15.6pt below before it, even after.
 */
const EQUIVALENT_DROP = spacing.xs * 1.25;
/** One small line — the caption, the equivalent, the balance — at the label face. */
const SMALL_LINE_HEIGHT = typography.fontSize.xs * typography.lineHeight.normal;
/** Enough vertical room for the amount face at `fontSize.xxl`, ascenders included. */
const AMOUNT_LINE_HEIGHT = Math.round(typography.fontSize.xxl * 1.35);
/** The smallest the figure gets, as a share of its size, before it scrolls instead. */
const MIN_FIGURE_SCALE = 0.55;
/** Room for the caret after the last digit. */
const CARET_ROOM = 2;

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        card: {
            // A step less above and below than at the sides: the half holds four lines.
            // The ecosystem's own field ground — the extension draws its inputs
            // as filled fields on the page (2026-09-24), and these cards
            // are the page's two fields. The border slot is ALWAYS there, held
            // transparent at rest, so no state can add an edge or move a pixel:
            // error recolors it, and the chosen card wears the accent ring over it.
            backgroundColor: colors.accent.primary + alpha.tint,
            borderWidth: 1,
            borderColor: 'transparent',
            borderRadius: layout.radius.card,
            paddingHorizontal: spacing.base,
            paddingVertical: spacing.md,
            gap: spacing.sm,
        },
        // A wrong amount outranks where the focus is.
        cardError: {
            borderColor: colors.status.error,
        },
        // The ring at half strength: the full gradient the Ask Savant glyph and the
        // flip button wear reads as a shout on a surface this large.
        ringDim: {
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            opacity: 0.5,
        },
        maxButton: {
            paddingHorizontal: spacing.sm,
            paddingVertical: spacing.xs,
            borderRadius: layout.radius.pill,
            // A step past the field it sits in, so it never dissolves into the card's wash.
            ...commandDress(colors).fill,
        },
        maxText: commandDress(colors).label,

        heading: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
        },
        priceRow: {
            flex: 1,
            minWidth: 0,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: spacing.xs,
        },
        price: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.secondary,
            textAlign: 'right',
            writingDirection: 'ltr',
            flexShrink: 1,
        },
        main: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            gap: spacing.sm,
        },
        // Caption, figure, the equivalent in fiat, and the balance: the same four lines
        // whatever the money.
        figureColumn: {
            flex: 1,
            gap: spacing.sm,
        },
        // Beside the token pills, half the card is the text's, no more: the figure scales
        // down inside its half instead of crowding the pills' side.
        figureColumnHalf: {
            maxWidth: '50%',
        },
        label: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        amountRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            // Cancelling padding and negative margins enlarge only the hit-test parent:
            // visual position, row contribution and the field's width stay unchanged.
            marginLeft: -spacing.xxl,
            paddingLeft: spacing.xxl,
            marginVertical: -spacing.sm,
            paddingVertical: spacing.sm,
        },
        // The figure's size in the placeholder's ink, but the amounts' mono face: the
        // UI face draws τ as a Cyrillic "т"; the mono one draws the Greek letter, the
        // same τ the balances wear.
        unit: {
            ...figureStyle(typography.fontSize.xxl),
            fontFamily: typography.fontFamily.symbol,
            lineHeight: AMOUNT_LINE_HEIGHT,
            color: colors.text.tertiary,
        },
        // Off screen and as wide as it likes, so the figure inside keeps its natural width.
        measure: {
            position: 'absolute',
            top: 0,
            left: 0,
            width: 10_000,
            opacity: 0,
            flexDirection: 'row',
            alignItems: 'flex-start',
        },
        measureRow: {
            flexDirection: 'row',
        },
        amountMeasure: {
            ...figureStyle(typography.fontSize.xxl),
            lineHeight: AMOUNT_LINE_HEIGHT,
        },
        amount: {
            flex: 1,
            ...figureStyle(typography.fontSize.xxl),
            // The amount face is taller than its point size, and an input left to size
            // itself clipped the top of every digit. The line height reserves the room;
            // a fixed height would not follow the system font size and cut the digits.
            lineHeight: AMOUNT_LINE_HEIGHT,
            color: colors.text.primary,
            padding: 0,
        },
        // Height is set at the call site, scaled to the system font size.
        // Laid over the field it stands in for, at the field's own height.
        amountSkeleton: {
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            justifyContent: 'center',
        },
        // Full ink, quieter colour: readable through the flight in both themes.
        heldInk: {
            color: colors.text.secondary,
        },
        // What acts steps back while the flight holds the page.
        heldChrome: {
            opacity: 0.4,
        },
        hidden: {
            opacity: 0,
        },
        // The fixed-token card's right column: MAX, centred against the figure.
        maxColumn: {
            alignSelf: 'stretch',
            justifyContent: 'center',
        },
        // The card's right column: as wide as its widest pill and no wider, capped at
        // half the card, centred below the heading whether it holds one row or two.
        pillColumn: {
            alignSelf: 'stretch',
            justifyContent: 'center',
            alignItems: 'stretch',
            gap: spacing.sm,
            maxWidth: '50%',
        },
        // One select row: the mark, the name off the left edge, the chevron on the right.
        sidePill: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            minHeight: PILL_MIN_HEIGHT,
            paddingLeft: PILL_INSET,
            paddingRight: CHEVRON_INSET,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.background.primary,
        },
        pillChevron: {
            marginLeft: 'auto',
        },
        // The token mark's footprint, holding the smaller identicon: the two rows'
        // names start on the same pixel.
        markSlot: {
            width: SUBNET_LOGO_DIMENSIONS.md.width,
            height: SUBNET_LOGO_DIMENSIONS.md.height,
            alignItems: 'center',
            justifyContent: 'center',
        },
        sideLabel: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
            flexShrink: 1,
        },
        // As tall as the MAX chip whether or not the card has one, so both cards' lines
        // sit alike and a card without MAX gives its text the whole half.
        // A step under the equivalent, not the column's full gap; it takes back what the
        // equivalent was let down by, so the balance line itself never moves.
        footer: {
            marginTop: -spacing.xs - EQUIVALENT_DROP,
            minHeight: SMALL_LINE_HEIGHT + 2 * spacing.xs,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
        },
        balanceGroup: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            flexShrink: 1,
        },
        // The token pill's capsule, a size down: the same kind of choice, one level under.
        validatorPill: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            minHeight: PILL_MIN_HEIGHT,
            paddingLeft: PILL_INSET,
            paddingRight: CHEVRON_INSET,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.background.primary,
        },
        validatorName: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
            flexShrink: 1,
        },
        // The figure in the other unit: a step quieter than the balance, the balance's face,
        // tucked up into the figure line's own air, then let down by EQUIVALENT_DROP so its
        // ink sits midway between the digits and the balance line.
        equivalent: {
            marginTop: -(spacing.sm + spacing.xs) + EQUIVALENT_DROP,
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.tertiary,
            writingDirection: 'ltr',
        },
        // Names the small figure without competing with it.
        balanceLabel: {
            color: colors.text.tertiary,
        },
        // The cover hugs the figure, which may still shrink to fit beside MAX.
        balanceHold: { flexShrink: 1 },
        // The side label may be an RTL subnet symbol, which would otherwise be reordered
        // in front of the figure.
        balance: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.secondary,
            flexShrink: 1,
            writingDirection: 'ltr',
        },
    })
);
