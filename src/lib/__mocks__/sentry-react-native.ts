/**
 * Jest stub for @sentry/react-native.
 * The real package ships ESM; Jest does not transform node_modules by default, so imports fail without this.
 */

export const init = jest.fn();
export const captureException = jest.fn();
export const captureMessage = jest.fn();
export const setUser = jest.fn();
export const setContext = jest.fn();
export const breadcrumbsIntegration = jest.fn(() => ({}));
export const consoleLoggingIntegration = jest.fn(() => ({}));
export const wrap = (Component: unknown) => Component;

export const logger = {
    info: jest.fn(),
    warn: jest.fn(),
};
