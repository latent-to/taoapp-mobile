import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { CheckboxMark } from '@/src/components/ui/CheckboxMark';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { spacing, textStyles, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { inlineHints } from '@/src/lib/help-topics';
import { ALL_COLUMNS, COLUMN_SECTIONS, DEFAULT_VISIBLE_COLUMNS } from './columns';
import { Icon } from '@/src/components/icons';

interface TableViewSheetProps {
    visible: boolean;
    onClose: () => void;
    isSimpleMode: boolean;
    visibleColumns: Set<string>;
    simpleColumnKey: string;
    onToggleColumn: (key: string) => void;
    onApplyColumnSet: (keys: string[]) => void;
}

/**
 * The Table view sheet: the configuration of the view this level shows — the one
 * column of choice for Simple, the sectioned column set with its counter and a pinned
 * Default · All footer for Advanced. The level itself lives in Settings.
 */
export function TableViewSheet({
    visible,
    onClose,
    isSimpleMode,
    visibleColumns,
    simpleColumnKey,
    onToggleColumn,
    onApplyColumnSet,
}: TableViewSheetProps) {
    const { colors } = useTheme();
    const modeLayout = useModeLayout();
    const s = styles(colors, modeLayout);

    const isDefaultColumnSet =
        visibleColumns.size === DEFAULT_VISIBLE_COLUMNS.length &&
        DEFAULT_VISIBLE_COLUMNS.every(key => visibleColumns.has(key));
    const isEveryColumnShown = visibleColumns.size === ALL_COLUMNS.length;

    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            title="Table view"
            footer={
                isSimpleMode ? (
                    <View style={s.footer}>
                        <Text style={s.footerHint}>{inlineHints['table-simple-columns']}</Text>
                    </View>
                ) : (
                    <View style={s.footer}>
                        {/* The wide table's one comfort worth saying: it opens full screen
                            sideways. */}
                        <Text style={s.footerHint}>{inlineHints['table-rotate']}</Text>
                        <View style={s.footerActions}>
                            <TouchableOpacity
                                testID="columns-default-button"
                                disabled={isDefaultColumnSet}
                                onPress={() => onApplyColumnSet(DEFAULT_VISIBLE_COLUMNS)}
                                accessibilityRole="button"
                                accessibilityLabel="Reset columns to default"
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            >
                                <Text
                                    style={[
                                        s.footerAction,
                                        isDefaultColumnSet && s.footerActionDisabled,
                                    ]}
                                >
                                    Default
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                testID="columns-all-button"
                                disabled={isEveryColumnShown}
                                onPress={() =>
                                    onApplyColumnSet(ALL_COLUMNS.map(column => column.key))
                                }
                                accessibilityRole="button"
                                accessibilityLabel="Show all columns"
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            >
                                <Text
                                    style={[
                                        s.footerAction,
                                        isEveryColumnShown && s.footerActionDisabled,
                                    ]}
                                >
                                    All
                                </Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                )
            }
        >
            <View style={s.sectionTitleRow}>
                <Text style={s.sectionTitle}>Select columns</Text>
                {!isSimpleMode && (
                    <Text style={s.columnCount}>
                        {visibleColumns.size} of {ALL_COLUMNS.length} shown
                    </Text>
                )}
            </View>

            {COLUMN_SECTIONS.map(section => (
                <View key={section.title}>
                    <View style={s.columnSectionTitle}>
                        <GroupTitle title={section.title} />
                    </View>
                    {section.data.map(item => {
                        const isNameOrPrice = item.key === 'subnet_name' || item.key === 'price';
                        const isChecked = isSimpleMode
                            ? isNameOrPrice || item.key === simpleColumnKey
                            : visibleColumns.has(item.key);
                        const isPinned = isSimpleMode && isNameOrPrice;

                        return (
                            <TouchableOpacity
                                key={item.key}
                                testID={`column-item-${item.key}`}
                                style={s.columnItem}
                                onPress={() => onToggleColumn(item.key)}
                                disabled={isPinned}
                                accessibilityRole="checkbox"
                                accessibilityLabel={item.title}
                                accessibilityHint={isPinned ? 'Always shown' : undefined}
                                accessibilityState={{ checked: isChecked, disabled: isPinned }}
                            >
                                <Text
                                    style={[s.columnItemText, isPinned && s.columnItemTextDisabled]}
                                >
                                    {item.title}
                                </Text>
                                {isPinned ? (
                                    // Fixed, not merely checked: the pin says these two
                                    // are part of the layout, no checkbox to wonder about.
                                    <Icon name="pin" role="control" color={colors.text.tertiary} />
                                ) : (
                                    <CheckboxMark checked={isChecked} />
                                )}
                            </TouchableOpacity>
                        );
                    })}
                </View>
            ))}
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        sectionTitleRow: {
            flexDirection: 'row',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            marginBottom: spacing.sm,
        },
        sectionTitle: {
            ...textStyles(colors).h3,
            color: colors.text.primary,
        },
        columnCount: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        columnSectionTitle: {
            marginTop: spacing.md,
            marginBottom: spacing.xs,
        },
        columnItem: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.base,
            // The card-on-a-sheet step: plain `secondary` dissolves into the dark sheet.
            backgroundColor: colors.background.sheetCard,
            borderRadius: layout.radius.control,
            marginBottom: spacing.sm,
        },
        columnItemText: {
            ...textStyles(colors).body,
            color: colors.text.primary,
        },
        /* Locked rows say so with quieter ink, not with opacity — the control-state
         * rule: a dimmed ghost reads as broken, muted content reads as decided. */
        columnItemTextDisabled: {
            color: colors.text.tertiary,
        },
        // The visible floor of the scroll area, same hairline as everywhere.
        footer: {
            borderTopWidth: 1,
            borderTopColor: colors.separator.line,
            paddingTop: spacing.sm,
            gap: spacing.xs,
        },
        footerActions: {
            flexDirection: 'row',
            justifyContent: 'center',
            gap: spacing.xxl,
        },
        footerAction: {
            ...textStyles(colors).body,
            // The accent pushed toward ink — the role for accent read as text.
            color: colors.accent.subtle,
            paddingVertical: spacing.xs,
        },
        footerActionDisabled: {
            color: colors.text.tertiary,
        },
        footerHint: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
            textAlign: 'center',
        },
    })
);
