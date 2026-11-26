/**
 * The round mark a non-account row wears in an identicon's place is one component: its
 * footprint, its corner, its fills and its glyph sizes are drawn there and nowhere else. Where
 * it is worn (the Accounts sheet's Portfolio, the swap's all-positions row, Portfolio's dust
 * group, the TAOApp relay) is drawn in those screens' own harnesses.
 */
import fs from 'fs';
import path from 'path';

jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Image: 'Image',
    View: 'View',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/SubstrateIdenticon', () => ({
    SubstrateIdenticon: 'Identicon',
    identiconInset: (size: number) => Math.round(size * 0.08),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { appLayout, componentSizes, type ColorPalette } from '@/src/theme';
import { AccountListMark } from '../AccountListMark';

const colors: ColorPalette = jest.requireActual('@/src/theme').default;
const src = path.join(__dirname, '../../..');
const style = (node: any) => Object.assign({}, ...[node.props.style].flat(Infinity));

describe('the account list mark', () => {
    it('takes an identicon’s footprint, round, with the glyph centred', () => {
        const mark: any = AccountListMark({ glyph: 'positions' });
        expect(style(mark)).toMatchObject({
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            borderRadius: appLayout.radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
        });
    });

    it('draws the bare mark at its role, quiet, and the every-account mark in the accent', () => {
        // No plate under it (2026-10-28): the mark is the line, at the row mark's size.
        const neutral: any = AccountListMark({ glyph: 'more' });
        expect(style(neutral).backgroundColor).toBeUndefined();
        expect(neutral.props.children.props).toMatchObject({
            name: 'more',
            role: 'mark',
            color: colors.text.secondary,
        });
        const accent: any = AccountListMark({ glyph: 'portfolio', tone: 'accent' });
        expect(style(accent).backgroundColor).toBeUndefined();
        expect(accent.props.children.props).toMatchObject({
            name: 'portfolio',
            role: 'mark',
            color: colors.accent.primary,
        });
    });

    it('fills the same round footprint with an image', () => {
        const mark: any = AccountListMark({ image: 1 });
        expect(mark.props.source).toBe(1);
        expect(style(mark)).toMatchObject({
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            borderRadius: appLayout.radius.pill,
        });
        expect(style(mark).backgroundColor).toBeUndefined();
    });

    it('is decorative: the row it sits in carries the name and the role', () => {
        for (const mark of [
            AccountListMark({ glyph: 'positions' }),
            AccountListMark({ image: 1 }),
        ] as any[]) {
            expect(mark.props.accessibilityRole).toBeUndefined();
            expect(mark.props.accessibilityLabel).toBeUndefined();
            expect(mark.props.accessible).toBeUndefined();
        }
    });

    it('is drawn nowhere else: no other file sizes a box to the mark’s footprint', () => {
        const sources = (dir: string): string[] =>
            fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
                return /\.tsx?$/.test(entry.name) ? [full] : [];
            });
        const copies = sources(src)
            .filter(file =>
                /(width|height): accountListMarkSize\b/.test(fs.readFileSync(file, 'utf8'))
            )
            .map(file => path.relative(src, file));
        expect(copies).toEqual(['components/ui/AccountListMark.tsx']);
    });
});
