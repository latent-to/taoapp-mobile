/**
 * What this phone's own operations announce once they run, read from the bytes the phone kept for
 * them: the one reading the collection keeps an announced call by, and a multisig's removal says.
 */
import { announcedBy } from './pending-center';
import { publicKeyOf, type PinnedStateReader, type PublicKeyHex } from './proxy-relations';
import { getActiveSubtensorClient } from './subtensor-client-owner';
import type { NetworkCacheScope } from './network-cache-scope';
import { preimageReader, type PreimageRef } from './wallet-recovery-store';

/**
 * This phone's own operations whose call announces: each operation's hash, its
 * multisig and the hash it announces — read from its kept bytes, at any depth
 * (`announcedBy`). One whose bytes are not kept or not read names `null`: not known.
 */
export async function announcedByOwnOperations(
    reader: PinnedStateReader,
    scope: NetworkCacheScope,
    own: readonly PreimageRef[]
): Promise<
    {
        multisig: PublicKeyHex;
        operation: string;
        /** The hash it announces; null when its bytes could not be read — not known. */
        announces: string | null;
    }[]
> {
    const stored = await preimageReader(scope);
    const client = getActiveSubtensorClient();
    const found = await Promise.all(
        own.map(async ref => {
            if (ref.kind !== 'multisig') return [];
            const hex = stored(ref);
            const typed = hex
                ? await client.readCallHex(hex, reader.specVersion).catch(() => null)
                : null;
            const multisig = publicKeyOf(ref.multisig);
            if (typed?.status !== 'read') {
                return [{ multisig, operation: ref.callHash, announces: null }];
            }
            return announcedBy(typed.call, multisig).map(named => ({
                multisig,
                operation: ref.callHash,
                announces: named.callHash.toLowerCase(),
            }));
        })
    );
    return found.flat();
}
