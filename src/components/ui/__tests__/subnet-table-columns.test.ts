/**
 * The one column engine for subnet tables: the specs both a table's header and its rows read.
 * No column pads its own sides, so the first one starts on the parent edge and a title stands
 * over its figures.
 */
jest.mock('react-native', () => ({ StyleSheet: { create: (styles: unknown) => styles } }));

import { subnetTableColumns } from '../subnetTableColumns';

describe('the subnet table columns', () => {
    it.each(Object.keys(subnetTableColumns))(
        'keeps the %s column’s content on its own edges, the first one on the parent’s',
        key => {
            const spec = subnetTableColumns[key as keyof typeof subnetTableColumns] as Record<
                string,
                unknown
            >;
            for (const side of [
                'padding',
                'paddingHorizontal',
                'paddingLeft',
                'paddingRight',
                'paddingStart',
                'paddingEnd',
                'margin',
                'marginHorizontal',
                'marginLeft',
                'marginStart',
            ])
                expect(spec[side] ?? 0).toBe(0);
        }
    );
});
