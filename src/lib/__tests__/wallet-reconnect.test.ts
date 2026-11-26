import { isReconnectValid } from '../wallet-reconnect';

describe('reconnect predicate', () => {
    const expected = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

    it('passes when returned address matches expected', () => {
        expect(isReconnectValid({ returnedAddress: expected, expectedAddress: expected })).toBe(
            true
        );
    });

    it('rejects when returned address differs', () => {
        expect(
            isReconnectValid({
                returnedAddress: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
                expectedAddress: expected,
            })
        ).toBe(false);
    });

    it('rejects null or undefined address', () => {
        expect(isReconnectValid({ returnedAddress: null, expectedAddress: expected })).toBe(false);
        expect(isReconnectValid({ returnedAddress: undefined, expectedAddress: expected })).toBe(
            false
        );
    });

    it('rejects empty string', () => {
        expect(isReconnectValid({ returnedAddress: '', expectedAddress: expected })).toBe(false);
    });
});
