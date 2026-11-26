/**
 * The window layout hooks for tests that call components as plain functions (no React
 * renderer, so no context): the layout of a fixed or test-driven window, no pane.
 *
 *   jest.mock('@/src/hooks/useWindowLayout', () =>
 *       require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble(() => mockWindow)
 *   );
 */
type Frame = { width: number; height: number };

export function windowLayoutDouble(frame: () => Frame = () => ({ width: 390, height: 844 })) {
    const actual = jest.requireActual('@/src/hooks/useWindowLayout');
    const { windowLayoutFor } = jest.requireActual('@/src/theme/window-layout');
    const layout = () => windowLayoutFor({ width: frame().width, height: frame().height });
    return {
        ...actual,
        useWindowLayout: layout,
        useAppWindowLayout: layout,
        useTwoPane: () => layout().twoPane,
        WindowPane: ({ children }: { children: unknown }) => children,
    };
}
