import { normalizeValidatorWebsite, openValidatorWebsite } from '@/src/lib/validator-website';

describe('validator website URLs', () => {
    it.each([
        ['https://validator.example/about', 'https://validator.example/about'],
        ['http://validator.example', 'http://validator.example/'],
        ['validator.example/about', 'https://validator.example/about'],
    ])('normalizes %s', (value, expected) => {
        expect(normalizeValidatorWebsite(value)).toBe(expected);
    });

    it.each([
        'javascript:alert(1)',
        'taoapp://validator.example',
        'mailto:validator@example.com',
        'https://',
        'not a valid host',
        '',
    ])('rejects unsafe or malformed value %s', value => {
        expect(normalizeValidatorWebsite(value)).toBeNull();
    });

    it('checks platform support before opening a valid URL', async () => {
        const order: string[] = [];
        const linking = {
            canOpenURL: jest.fn(async () => {
                order.push('canOpenURL');
                return true;
            }),
            openURL: jest.fn(async () => {
                order.push('openURL');
            }),
        };

        await expect(openValidatorWebsite('validator.example', linking)).resolves.toBe(true);
        expect(linking.canOpenURL).toHaveBeenCalledWith('https://validator.example/');
        expect(linking.openURL).toHaveBeenCalledWith('https://validator.example/');
        expect(order).toEqual(['canOpenURL', 'openURL']);
    });

    it('does not open unsupported or invalid URLs', async () => {
        const linking = {
            canOpenURL: jest.fn(async () => false),
            openURL: jest.fn(async () => undefined),
        };

        await expect(openValidatorWebsite('validator.example', linking)).resolves.toBe(false);
        await expect(openValidatorWebsite('custom://validator', linking)).resolves.toBe(false);
        expect(linking.canOpenURL).toHaveBeenCalledTimes(1);
        expect(linking.openURL).not.toHaveBeenCalled();
    });
});
