import { groundWashGradient } from '@/src/lib/screen-ground';
import { colorPalettes, ground } from '@/src/theme';

describe('groundWashGradient', () => {
    it('washes from the colour at its strength to the same colour clear at the fade line', () => {
        expect(groundWashGradient('#aabef7', 0.3)).toBe(
            `linear-gradient(to bottom, rgba(170, 190, 247, 0.3) 0%, rgba(170, 190, 247, 0) ${
                ground.fade * 100
            }%)`
        );
    });

    it('reads short and alpha-carrying hex, the strength deciding the alpha', () => {
        expect(groundWashGradient('#fa0', 1)).toContain('rgba(255, 170, 0, 1) 0%');
        expect(groundWashGradient('#aabef780', 0.2)).toContain('rgba(170, 190, 247, 0.2) 0%');
    });

    it('keeps the strength within an alpha', () => {
        expect(groundWashGradient('#000000', 3)).toContain('rgba(0, 0, 0, 1) 0%');
        expect(groundWashGradient('#000000', -1)).toContain('rgba(0, 0, 0, 0) 0%');
    });

    it('has no wash for a colour it cannot read, rather than a broken screen', () => {
        expect(groundWashGradient('rebeccapurple', 0.3)).toBeNull();
    });

    it("reads both themes' accent, the wash of every screen without an account tint", () => {
        const accents = [colorPalettes.dark.accent.primary, colorPalettes.light.accent.primary];
        for (const accent of accents) expect(groundWashGradient(accent, 0.3)).not.toBeNull();
    });
});
