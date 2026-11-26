/**
 * Which Settings page stands beside the map on a window with room, decided once and tested:
 * `SettingsScreen` only reads it.
 */
import { isShown, type SettingsContext, type SettingsPage, type SettingsPageId } from './schema';

/** The pages the map opens, in its order, as shown on this network. */
export function mapDoors(root: SettingsPage, context: SettingsContext): SettingsPageId[] {
    return root.sections
        .filter(section => isShown(section, context))
        .flatMap(section => section.items)
        .flatMap(item => (item.kind === 'page' && isShown(item, context) ? [item.page] : []));
}

/**
 * - `chosen`: the page the user chose, while the map still opens it. Only this one is handed
 *   over to the stack on a fold: a page the user never opened is not pushed over the map.
 * - `shown`: what the pane draws — the chosen page, else the map's first, as the approved mockup
 *   draws it (Security beside the map). Undefined only for a map with no pages at all.
 */
export function paneChoice(
    doors: readonly SettingsPageId[],
    chosenPage: SettingsPageId | null
): { chosen: SettingsPageId | null; shown: SettingsPageId | undefined } {
    const chosen = chosenPage !== null && doors.includes(chosenPage) ? chosenPage : null;
    return { chosen, shown: chosen ?? doors[0] };
}
