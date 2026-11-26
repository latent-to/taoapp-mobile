/**
 * Runtime environment detection.
 *
 * Uses `expo-constants` + `Platform` for Expo Go / execution environment.
 * Uses `expo-device` for physical-device detection — more reliable than
 * `Constants.isDevice === true` on some Expo SDK 54 / dev-client builds where
 * `Constants.isDevice` can be undefined (strict check incorrectly treated as non-device).
 */

import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';

/** Running inside the Expo Go client. */
export const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

/** Running on a physical phone/tablet (false on simulators, emulators, web). */
const deviceIsPhysical = Device.isDevice;

/** Running on an iOS simulator (not a real device). */
export const isIosSimulator = Platform.OS === 'ios' && !deviceIsPhysical;

/** Running on an Android emulator (not a real device). */
export const isAndroidEmulator = Platform.OS === 'android' && !deviceIsPhysical;

/**
 * True only on a real physical device in a native (non-Expo-Go) build.
 * Required for: push notifications, hardware-backed SecureStore, etc.
 */
export const isPhysicalDevice = !isExpoGo && deviceIsPhysical;
