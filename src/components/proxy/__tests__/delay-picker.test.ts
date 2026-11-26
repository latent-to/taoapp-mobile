import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: () => mockScroll,
}));
const mockScrollToEnd = jest.fn();
const mockScroll = { current: { scrollToEnd: mockScrollToEnd } };
let mockKeyboard = false;
jest.mock('@/src/hooks/useKeyboardShown', () => ({ useKeyboardShown: () => mockKeyboard }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ screenPadding: 16 }) }));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    View: 'View',
}));
jest.mock('@/src/theme', () => ({ spacing: {} }));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'Sheet' }));
jest.mock('@/src/components/SettingsRow', () => ({ SettingsRow: 'Row' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'Button' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/NumberStepper', () => ({ NumberStepper: 'Stepper' }));
jest.mock('@/src/lib/account-operation', () => ({
    DELAY_PRESETS: [
        { value: 0, label: 'None' },
        { value: 7_200, label: '1 day' },
        { value: 50_400, label: '1 week' },
    ],
    MAX_DELAY_BLOCKS: 4_294_967_295,
}));
jest.mock('@/src/components/ui/PickerField', () => ({ PickerField: 'PickerField' }));

import { DelayPicker } from '../DelayPicker';

type Node = { type: unknown; props: Record<string, any> };
const flat = (node: any): Node[] =>
    node && typeof node === 'object'
        ? Array.isArray(node)
            ? node.flatMap(flat)
            : [
                  ...(node.type ? [node] : []),
                  ...[node.props?.children].flat(Infinity).flatMap(child => flat(child)),
              ]
        : [];

describe('a delay in blocks, chosen in its sheet', () => {
    const onChange = jest.fn();
    let value = 0;
    const render = () => mockHarness.render(() => DelayPicker({ value, onChange }));
    const nodes = () => flat(mockHarness.output);
    const field = () => nodes().find(node => node.type === 'PickerField')!.props;
    const sheet = () => nodes().find(node => node.type === 'Sheet')!.props;
    const row = (id: string) => nodes().find(node => node.props.testID === id)!.props;
    const stepper = () => nodes().find(node => node.type === 'Stepper')?.props;

    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        onChange.mockReset();
        mockScrollToEnd.mockReset();
        mockKeyboard = false;
        value = 0;
    });

    it('shows the blocks on the card and about how long they wait under them', () => {
        render();
        expect(field()).toMatchObject({
            label: 'Delay (blocks)',
            help: 'proxy-delay',
            value: '0',
            caption: 'No delay',
            testID: 'operation-delay',
        });
        value = 50_400;
        render();
        expect(field()).toMatchObject({ value: '50,400', caption: '≈ 7 d' });
    });

    it('offers None, 1 day, 1 week and Custom, each preset with its blocks', () => {
        render();
        const rows = nodes().filter(node => node.type === 'Row');
        expect(rows.map(r => [r.props.title, r.props.description])).toEqual([
            ['None', '0 blocks'],
            ['1 day', '7,200 blocks'],
            ['1 week', '50,400 blocks'],
            ['Custom', 'Any number of blocks'],
        ]);
        expect(rows.find(r => r.props.value)!.props.title).toBe('None');
        expect(stepper()).toBeUndefined();
    });

    it('sets a preset and closes with it', () => {
        render();
        field().onPress();
        render();
        expect(sheet().visible).toBe(true);
        row('operation-delay-7200').onPress();
        expect(onChange).toHaveBeenCalledWith(7_200);
        render();
        expect(sheet().visible).toBe(false);
    });

    it('opens Custom on a whole number from 1, stepped or typed, kept until Done', () => {
        render();
        field().onPress();
        render();
        row('operation-delay-custom').onPress();
        expect(onChange).toHaveBeenCalledWith(1);
        value = 1;
        render();
        expect(row('operation-delay-custom').value).toBe(true);
        expect(stepper()).toMatchObject({ value: 1, min: 1, max: 4_294_967_295, editable: true });
        expect(row('operation-delay-custom').description).toBe('≈ 1 min');
        // A preset's own count typed in stays Custom while the sheet is open.
        value = 7_200;
        render();
        expect(row('operation-delay-custom').value).toBe(true);
        expect(row('operation-delay-7200').value).toBe(false);
        // Done is the footer, lifted over the number pad as far as the sheet's sides.
        expect(sheet()).toMatchObject({ keyboardAvoiding: true, footerKeyboardGap: 16 });
        // Typed, the number is brought up over Done once the pad has made room.
        sheet().onScrollViewLayout(300);
        expect(mockScrollToEnd).not.toHaveBeenCalled();
        mockKeyboard = true;
        render();
        sheet().onScrollViewLayout(300);
        expect(mockScrollToEnd).toHaveBeenCalledWith({ animated: true });
        sheet().footer.props.onPress();
        render();
        expect(sheet().visible).toBe(false);
    });

    it('reads a number of no preset as Custom', () => {
        value = 12;
        render();
        expect(row('operation-delay-custom').value).toBe(true);
        expect(field().caption).toBe('≈ 3 min');
    });
});
