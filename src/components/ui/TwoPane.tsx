/**
 * A list beside its detail, on a window with room for both.
 *
 * Each pane lays out as a window of its width (`WindowPane`): the 360 list page exactly as on
 * a phone, the detail as on a window of its own width, each with its own gutters. The split
 * comes from the module (`listDetailWidths`); the frame keeps both panes clear of the side
 * insets and draws the dotted seam between them. Sheets, toasts and the tab bar still read the app's window.
 *
 * With one pane the `kept` pane fills the window as the page it always was: the list, or the
 * detail where the detail is the page a phone shows (Wallet's assets). It stays at the same
 * place in the tree either way, so a fold never remounts it: its scroll, its sort and its
 * loaded rows survive the change of window.
 */
import React, { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Divider } from '@/src/components/ui/Divider';
import { useAppWindowLayout, WindowPane } from '@/src/hooks/useWindowLayout';
import { useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { clearOfSideInsets, listDetailWidths } from '@/src/theme/window-layout';

export function TwoPane({
    twoPane,
    list,
    detail,
    kept = 'list',
}: {
    /** Both panes are drawn; otherwise the `kept` pane alone, as on a phone. */
    twoPane: boolean;
    list: ReactNode;
    detail: ReactNode;
    kept?: 'list' | 'detail';
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const app = useAppWindowLayout();
    const widths = listDetailWidths(app);
    return (
        <View style={s.ground}>
            <View style={[s.row, twoPane && clearOfSideInsets(app.sideInsets)]}>
                {/* Keyed: a pane is matched by its name, never by how many stand before it. */}
                {(twoPane || kept === 'list') && (
                    <View key="list" style={twoPane ? { width: widths.list } : s.alone}>
                        <WindowPane width={twoPane ? widths.list : null}>{list}</WindowPane>
                    </View>
                )}
                {twoPane && (
                    <View key="seam" style={[s.seam, { width: widths.seam }]}>
                        <Divider vertical />
                    </View>
                )}
                {(twoPane || kept === 'detail') && (
                    <View key="detail" style={twoPane ? { width: widths.detail } : s.alone}>
                        <WindowPane width={twoPane ? widths.detail : null}>{detail}</WindowPane>
                    </View>
                )}
            </View>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        ground: { flex: 1, backgroundColor: colors.background.primary },
        row: { flex: 1, flexDirection: 'row' },
        alone: { flex: 1 },
        // A row, so the dotted line inside stands the panes' full height.
        seam: { flexDirection: 'row', justifyContent: 'center' },
    })
);
