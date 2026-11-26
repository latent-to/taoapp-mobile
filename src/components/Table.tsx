import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    type LayoutChangeEvent,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    type ViewInstance,
} from 'react-native';
import Animated, {
    scrollTo,
    useAnimatedRef,
    useAnimatedScrollHandler,
} from 'react-native-reanimated';
import {
    useTheme,
    scrollEventThrottleMs,
    spacing,
    textStyles,
    typography,
    borderRadius,
    componentSizes,
    ColorPalette,
} from '@/src/theme';
import { LoadingSpinner } from './LoadingSpinner';
import { HorizontalScrollHint } from '@/src/components/ui/HorizontalScrollHint';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import { Divider } from '@/src/components/ui/Divider';
import type { SortMark } from '@/src/hooks/useTableSort';
import { Icon } from '@/src/components/icons';
import { SortHeaderLabel } from '@/src/components/ui/SortHeaderLabel';
import { memoStyles } from '@/src/theme/styles-cache';
import { GroundFill } from '@/src/components/ui/ScreenGround';
import { SEPARATOR_WIDTH, SeparatorLine } from '@/src/components/ui/SeparatorLine';
import { useFontScale } from '@/src/hooks/useFontScale';

export interface TableColumn<T> {
    key: string;
    title: string;
    width: number;
    /** Fixed space before a cell's text, included in measurement and header alignment. */
    leadingWidth?: number;
    render: (item: T) => React.ReactNode;
    headerAlign?: 'left' | 'center' | 'right';
    cellAlign?: 'left' | 'center' | 'right';
    /** What the sort button is called aloud, when the visible title is an abbreviation. */
    accessibilityTitle?: string;
}

export interface TableSortState {
    indicator: SortMark;
    selected: boolean;
    valueText: string;
}

export interface TableProps<T> {
    data: T[];
    frozenColumn: TableColumn<T>;
    scrollableColumns: TableColumn<T>[];
    keyExtractor: (item: T) => string;
    loading?: boolean;
    emptyMessage?: string;
    emptySubMessage?: string;
    onHeaderPress?: (key: string) => void;
    /**
     * The header's sort state per column, kept OUT of the column objects on
     * purpose: a sort tap then re-renders the header alone, while the column
     * definitions — and with them every memoized row — keep their identity.
     */
    sortStateFor?: (key: string) => TableSortState;
    /**
     * Each column's widest text, keyed like the columns. Given, a column is as wide as
     * what it holds — the measured widest of this and its title — plus one even gap,
     * instead of its spec width: the table's gaps read alike from end to end.
     */
    columnSamples?: Readonly<Record<string, string>>;
    /**
     * Whether the columns are the ones to show — false while a saved column choice is still
     * being read. The table's first showing waits for it, as it waits for the measure.
     */
    columnsReady?: boolean;
    /** Names each row for its flows: `${rowTestIDPrefix}-${key}`, keyed like the row. */
    rowTestIDPrefix?: string;
    /** Rows carry no index: a row that moves in a sort must not re-render for moving. */
    onRowPress?: (item: T) => void;
    /**
     * Content equality for one row. When two objects would draw the same
     * pixels, returning true lets the memoized row skip its re-render — the
     * whole point of precomputing cell strings upstream.
     */
    rowEquals?: (a: T, b: T) => boolean;
    /** The same, for the frozen cell alone, which usually draws far less than the row. */
    frozenRowEquals?: (a: T, b: T) => boolean;
    /** Opt-in gesture teaching; the host owns eligibility and its persisted acknowledgement. */
    scrollHint?: {
        enabled: boolean;
        layoutRevision: number;
        viewportRef: React.RefObject<ViewInstance | null>;
        onDismiss: () => void;
    };
}

/** The header row draws small; this stretches each sort target toward the 44pt minimum. */
const HEADER_HIT_SLOP = { top: 12, bottom: 12 } as const;

/** The one gap between two measured columns. */
const COLUMN_GAP = spacing.lg;

const getTextAlign = (align?: 'left' | 'center' | 'right') => align ?? 'right';

const alignToFlex = (align?: 'left' | 'center' | 'right') =>
    getTextAlign(align) === 'center'
        ? ('center' as const)
        : getTextAlign(align) === 'left'
          ? ('flex-start' as const)
          : ('flex-end' as const);

type TableStyles = ReturnType<typeof styles>;

interface RowSharedProps<T> {
    item: T;
    isLast: boolean;
    s: TableStyles;
    onRowPress?: (item: T) => void;
    rowEquals?: (a: T, b: T) => boolean;
}

/**
 * Two rows are the same render when every visual input matches: the item by
 * content (`rowEquals`, identity otherwise), every other prop — styles,
 * widths, columns, handlers, isLast — by identity. Comparing all of them, not
 * a chosen few, is what keeps a theme or Dynamic Type change from freezing
 * rows while the header moves on.
 */
function rowPropsEqual<T, P extends RowSharedProps<T>>(prev: P, next: P): boolean {
    for (const key of Object.keys(next) as Array<keyof P>) {
        if (key !== 'item' && prev[key] !== next[key]) return false;
    }
    return (next.rowEquals ?? Object.is)(prev.item, next.item);
}

interface FrozenRowProps<T> extends RowSharedProps<T> {
    frozenColumn: TableColumn<T>;
    frozenWidth: number;
    testID?: string;
}

function FrozenRowImpl<T>({
    item,
    isLast,
    frozenColumn,
    frozenWidth,
    s,
    onRowPress,
    testID,
}: FrozenRowProps<T>) {
    const content = (
        <View style={[s.frozenCell, { width: frozenWidth }]}>
            <View style={s.frozenCellContent}>{frozenColumn.render(item)}</View>
        </View>
    );
    return (
        <>
            {onRowPress ? (
                <TouchableOpacity
                    onPress={() => onRowPress(item)}
                    activeOpacity={0.7}
                    testID={testID}
                >
                    {content}
                </TouchableOpacity>
            ) : (
                content
            )}
            {/* The pinned pane's share of the line: the list's inset on its outer end. */}
            {!isLast && <Divider ends="start" />}
        </>
    );
}
const FrozenRow = React.memo(FrozenRowImpl, rowPropsEqual) as typeof FrozenRowImpl;

interface ScrollableRowProps<T> extends RowSharedProps<T> {
    columns: TableColumn<T>[];
    widthOf: (column: TableColumn<T>) => number;
}

function ScrollableRowImpl<T>({
    item,
    isLast,
    columns,
    widthOf,
    s,
    onRowPress,
}: ScrollableRowProps<T>) {
    const content = (
        <View style={s.tableRow}>
            {columns.map(column => (
                <View
                    key={column.key}
                    style={[
                        s.tableCell,
                        { width: widthOf(column), alignItems: alignToFlex(column.cellAlign) },
                    ]}
                >
                    {column.render(item)}
                </View>
            ))}
        </View>
    );
    return (
        <>
            {onRowPress ? (
                <TouchableOpacity onPress={() => onRowPress(item)} activeOpacity={0.7}>
                    {content}
                </TouchableOpacity>
            ) : (
                content
            )}
            {/* The scrolling pane's share, running on from the seam without a break. */}
            {!isLast && <Divider ends="end" />}
        </>
    );
}
const ScrollableRow = React.memo(ScrollableRowImpl, rowPropsEqual) as typeof ScrollableRowImpl;

/**
 * The screener table, split in two so the host can pin the header: `header` and `body`
 * are separate elements for the host's ScrollView, with the header meant for
 * `stickyHeaderIndices`. Each half carries its own horizontal ScrollView; the body's
 * drives and the header's follows on the UI thread, so the columns stay glued under
 * their titles at any scroll speed.
 *
 * The rows are plain memoized maps, not FlatLists: nested lists with their own
 * scrolling disabled virtualize nothing, they only add bookkeeping.
 */
/**
 * How many rows the first frame carries. A screenful is what the eye can check; the
 * rest arrive on the next frame, so opening the table does not wait for every row.
 */
const FIRST_FRAME_ROWS = 20;

export function useStickyTable<T>({
    data,
    frozenColumn,
    scrollableColumns,
    keyExtractor,
    loading = false,
    emptyMessage = 'No data available',
    emptySubMessage = 'Data will appear here when available.',
    onHeaderPress,
    sortStateFor,
    onRowPress,
    columnSamples,
    columnsReady = true,
    rowTestIDPrefix,
    rowEquals,
    frozenRowEquals = rowEquals,
    scrollHint,
}: TableProps<T>): { header: React.ReactElement; body: React.ReactElement; hint: React.ReactNode } {
    const { colors } = useTheme();
    const s = styles(colors);
    // Column widths hold text, and text follows the system font size — so the widths
    // follow too, and the table gets horizontally longer instead of cutting every cell
    // to a stub. The horizontal scroll is already there to absorb it.
    const fontScale = useFontScale();
    const scaled = useCallback((width: number) => Math.round(width * fontScale), [fontScale]);
    const frozenWidth = Math.max(componentSizes.touchTarget, scaled(frozenColumn.width));
    // Measured, not estimated: the digits, the face and the system font size all land
    // in the one width the layout reports. Set only when a width actually changes.
    const [measured, setMeasured] = useState<Readonly<Record<string, number>>>({});
    const onMeasure = useCallback((key: string, width: number) => {
        setMeasured(current =>
            current[key] !== undefined && Math.abs(current[key] - width) < 0.5
                ? current
                : { ...current, [key]: width }
        );
    }, []);
    // Until its columns are known and each has been measured once, the table is laid out on
    // guessed columns and widths and would visibly settle a frame later. So its first
    // showing waits, unseen, for both — a frame or two, no spinner — and from then on it
    // shows at once: a later change of columns is measured under the sheet that makes it.
    const measuredAll =
        columnsReady &&
        (!columnSamples || scrollableColumns.every(column => measured[column.key] !== undefined));
    const [settled, setSettled] = useState(false);

    const widthOf = useCallback(
        (column: TableColumn<T>) => {
            const natural = measured[column.key];
            const leadingWidth = column.leadingWidth ?? 0;
            if (natural === undefined || !columnSamples) return scaled(column.width) + leadingWidth;
            return Math.ceil(natural) + leadingWidth + COLUMN_GAP;
        },
        [measured, columnSamples, scaled]
    );

    // The scrolling pane is as wide as its columns, not as the screen: the row lines
    // it draws run the full width of the rows, however far they are scrolled.
    const scrollableWidth = useMemo(
        () => scrollableColumns.reduce((sum, column) => sum + widthOf(column), 0) + spacing.sm,
        [scrollableColumns, widthOf]
    );

    // Mounting every row in one frame is what makes the table slow to open on a long
    // list. The first frame draws a screenful; the next one draws the rest.
    const [renderedRows, setRenderedRows] = useState(FIRST_FRAME_ROWS);
    useEffect(() => {
        if (data.length <= FIRST_FRAME_ROWS) return;
        const frame = requestAnimationFrame(() => setRenderedRows(data.length));
        return () => cancelAnimationFrame(frame);
    }, [data]);
    const rows = useMemo(() => data.slice(0, renderedRows), [data, renderedRows]);

    const bodyRef = useRef<ViewInstance>(null);
    const headerRef = useRef<ViewInstance>(null);
    const [viewportWidth, setViewportWidth] = useState(0);
    const onViewportLayout = useCallback((event: LayoutChangeEvent) => {
        setViewportWidth(event.nativeEvent.layout.width);
    }, []);
    const hintDragStart = useRef<number | null>(null);
    const onHintDragStart = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
        hintDragStart.current = event.nativeEvent.contentOffset.x;
    }, []);
    const dismissScrollHint = scrollHint?.enabled ? scrollHint.onDismiss : undefined;
    const onHintDragEnd = useCallback(
        (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            const start = hintDragStart.current;
            hintDragStart.current = null;
            if (
                start !== null &&
                Math.abs(event.nativeEvent.contentOffset.x - start) >= spacing.lg
            ) {
                dismissScrollHint?.();
            }
        },
        [dismissScrollHint]
    );
    const headerScrollRef = useAnimatedRef<Animated.ScrollView>();
    const onBodyScroll = useAnimatedScrollHandler(event => {
        scrollTo(headerScrollRef, event.contentOffset.x, 0, false);
    });

    // The body's horizontal ScrollView unmounts for the spinner and the empty
    // state while the header's stays; without this the header keeps its old
    // offset and the remounted body starts at x=0 — titles over the wrong
    // columns. The animated ref's .current is the ScrollView instance, so this
    // is a plain JS call.
    const bodyHidden = loading || data.length === 0;
    useEffect(() => {
        if (bodyHidden) headerScrollRef.current?.scrollTo({ x: 0, y: 0, animated: false });
    }, [bodyHidden, headerScrollRef]);

    // Settled once rows have been shown on measured widths — not before, while there are
    // no rows and so nothing yet to measure.
    useEffect(() => {
        if (measuredAll && !bodyHidden) setSettled(true);
    }, [measuredAll, bodyHidden]);

    // The unseen first showing: not drawn, not touchable, not read out.
    const veiled = !settled && !measuredAll && !bodyHidden;
    const veil = veiled ? s.veiled : null;

    // One recipe for both header cells: the glyph shows the sort, and the
    // accessibility tree says the same thing in words — the discipline the
    // simple table's header already follows.
    const headerCell = (column: TableColumn<T>, style: object[]) => {
        const sort = sortStateFor?.(column.key);
        const indicator = sort?.indicator ?? '';
        return (
            <TouchableOpacity
                key={column.key}
                style={style}
                onPress={() => onHeaderPress?.(column.key)}
                disabled={!onHeaderPress || loading}
                hitSlop={HEADER_HIT_SLOP}
                accessibilityRole="button"
                accessibilityLabel={`Sort by ${column.accessibilityTitle ?? column.title}`}
                accessibilityState={sort ? { selected: sort.selected } : undefined}
                accessibilityValue={sort ? { text: sort.valueText } : undefined}
            >
                <View
                    style={[
                        s.headerContent,
                        {
                            justifyContent: alignToFlex(column.headerAlign),
                            paddingLeft: column.leadingWidth ?? 0,
                        },
                    ]}
                >
                    {loading ? (
                        // A loading table is skeleton head to toe: real titles over
                        // placeholder rows read as a page half born. Same cells, same
                        // heights — the titles land without a shift.
                        <SkeletonBox
                            width={Math.min(widthOf(column) - spacing.sm * 2, 40)}
                            height={typography.fontSize.xs}
                            borderRadius={borderRadius.sm}
                        />
                    ) : (
                        <SortHeaderLabel
                            title={column.title}
                            indicator={indicator}
                            selected={sort?.selected ?? false}
                            align={getTextAlign(column.headerAlign) === 'left' ? 'left' : 'right'}
                            titleStyle={[
                                s.tableHeaderCell,
                                { textAlign: getTextAlign(column.headerAlign) },
                            ]}
                        />
                    )}
                </View>
            </TouchableOpacity>
        );
    };

    const header = useMemo(
        () => (
            <View
                ref={headerRef}
                collapsable={false}
                style={[s.stickyHeaderRow, veil]}
                pointerEvents={veiled ? 'none' : 'auto'}
                accessibilityElementsHidden={veiled}
                importantForAccessibility={veiled ? 'no-hide-descendants' : 'auto'}
            >
                {/* Pinned over the rows: the screen's wash follows it as it pins. */}
                <GroundFill sticky />
                {headerCell(frozenColumn, [s.frozenHeaderCell, { width: frozenWidth }])}
                <Animated.ScrollView
                    horizontal
                    ref={headerScrollRef}
                    scrollEnabled={false}
                    showsHorizontalScrollIndicator={false}
                >
                    <View style={s.tableHeader}>
                        {scrollableColumns.map(column =>
                            headerCell(column, [
                                s.tableHeaderCellContainer,
                                { width: widthOf(column) },
                            ])
                        )}
                    </View>
                </Animated.ScrollView>
                <SeparatorLine />
            </View>
        ),
        [
            s,
            frozenColumn,
            scrollableColumns,
            onHeaderPress,
            sortStateFor,
            widthOf,
            frozenWidth,
            loading,
            veil,
            veiled,
        ]
    );

    const body = useMemo(() => {
        if (loading) {
            return (
                <View style={s.loadingContainer}>
                    <LoadingSpinner size={24} />
                </View>
            );
        }
        if (data.length === 0) {
            return (
                <View style={s.emptyContainer}>
                    <Text style={s.emptyText}>{emptyMessage}</Text>
                    <Text style={s.emptySubtext}>{emptySubMessage}</Text>
                </View>
            );
        }
        return (
            <View
                ref={bodyRef}
                collapsable={false}
                style={[s.tableContainer, veil]}
                pointerEvents={veiled ? 'none' : 'auto'}
                accessibilityElementsHidden={veiled}
                importantForAccessibility={veiled ? 'no-hide-descendants' : 'auto'}
            >
                {/* Off screen and as wide as it likes: each column's title — its sort arrow
                    reserved, so a sort never widens it — over its widest text. */}
                {columnSamples && (
                    <View
                        style={s.measure}
                        pointerEvents="none"
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                    >
                        {scrollableColumns.map(column => (
                            <View
                                key={column.key}
                                style={s.measureColumn}
                                onLayout={event =>
                                    onMeasure(column.key, event.nativeEvent.layout.width)
                                }
                            >
                                <View style={s.headerContent}>
                                    <Icon name="sorted-down" role="inline" />
                                    <Text style={s.tableHeaderCell}>{column.title}</Text>
                                </View>
                                <Text style={s.tableCell}>{columnSamples[column.key] ?? ''}</Text>
                            </View>
                        ))}
                    </View>
                )}
                {/* Frozen Column */}
                <View>
                    {rows.map((item, index) => (
                        <FrozenRow
                            key={keyExtractor(item)}
                            item={item}
                            isLast={index === data.length - 1}
                            frozenColumn={frozenColumn}
                            frozenWidth={frozenWidth}
                            testID={
                                rowTestIDPrefix
                                    ? `${rowTestIDPrefix}-${keyExtractor(item)}`
                                    : undefined
                            }
                            s={s}
                            onRowPress={onRowPress}
                            rowEquals={frozenRowEquals}
                        />
                    ))}
                </View>

                {/* Scrollable Columns — this scroll drives the header's */}
                <Animated.ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    onScroll={onBodyScroll}
                    onLayout={onViewportLayout}
                    onScrollBeginDrag={dismissScrollHint ? onHintDragStart : undefined}
                    onScrollEndDrag={dismissScrollHint ? onHintDragEnd : undefined}
                    scrollEventThrottle={scrollEventThrottleMs}
                >
                    <View style={{ width: scrollableWidth }}>
                        {rows.map((item, index) => (
                            <ScrollableRow
                                key={keyExtractor(item)}
                                item={item}
                                isLast={index === data.length - 1}
                                columns={scrollableColumns}
                                widthOf={widthOf}
                                s={s}
                                onRowPress={onRowPress}
                                rowEquals={rowEquals}
                            />
                        ))}
                    </View>
                </Animated.ScrollView>
            </View>
        );
    }, [
        s,
        loading,
        data,
        rows,
        frozenColumn,
        scrollableColumns,
        keyExtractor,
        onRowPress,
        onBodyScroll,
        onViewportLayout,
        dismissScrollHint,
        onHintDragStart,
        onHintDragEnd,
        rowTestIDPrefix,
        rowEquals,
        frozenRowEquals,
        emptyMessage,
        emptySubMessage,
        widthOf,
        frozenWidth,
        scrollableWidth,
        columnSamples,
        onMeasure,
        veil,
        veiled,
    ]);

    // Rendered by the host over its viewport so a vertical scroll cannot dismiss it.
    const hint =
        scrollHint?.enabled &&
        !bodyHidden &&
        measuredAll &&
        viewportWidth > 0 &&
        scrollableWidth > viewportWidth ? (
            <HorizontalScrollHint
                bodyRef={bodyRef}
                headerRef={headerRef}
                viewportRef={scrollHint.viewportRef}
                layoutRevision={scrollHint.layoutRevision}
                onDismiss={scrollHint.onDismiss}
            />
        ) : null;
    return { header, body, hint };
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // The Simple list's own header: the page's ground under the pinned titles, one
        // hairline beneath them, no plate and no grid — the two views read as one list.
        stickyHeaderRow: {
            flexDirection: 'row',
            backgroundColor: colors.background.primary,
            // The strip its edge line (SeparatorLine) is drawn in.
            paddingBottom: SEPARATOR_WIDTH,
        },
        tableContainer: {
            flexDirection: 'row',
        },
        veiled: {
            opacity: 0,
        },
        // Off screen and unbounded, so each column's texts keep their natural width.
        measure: {
            position: 'absolute',
            top: 0,
            left: 0,
            width: 10_000,
            opacity: 0,
            alignItems: 'flex-start',
        },
        measureColumn: {
            alignItems: 'flex-start',
        },
        frozenHeaderCell: {
            minHeight: componentSizes.touchTarget,
            paddingVertical: spacing.xs,
            paddingRight: spacing.sm,
            justifyContent: 'center',
        },
        // Width comes from the call site, scaled to the system font size.
        frozenCell: {
            minHeight: componentSizes.touchTarget,
            paddingVertical: spacing.xs,
            paddingRight: spacing.sm,
            justifyContent: 'center',
        },
        frozenCellContent: {
            justifyContent: 'center',
            width: '100%',
        },
        tableHeader: {
            flexDirection: 'row',
            minHeight: componentSizes.touchTarget,
            paddingVertical: spacing.xs,
            paddingLeft: spacing.sm,
        },
        tableHeaderCellContainer: {
            justifyContent: 'center',
            alignItems: 'center',
        },
        // Title and arrow sit together at the column's own edge; the side comes from
        // the call site.
        headerContent: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            width: '100%',
        },
        // The Simple header's titles — same face, weight and case — a step smaller, at
        // the grid's density: its columns are narrower than the list's three.
        tableHeaderCell: {
            ...textStyles(colors).overline,
            fontSize: typography.fontSize.xs,
            lineHeight: typography.fontSize.xs * typography.lineHeight.normal,
            flexShrink: 1,
        },
        // A row is a finger's height: taller than a dense grid line, shorter than the
        // Simple list's two-line rows, which carry a caption this table does not.
        tableRow: {
            flexDirection: 'row',
            minHeight: componentSizes.touchTarget,
            paddingVertical: spacing.xs,
            paddingLeft: spacing.sm,
        },
        tableCell: {
            ...textStyles(colors).label,
            color: colors.text.primary,
            justifyContent: 'center',
        },
        loadingContainer: {
            paddingVertical: spacing.xl,
            alignItems: 'center',
        },
        emptyContainer: {
            alignItems: 'center',
            paddingVertical: spacing.xl,
        },
        emptyText: {
            ...textStyles(colors).h3,
            color: colors.text.primary,
            marginBottom: spacing.xs,
        },
        emptySubtext: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            textAlign: 'center',
        },
    })
);
