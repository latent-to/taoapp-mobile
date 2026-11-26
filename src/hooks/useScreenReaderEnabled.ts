/**
 * Whether VoiceOver (or TalkBack) is on right now, following it as it is switched.
 *
 * For text a sighted reader sees clamped behind a "More": a screen reader is given the
 * whole of it instead, since a truncated passage read aloud just stops mid-thought.
 * Read from the app's one accessibility store; off until the system has answered.
 */
import { useLiveAccessibility } from '@/src/hooks/useLiveAccessibility';

export function useScreenReaderEnabled(): boolean {
    return useLiveAccessibility().screenReader === true;
}
