/**
 * An item opened from a removal's way out may be newer than the last-good read the page starts
 * from: the page waits for its own read before it says the item no longer waits on chain.
 */
import { itemPageState } from '@/src/lib/pending-center';

it('says an item gone only once a read of this opening has answered', () => {
    expect(itemPageState({ read: false, found: false, readNow: false })).toBe('waiting');
    // The last-good read lacks it: newer than that read, it waits for this opening's.
    expect(itemPageState({ read: true, found: false, readNow: false })).toBe('waiting');
    expect(itemPageState({ read: true, found: false, readNow: true })).toBe('gone');
    expect(itemPageState({ read: true, found: true, readNow: false })).toBe('shown');
});
