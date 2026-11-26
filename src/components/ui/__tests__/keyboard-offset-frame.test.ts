import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useState: (value: unknown) => mockHarness.useState(value),
}));
jest.mock('react-native', () => ({
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    View: 'View',
}));

import { KeyboardOffsetFrame } from '../KeyboardOffsetFrame';

function find(type: string, node: any): any {
    if (!node) return;
    if (Array.isArray(node)) return node.map(item => find(type, item)).find(Boolean);
    if (node.type === type) return node.props;
    return find(type, node.props?.children);
}

beforeEach(() => {
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('KeyboardOffsetFrame', () => {
    it('recomputes the keyboard offset from the frame window position on every layout', () => {
        mockHarness.render(() =>
            KeyboardOffsetFrame({ style: { flex: 1 }, children: 'page' } as any)
        );
        const frame = mockHarness.output.props;
        let pageTop = 62;
        frame.ref.current = {
            measureInWindow: (measured: (x: number, y: number) => void) => measured(0, pageTop),
        };
        frame.onLayout();
        mockHarness.render();
        expect(find('KeyboardAvoidingView', mockHarness.output).keyboardVerticalOffset).toBe(62);
        pageTop = 96;
        frame.onLayout();
        mockHarness.render();
        expect(find('KeyboardAvoidingView', mockHarness.output).keyboardVerticalOffset).toBe(96);
    });

    it('defaults to padding and lets a host pick height, with its own avoiding style', () => {
        mockHarness.render(() =>
            KeyboardOffsetFrame({
                style: [{ flex: 1 }, { paddingBottom: 34 }],
                avoidingStyle: { flex: 1 },
                behavior: 'height',
                children: 'page',
            } as any)
        );
        const avoiding = find('KeyboardAvoidingView', mockHarness.output);
        expect(avoiding.behavior).toBe('height');
        expect(avoiding.style).toEqual({ flex: 1 });
        expect(mockHarness.output.props.style).toEqual([{ flex: 1 }, { paddingBottom: 34 }]);
    });
});
