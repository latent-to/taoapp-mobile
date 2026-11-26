/**
 * Which bottom sheets are open right now, in the order they came up — one hidden with a screen
 * that has lost the focus included.
 *
 * The app shows one sheet at a time by rule: anything that opens a sheet by itself, not from a
 * tap — a site's request arriving over WalletConnect — asks here first, and waits or asks the
 * user to close what is open. The sheet host reads it too, for the open sheets it draws on
 * screen (`sheetsOnScreen`): what lies beneath the top one is hidden from a screen reader, and
 * Android's back goes to it.
 */

export interface PresentSheet {
    /** The sheet's id in the host (`sheet-stack`). */
    readonly id: string;
    /** Who opened it, for a host that must tell its own sheets from everyone else's. */
    readonly owner: string | undefined;
    /** Closes the sheet as its ✕ would; false when it cannot be closed right now. */
    readonly dismiss: () => boolean;
    /** Android's back while this sheet is on top: an inner page steps back, else the sheet closes. */
    readonly back: () => void;
}

let sheets: readonly PresentSheet[] = [];
const listeners = new Set<() => void>();

function publish(next: readonly PresentSheet[]): void {
    sheets = next;
    for (const listener of listeners) listener();
}

/** Called by a sheet while it is on screen; the return value takes it off. */
export function registerSheet(sheet: PresentSheet): () => void {
    publish([...sheets, sheet]);
    return () => publish(sheets.filter(entry => entry !== sheet));
}

export function subscribeSheets(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function getPresentSheets(): readonly PresentSheet[] {
    return sheets;
}
