/**
 * A figure under the headline one — a balance, a price, a fee — in the UI face.
 *
 * Its text may carry a τ, an α or a subnet's token sign, which the UI face lacks; those
 * stretches are drawn in the mono face that has them, inside the same line, so the size,
 * colour and shrink-to-fit of the whole stay one. Style it with `amountFigures`.
 */
import React from 'react';
import { StyleSheet, Text, type TextProps } from 'react-native';
import { splitGlyphRuns } from '@/src/lib/format-utils';
import { typography } from '@/src/theme';

export function AmountText({ children, ...props }: TextProps) {
    return (
        <Text {...props}>
            {React.Children.map(children, child =>
                typeof child === 'string'
                    ? splitGlyphRuns(child).map((run, i) =>
                          run.symbol ? (
                              <Text key={i} style={styles.symbol}>
                                  {run.text}
                              </Text>
                          ) : (
                              run.text
                          )
                      )
                    : child
            )}
        </Text>
    );
}

const styles = StyleSheet.create({
    symbol: {
        fontFamily: typography.fontFamily.symbol,
    },
});
