/**
 * The title of a screen, drawn the same way on every screen, with its offset chosen once.
 * A screen passes a title and, if it has any, the controls that belong
 * beside it. It does not get to move it.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View, type ViewProps } from 'react-native';
import {
    appLayout,
    componentSizes,
    labelMinimumFontScale,
    spacing,
    touchHitSlopIconButton,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useHelp } from '@/src/contexts/HelpContext';
import { helpTopic, type HelpTopicId } from '@/src/lib/help-topics';
import { HeaderIconButton } from './HeaderIconButton';
import { Icon } from '@/src/components/icons';

interface ScreenHeaderProps {
    title: string;
    /** Controls that belong beside the title — search, filters, a settings gear. */
    actions?: React.ReactNode;
    /** The trailing row's real frame, for overlays anchored to one of its buttons. */
    onActionsLayout?: ViewProps['onLayout'];
    /**
     * The screen's `(?)`: last on the right, a header button like the loupe beside it —
     * the same ink, size and 44pt square, so neither one's touch area runs into the other's.
     */
    help?: HelpTopicId;
    /** Shows a back chevron before the title. */
    onBack?: () => void;
    /** Shows a close cross before the title, for a screen presented as a sheet. */
    onClose?: () => void;
    /** A line under the title, for context the title cannot carry on its own. */
    subtitle?: string;
    testID?: string;
}

const backHitSlop = { ...touchHitSlopIconButton, top: spacing.md, bottom: spacing.md };

/**
 * The back (or close) control on its own, for a screen whose header is too custom for
 * `ScreenHeader` but must keep its chevron: same centered glyph and a 44pt hit area
 * that does not increase the title row height.
 */
export function ScreenBackButton({
    onPress,
    close,
    label,
    disabled,
    testID,
}: {
    onPress: () => void;
    /** Draws the close cross instead of the back chevron. */
    close?: boolean;
    /** Optional visible label within the same accessible touch target. */
    label?: string;
    /** Holds the way back shut — for a window where leaving would strand work in flight. */
    disabled?: boolean;
    testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);

    return (
        <TouchableOpacity
            testID={testID}
            style={[s.back, label !== undefined && s.backWithLabel]}
            hitSlop={backHitSlop}
            onPress={onPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={label ?? (close ? 'Close' : 'Back')}
            accessibilityState={{ disabled: disabled === true }}
        >
            <Icon
                name={close ? 'close' : 'back'}
                role="control"
                color={label ? colors.accent.primary : colors.text.primary}
            />
            {label !== undefined && <Text style={s.backLabel}>{label}</Text>}
        </TouchableOpacity>
    );
}

/** A header's `(?)`: opens the topic, as every hint does, dressed as a header button. */
function HeaderHelpButton({ topic }: { topic: HelpTopicId }) {
    const { showHelp } = useHelp();
    return (
        <HeaderIconButton
            icon="help"
            label={`About ${helpTopic(topic).title.toLowerCase()}`}
            onPress={() => showHelp(topic)}
            testID={`help-hint-${topic}`}
        />
    );
}

export function ScreenHeader({
    title,
    actions,
    onActionsLayout,
    help,
    onBack,
    onClose,
    subtitle,
    testID,
}: ScreenHeaderProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const hasBack = onBack !== undefined || onClose !== undefined;
    // The actions overlay the row (see `actions` below), so the title does not know
    // they are there and a long title — or a large system font — runs underneath
    // them. Measuring them and keeping the title out of that strip keeps it truncating
    // before the actions.
    const [actionsWidth, setActionsWidth] = React.useState(0);
    const hasActions = actions != null || help !== undefined;

    return (
        <View style={s.header}>
            <View style={s.row}>
                {hasBack && <ScreenBackButton onPress={(onBack ?? onClose)!} close={!onBack} />}
                <Text
                    style={[
                        s.title,
                        // Gated on the prop too: a measured width outlives the actions
                        // when a screen stops passing them, and the phantom margin
                        // would truncate the title against nothing.
                        hasActions &&
                            actionsWidth > 0 && {
                                marginRight: actionsWidth + spacing.sm,
                            },
                    ]}
                    accessibilityRole="header"
                    testID={testID}
                    numberOfLines={1}
                    // A title squeezed by the header's buttons gives a step before it
                    // truncates — only on overflow, so every title that fits keeps its size.
                    adjustsFontSizeToFit
                    minimumFontScale={labelMinimumFontScale}
                >
                    {title}
                </Text>
                {hasActions && (
                    <View
                        style={s.actions}
                        onLayout={e => {
                            setActionsWidth(e.nativeEvent.layout.width);
                            onActionsLayout?.(e);
                        }}
                    >
                        {actions}
                        {help !== undefined && <HeaderHelpButton topic={help} />}
                    </View>
                )}
            </View>
            {subtitle && <Text style={s.subtitle}>{subtitle}</Text>}
        </View>
    );
}

/**
 * The space the header keeps under itself: the whole gap from the title to the page's first
 * block, so a page adds none of its own. It matches the pinned account picker's, so the tabs
 * share one header rhythm.
 */
export const screenHeaderBottomInset = appLayout.titleGap;

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // No horizontal padding: the screen gutter is the wrapper's job, and adding to it here
        // would stack an offset on top of it.
        header: {
            paddingTop: spacing.sm,
            paddingBottom: screenHeaderBottomInset,
            gap: spacing.xs,
        },
        // The title sets the row height; the back glyph gets its hit area through hitSlop.
        row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        back: {
            width: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        backWithLabel: {
            width: 'auto',
            flexDirection: 'row',
            gap: spacing.xs,
            minHeight: componentSizes.touchTarget,
        },
        backLabel: {
            fontFamily: typography.fontFamily.display,
            fontSize: typography.fontSize.xs,
            color: colors.accent.primary,
        },
        title: { ...textStyles(colors).h2, flex: 1, color: colors.text.primary },
        actions: {
            position: 'absolute',
            right: 0,
            top: '50%',
            transform: [{ translateY: '-50%' }],
            flexDirection: 'row',
            alignItems: 'center',
            // A hair apart, as a sheet's title controls: a lit one's fill never runs into its
            // neighbour's (2026-10-28).
            gap: spacing.xxs,
        },
        subtitle: { ...textStyles(colors).caption },
    })
);
