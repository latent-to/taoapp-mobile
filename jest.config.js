/** @type {import('jest').Config} */
module.exports = {
    testEnvironment: 'node',
    // Recycle a worker whose heap grew past this between test files — the known
    // remedy for the jest-worker SIGSEGV flake on modern Node. Belt to jest 30's
    // suspenders (the first jest release that officially supports Node 24).
    workerIdleMemoryLimit: '512MB',
    roots: ['<rootDir>/src'],
    testMatch: ['**/__tests__/**/*.test.ts'],
    transform: {
        '^.+\\.[jt]sx?$': 'babel-jest',
    },
    // @noble/* ship ESM only; babel has to see them for the wallet backup crypto to load.
    // The pinned Ledger proof stack (@polkadot-api and scale-ts) is ESM too.
    // d3-shape (and its d3-path) too: the chart-morph tests check the line against d3's
    // own monotone curve, the one the charts draw. react-native-url-polyfill: the backup's
    // origin check parses with the same URL implementation the app installs.
    transformIgnorePatterns: [
        'node_modules/(?!(@noble|@scure|@polkadot-api|scale-ts|d3-shape|d3-path|react-native-url-polyfill)/)',
    ],
    moduleNameMapper: {
        // Mirror the tsconfig paths: @/* → ./*
        '^@/(.*)$': '<rootDir>/$1',
        // Stub out native modules that can't run in a Node test environment
        '^react-native$': '<rootDir>/src/lib/__mocks__/react-native.ts',
        '^expo-constants$': '<rootDir>/src/lib/__mocks__/expo-constants.ts',
        '^@sentry/react-native$': '<rootDir>/src/lib/__mocks__/sentry-react-native.ts',
        '^react-native-quick-crypto$': '<rootDir>/src/lib/__mocks__/react-native-quick-crypto.ts',
        '^react-native-svg$': '<rootDir>/src/lib/__mocks__/react-native-svg.ts',
        '^react-native-safe-area-context$':
            '<rootDir>/src/lib/__mocks__/react-native-safe-area-context.ts',
    },
};
