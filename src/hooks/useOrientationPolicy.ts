/**
 * The one owner of the orientation lock (`App`).
 *
 * Portrait is locked while the window's smallest side is a phone's (under 600) and no screen
 * in front asks to turn (`useWantsRotation`). On a larger window — an unfolded foldable, an
 * iPad, iPhone Duo's inner display — the window is free to turn: Android 16 and iPhone Duo
 * ignore a lock there anyway, and Android 14/15 large screens honour this rule. Re-read on
 * every size change, so the cover screen locks and the inner screen frees.
 */
import { useEffect } from 'react';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useLockPortrait } from '@/src/hooks/useWindowLayout';

export function useOrientationPolicy(): void {
    const lockPortrait = useLockPortrait();
    useEffect(() => {
        const request = lockPortrait
            ? ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
            : ScreenOrientation.unlockAsync();
        request.catch(() => {});
    }, [lockPortrait]);
}
