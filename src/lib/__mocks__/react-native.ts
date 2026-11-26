export const Platform = {
    OS: 'ios' as const,
    select: (obj: Record<string, unknown>) => obj['ios'] ?? obj['default'],
};

export const NativeModules: Record<string, any> = {};
export const Alert = { alert: jest.fn() };
export const AppState = {
    currentState: 'active',
    addEventListener: (_event: string, _listener: (state: string) => void) => ({
        remove: () => undefined,
    }),
};
