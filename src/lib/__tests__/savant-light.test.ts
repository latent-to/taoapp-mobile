import { holdSavantLight, isSavantLightOn, subscribeSavantLight } from '../savant-light';

describe("Savant's light", () => {
    it('stays on while anyone holds it, and goes out with the last', () => {
        expect(isSavantLightOn()).toBe(false);
        const listening = holdSavantLight();
        const thinking = holdSavantLight();
        expect(isSavantLightOn()).toBe(true);
        listening();
        expect(isSavantLightOn()).toBe(true);
        thinking();
        expect(isSavantLightOn()).toBe(false);
    });

    it('lets a release run twice without taking another holder down', () => {
        const first = holdSavantLight();
        const second = holdSavantLight();
        first();
        first();
        expect(isSavantLightOn()).toBe(true);
        second();
        expect(isSavantLightOn()).toBe(false);
    });

    it('tells its listeners only when it turns on or off', () => {
        const heard = jest.fn();
        const unsubscribe = subscribeSavantLight(heard);
        const a = holdSavantLight();
        const b = holdSavantLight();
        b();
        expect(heard).toHaveBeenCalledTimes(1);
        a();
        expect(heard).toHaveBeenCalledTimes(2);
        unsubscribe();
    });
});
