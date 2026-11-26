/** The signing slider's one voice: what it says aloud, and what it does not say twice. */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;
const mockAnnounce = jest.fn();

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});
jest.mock('react-native', () => ({
    AccessibilityInfo: { announceForAccessibility: (line: string) => mockAnnounce(line) },
}));

import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import type { SigningSliderInput } from '@/src/lib/signing-slider';

const base: SigningSliderInput = {
    flight: null,
    chainWait: null,
    gate: false,
    issue: null,
    attempt: null,
    ready: { slide: 'Slide to swap', release: 'Release to swap' },
    strip: true,
};
const fee = { ...base, issue: { word: 'Fee unaffordable', cause: 'blocker' as const } };
const quoting = { ...base, issue: { word: 'Getting quote…', cause: 'wait' as const } };

describe('the signing slider’s voice', () => {
    let input: SigningSliderInput;
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockAnnounce.mockClear();
        input = base;
        mockHarness.render(() => useSigningSlider(input));
    });
    afterEach(() => mockHarness.unmount());

    const show = async (next: SigningSliderInput) => {
        input = next;
        mockHarness.render();
        await mockHarness.flush();
    };

    it('says a blocker once, not again after each quote a keystroke reads', async () => {
        await show(fee);
        await show(quoting);
        await show(fee);
        await show(quoting);
        await show(fee);
        expect(mockAnnounce.mock.calls).toEqual([['Fee unaffordable']]);
    });

    it('says it again once the slider was ready in between', async () => {
        await show(fee);
        await show(base);
        await show(fee);
        expect(mockAnnounce.mock.calls).toEqual([['Fee unaffordable'], ['Fee unaffordable']]);
    });
});
