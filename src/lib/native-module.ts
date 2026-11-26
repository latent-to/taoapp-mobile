/**
 * A native module that may not exist in this binary — a dev client built
 * before the module was added must not crash on it. Callers get the module
 * or null, never a throw.
 */
export function optionalNativeModule<T = unknown>(name: string): T | null {
    try {
        const { requireOptionalNativeModule } =
            require('expo-modules-core') as typeof import('expo-modules-core');
        return requireOptionalNativeModule<T>(name);
    } catch {
        return null;
    }
}
