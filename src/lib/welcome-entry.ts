/**
 * The one way a Welcome-born flow retires Welcome.
 *
 * The finished flow IS the entrance: the marker completes when an entry
 * actually lands (an account created from the first-start list, Explore),
 * never when the person merely opened a list. Both dispatch sites — the
 * first-start screen's finish and the wallet-setup success screen's
 * completion — call this before navigating, so the launch reveal and the
 * notification queue learn the entrance in the same breath. A refused write
 * only means Welcome shows once more; the accounts-outrank-the-marker
 * invariant heals the marker on the next launch either way.
 */
import { markWelcomeCompleted } from '@/src/lib/launch-reveal';
import { notificationNavigationQueue } from '@/src/lib/notification-navigation';
import { welcomePreferenceRepository } from '@/src/lib/welcome-preference';

export async function completeWelcomeEntry(): Promise<void> {
    const result = await welcomePreferenceRepository.complete();
    if (result.ok) {
        markWelcomeCompleted();
        notificationNavigationQueue.setWelcomeReady(true);
    }
}
