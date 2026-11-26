import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
const mockBack = jest.fn((_event: string, _handler: () => boolean) => ({ remove: jest.fn() }));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useCallback: (f: (...a: never[]) => unknown, d: readonly unknown[]) =>
        mockHarness.useCallback(f, d),
    useMemo: (f: () => unknown, d: readonly unknown[]) => mockHarness.useMemo(f, d),
    useEffect: (f: () => void, d: readonly unknown[]) => mockHarness.useEffect(f, d),
    useImperativeHandle: (ref: any, f: () => unknown) => {
        if (ref) ref.current = f();
    },
}));
jest.mock('react-native', () => ({
    View: 'View',
    StyleSheet: { create: (v: unknown) => v },
    BackHandler: {
        addEventListener: (...a: unknown[]) => mockBack(...(a as [string, () => boolean])),
    },
}));
jest.mock('@/src/components/ui/HelpPanel', () => ({ HelpPanel: 'Panel' }));
const { HelpProvider } = require('../HelpContext');
let ref: any;
const render = () => mockHarness.render(() => HelpProvider({ children: null, backRef: ref }));
beforeEach(() => {
    mockHarness = new ReactHookHarness();
    ref = { current: null };
    jest.clearAllMocks();
    render();
});
afterEach(() => mockHarness.unmount());
it('consumes Back only while help is open, preserving owner-specific dismissal', () => {
    const api = mockHarness.output.props.value;
    expect(ref.current.closeIfOpen()).toBe(false);
    api.showHelpContent('current', { tone: 'info', title: 'Help', body: ['Local help'] });
    render();
    api.hideHelpFor('other');
    render();
    expect(ref.current.closeIfOpen()).toBe(true);
    render();
    expect(ref.current.closeIfOpen()).toBe(false);
});
it('root BackHandler and the sheet handle both close the same current help', () => {
    const api = mockHarness.output.props.value;
    api.showHelpContent('current', { tone: 'info', title: 'Help', body: ['Local help'] });
    render();
    expect(mockBack.mock.calls[0][0]).toBe('hardwareBackPress');
    const handler = (mockBack.mock.calls as any)[0][1];
    expect(handler()).toBe(true);
    render();
    expect(ref.current.closeIfOpen()).toBe(false);
});
it('hands Back the same close through the context, for the sheet host to ask first', () => {
    const api = mockHarness.output.props.value;
    expect(api.closeIfOpen()).toBe(false);
    api.showHelp('support-id');
    render();
    expect(api.closeIfOpen()).toBe(true);
    render();
    expect(api.closeIfOpen()).toBe(false);
    // One function for the provider's life: the context does not change with the panel.
    expect(mockHarness.output.props.value).toBe(api);
});
