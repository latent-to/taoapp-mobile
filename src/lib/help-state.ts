/**
 * Which explanation is open, and who may close it.
 *
 * A topic is anybody's to replace. Content built from live figures belongs to the control
 * that opened it: when those figures go stale, that control closes its own explanation —
 * and never one another control opened meanwhile.
 */
import type { HelpContent, HelpTopicId } from './help-topics';

export type OpenHelp =
    | { readonly kind: 'topic'; readonly topic: HelpTopicId }
    | { readonly kind: 'content'; readonly owner: string; readonly content: HelpContent };

export function closeOwnedHelp(current: OpenHelp | null, owner: string): OpenHelp | null {
    return current?.kind === 'content' && current.owner === owner ? null : current;
}
