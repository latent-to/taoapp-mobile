/**
 * Pure proxies a site's transaction creates (§10.7): the chain lets a site ask for
 * `create_pure`, and the pure can be removed later only from its creation point, which only this
 * phone can record. So, as for a creation made here, each one the site's call makes is kept as an
 * intent before it is signed, its signed identity before the site is given the signature, and it
 * is settled from the chain like any other (`usePureIntents`) — whoever sends it, whenever it runs.
 */
import { accountSs58 } from './proxy-relations';
import type { TransactionValidity } from './pending-transactions';
import {
    creationsToSign,
    keepsSignature,
    newPureIntent,
    randomIntentHex,
    signedPureIntentPatch,
} from './pure-creation';
import type { RouteLayer } from './route-calls';
import { captureNetworkCacheScope, type NetworkCacheScope } from './network-cache-scope';
import type { CallNode } from './opening-call';
import type { CallReadResult } from './subtensor-call-decoder';
import { readIntents, recordIntent, updateIntent, withFullOutcome } from './wallet-recovery-store';

/** The creations of one site request, kept on the network they were signed for. */
export interface SiteCreations {
    readonly scope: NetworkCacheScope;
    readonly ids: readonly string[];
}

/**
 * Every `create_pure` the site's call makes, read from the bytes signed (and the calls it
 * announces), kept before it is signed — all of them, or none.
 */
export async function keepSiteCreations(
    chain: {
        callTreeOf(callHex: string): Promise<CallNode>;
        readCallHex(callHex: string): Promise<CallReadResult>;
    },
    input: Parameters<typeof creationsToSign>[1]
): Promise<SiteCreations> {
    const scope = captureNetworkCacheScope();
    const created = await creationsToSign(chain, input);
    const ids: string[] = [];
    try {
        for (const creation of created) {
            const intent = newPureIntent({
                spawner: accountSs58(creation.spawner),
                // Named when it is kept, as any account the user did not name.
                label: '',
                proxyType: creation.proxyType,
                index: creation.index,
                path: creation.path,
                now: new Date(),
                randomHex: randomIntentHex,
            });
            await recordIntent(scope, intent);
            ids.push(intent.id);
        }
    } catch (error) {
        // Nothing is signed: the creations kept before the one that failed are let go too.
        await dropSiteCreations({ scope, ids });
        throw error;
    }
    return { scope, ids };
}

/** Their signed identity, written and read back before the site is given the signature. */
export async function signSiteCreations(
    kept: SiteCreations,
    signed: {
        readonly extrinsicHash: string;
        readonly signedValidity: TransactionValidity;
        readonly route?: readonly RouteLayer[];
    }
): Promise<void> {
    if (kept.ids.length === 0) return;
    for (const id of kept.ids) {
        await withFullOutcome('Nothing was given to the site.', () =>
            updateIntent(kept.scope, id, signedPureIntentPatch(signed))
        );
    }
    const intents = await readIntents(kept.scope);
    if (kept.ids.some(id => !keepsSignature(intents, id, signed.extrinsicHash))) {
        throw new Error('The creation could not be kept. Nothing was given to the site.');
    }
}

/** Nothing was signed, or the site never got it: its creations are let go. */
export async function dropSiteCreations(kept: SiteCreations | null): Promise<void> {
    if (!kept) return;
    for (const id of kept.ids) {
        await updateIntent(kept.scope, id, { state: 'absent' }).catch(() => undefined);
    }
}
