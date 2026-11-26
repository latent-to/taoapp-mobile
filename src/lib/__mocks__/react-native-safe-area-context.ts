/**
 * The safe area in Node tests: no insets, no native view. The real module loads a native
 * component spec that Jest cannot parse; a test that cares about insets mocks this itself.
 */
import { createContext, type ReactNode } from 'react';

const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

export const initialWindowMetrics = { insets: ZERO, frame: { x: 0, y: 0, width: 0, height: 0 } };
export const useSafeAreaInsets = () => ZERO;
export const useSafeAreaFrame = () => initialWindowMetrics.frame;
export const SafeAreaProvider = ({ children }: { children?: ReactNode }) => children ?? null;
export const SafeAreaView = ({ children }: { children?: ReactNode }) => children ?? null;
export const SafeAreaInsetsContext = createContext(ZERO);
export const SafeAreaFrameContext = createContext(initialWindowMetrics.frame);
