/**
 * Runtime guards that refuse a call at dispatch whatever a proxy or multisig allows: an
 * account under a coldkey swap, and the chain in safe mode. Read on the same block as the
 * relations they gate, so a review states the whole picture of one chain state.
 *
 * `CheckColdkeySwap` fires at every dispatch — inside a proxy with the real as origin, inside
 * a multisig with the multisig as origin — so every account along a route is checked, not only
 * the one that signs. A dispute refuses every call, announced or not; the root lock (a dispute
 * kept at block zero) and an announced swap refuse every call but the swap's own and the
 * shield's, the lock a little more (pallets/subtensor/src/guards/check_coldkey_swap.rs 38-75,
 * spec 482).
 */
import { hexToU8a, u8aConcat, u8aToHex } from '@polkadot/util';
import { xxhashAsU8a } from '@polkadot/util-crypto';

const subtensorPrefix = (item: string) =>
    u8aConcat(xxhashAsU8a('SubtensorModule', 128), xxhashAsU8a(item, 128));
const twox64Concat = (bytes: Uint8Array) => u8aConcat(xxhashAsU8a(bytes, 64), bytes);

export const coldkeySwapKeys = {
    announcement: (coldkey: Uint8Array) =>
        u8aToHex(u8aConcat(subtensorPrefix('ColdkeySwapAnnouncements'), twox64Concat(coldkey))),
    dispute: (coldkey: Uint8Array) =>
        u8aToHex(u8aConcat(subtensorPrefix('ColdkeySwapDisputes'), twox64Concat(coldkey))),
};

/**
 * An account's coldkey swap. `locked` is the root lock (`reset_coldkey_swap_keep_locked`, a
 * dispute kept at block zero); `locked-announced` is the same lock with a new swap announced
 * under it, which a dispute or the swap itself still needs.
 */
export type ColdkeySwapState = 'none' | 'announced' | 'locked' | 'locked-announced' | 'disputed';

/**
 * From the two raw storage values. `ColdkeySwapDisputes` is the `u32` block the swap was
 * disputed at, kept even at zero; a value that is not four bytes is not guessed at: undefined.
 */
export function coldkeySwapStateOf(
    announcementHex: string | null,
    disputeHex: string | null
): ColdkeySwapState | undefined {
    const announced = announcementHex !== null;
    if (disputeHex === null) return announced ? 'announced' : 'none';
    const bytes = hexToU8a(disputeHex);
    if (bytes.length !== 4) return undefined;
    if (bytes.some(byte => byte !== 0)) return 'disputed';
    return announced ? 'locked-announced' : 'locked';
}

/** The calls `CheckColdkeySwap` still lets an account under an announced swap or the lock dispatch. */
export function allowedDuringColdkeySwap(pallet: string, call: string, locked: boolean): boolean {
    if (pallet === 'MevShield') return call === 'submit_encrypted';
    if (pallet !== 'SubtensorModule') return false;
    if (
        [
            'announce_coldkey_swap',
            'announce_coldkey_swap_v2',
            'swap_coldkey_announced',
            'dispute_coldkey_swap',
        ].includes(call)
    ) {
        return true;
    }
    // Clearing cannot unlock a locked key.
    return (
        !locked &&
        [
            'clear_coldkey_swap_announcement',
            'release_own_coldkey_swap_destination_reservation',
        ].includes(call)
    );
}
