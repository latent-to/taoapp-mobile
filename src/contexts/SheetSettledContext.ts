import { createContext } from 'react';

/**
 * Whether the sheet a component sits in has finished its slide: false while it is on its way
 * in, true once it rests. Null outside any sheet. Work that would compete with the slide for
 * the main thread — the long tail of a list (`DeferredTail`) — waits for it.
 */
export const SheetSettledContext = createContext<boolean | null>(null);
