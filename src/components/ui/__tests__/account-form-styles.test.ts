/**
 * The form chrome the account forms share: its input keeps what is typed off the field's
 * own edges, in either palette.
 */
import { accountFormStyles } from '../account-form-styles';
import { appLayout, colorPalettes, spacing } from '@/src/theme';

describe('the account form input', () => {
    it.each(Object.keys(colorPalettes))(
        'keeps what is typed off its own edges, inside its fill (%s)',
        mode => {
            const palette = colorPalettes[mode as keyof typeof colorPalettes];
            const input = accountFormStyles(palette, appLayout).input as Record<string, unknown>;
            expect(input.paddingHorizontal).toBe(spacing.base);
            for (const side of ['paddingLeft', 'paddingRight', 'paddingStart', 'paddingEnd'])
                expect(input[side]).toBeUndefined();
            expect(input.backgroundColor).toBe(palette.background.tertiary);
        }
    );
});
