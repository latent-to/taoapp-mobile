/**
 * The line between two `AccountListRow`s, in every account list. It ends where a row's rounded
 * selection fill turns straight, so a selected row never pokes out past the dots; between `flush`
 * rows, which have no fill, it runs the content's whole width.
 */
import { StyleSheet, View } from 'react-native';
import { Divider } from '@/src/components/ui/Divider';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function AccountListDivider({ flush = false }: { flush?: boolean }) {
    const layout = useModeLayout();
    if (flush) return <Divider />;
    return (
        <View style={styles(layout).divider}>
            <Divider />
        </View>
    );
}

const styles = memoStyles((layout: ModeLayout) =>
    StyleSheet.create({ divider: { marginHorizontal: layout.radius.control } })
);
