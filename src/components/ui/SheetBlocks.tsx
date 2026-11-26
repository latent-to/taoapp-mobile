/**
 * The body of every details sheet, laid out as Swap's "Transaction details" is
 * (2026-10-27): an optional head saying what the sheet is about, then its blocks, a dotted line
 * between them and a step of 16 around each line. One component, so no sheet spaces or parts its
 * blocks its own way.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Divider } from '@/src/components/ui/Divider';
import { spacing } from '@/src/theme';

export function SheetBlocks({
    head,
    ruledAbove = false,
    children,
    testID,
}: {
    /** Who or what the sheet is about — a site, say; parted from the blocks by a line. */
    head?: React.ReactNode;
    /** A line before the first block too: the host draws the head above this body. */
    ruledAbove?: boolean;
    /** The blocks, in order; a null one is left out with its line. */
    children: React.ReactNode;
    testID?: string;
}) {
    const blocks = React.Children.toArray(children);
    const ruledFirst = ruledAbove || head !== undefined;
    return (
        <View style={styles.blocks} testID={testID}>
            {head}
            {blocks.map((block, at) => (
                <React.Fragment key={React.isValidElement(block) ? block.key : at}>
                    {(at > 0 || ruledFirst) && <Divider />}
                    {block}
                </React.Fragment>
            ))}
        </View>
    );
}

// A step under the page's section gap: the dotted line already parts the blocks.
const styles = StyleSheet.create({
    blocks: { gap: spacing.base },
});
