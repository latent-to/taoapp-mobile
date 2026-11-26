/**
 * Mounts its children after the first paint: the long tail of a list a sheet opens with.
 * The first screenful mounts with the sheet and is what the eye gets; the rows below the
 * fold arrive once the sheet has settled — never during its slide, where their mount would
 * compete with the slide's frames on the main thread. Outside a sheet, a frame later.
 *
 * Creating the children's elements stays cheap on every render — it is the
 * mount that costs — so the caller just wraps the tail, no callbacks.
 */
import React, { useContext, useEffect, useState } from 'react';
import { SheetSettledContext } from '@/src/contexts/SheetSettledContext';

/** The rows a sheet's list mounts with it: a screenful at the largest row height in use. */
export const FIRST_SCREEN_ROWS = 15;

export function DeferredTail({ children }: { children: React.ReactNode }) {
    const settled = useContext(SheetSettledContext);
    const [shown, setShown] = useState(false);
    useEffect(() => {
        if (shown || settled === false) return;
        const frame = requestAnimationFrame(() => setShown(true));
        return () => cancelAnimationFrame(frame);
    }, [settled, shown]);
    return shown ? <>{children}</> : null;
}
