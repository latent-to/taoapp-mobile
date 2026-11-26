/**
 * The ~30 seconds iOS grants after backgrounding, claimed for a submission in flight.
 *
 * A swap leaves the device in pieces — sign, encrypt, hold for the window, submit, write
 * the journal — and the person may switch apps anywhere along it. Without the hold, iOS
 * suspends the JS the moment the app leaves the screen and the trade dies between steps;
 * with it, the whole hand-off fits inside the grace. The OS owns the ceiling: overrun is
 * suspension, and the journal's resume pass settles whatever was left mid-air.
 *
 * A no-op wherever the native module is absent — Android, or an iOS dev client built
 * before the module existed — so calling it is always safe.
 */
import { Platform } from 'react-native';
import { optionalNativeModule } from '@/src/lib/native-module';

interface BackgroundHoldNativeModule {
    begin(reason: string): number;
    end(id: number): void;
}

/** The bridge's own sentinel for "iOS refused the task"; never a real id. */
const INVALID_TASK = -1;

/** Starts a hold and returns its release; the release is idempotent and never throws. */
export function holdBackgroundExecution(reason: string): () => void {
    if (Platform.OS !== 'ios') return () => undefined;
    const native = optionalNativeModule<BackgroundHoldNativeModule>('BackgroundHold');
    if (!native) return () => undefined;
    let id: number;
    try {
        id = native.begin(reason);
    } catch {
        return () => undefined;
    }
    let released = false;
    return () => {
        if (released || id <= INVALID_TASK) return;
        released = true;
        try {
            native.end(id);
        } catch {
            // The expiration handler is the backstop; a failed release costs nothing.
        }
    };
}
