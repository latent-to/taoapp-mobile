/**
 * Your own node. A node on Finney's or Testnet's chain works as that network once
 * it is proven to be on it: the same block hash as the network's own endpoints at the lower of
 * the two finalized heights, at most `OWN_NODE_MAX_LAG` blocks behind. Proven once, at connect;
 * a reconnect re-checks only the pinned genesis. Any other node — another chain, too far
 * behind, or no official endpoint to ask in time — is kept on this phone until you leave.
 */
import {
    isFinneyGenesis,
    type TaoNetworkId,
    type TaoNetworkProfile,
} from '@/src/config/tao-network';
import { isKnownFinneyCustomNetwork } from '@/src/lib/custom-rpc';
import { OWN_NODE_KEPT_HERE, ownNodeMatches } from '@/src/backendless/wording';

/** How far behind the network's finalized head your node may be and still be the network. */
export const OWN_NODE_MAX_LAG = 100;
/** How long the proof may take before your node is kept on this phone. */
export const OWN_NODE_PROOF_MS = 12_000;

export type OwnNodeVerdict = 'proven' | 'other-chain' | 'lagging' | 'unreachable';

/** The reads the proof takes from one chain. */
export interface ChainReads {
    finalizedHash(): Promise<string>;
    numberOf(hash: string): Promise<number | null>;
    hashAt(height: number): Promise<string | null>;
}

/** The two chains compared: hashes are both read at the lower of the two finalized heights. */
export function sameChainVerdict(input: {
    readonly nodeFinalized: number;
    readonly officialFinalized: number;
    readonly nodeHash: string | null;
    readonly officialHash: string | null;
}): Exclude<OwnNodeVerdict, 'unreachable'> {
    if (
        input.nodeHash === null ||
        input.officialHash === null ||
        input.nodeHash.toLowerCase() !== input.officialHash.toLowerCase()
    ) {
        return 'other-chain';
    }
    return input.officialFinalized - input.nodeFinalized > OWN_NODE_MAX_LAG ? 'lagging' : 'proven';
}

interface Head {
    readonly chain: ChainReads;
    readonly hash: string;
    readonly number: number;
}

async function headOf(chain: ChainReads): Promise<Head> {
    const hash = await chain.finalizedHash();
    const number = await chain.numberOf(hash);
    if (number === null) throw new Error('The finalized block has no number');
    return { chain, hash, number };
}

/** The first head any of the official endpoints gives; rejects once all of them failed. */
function firstHead(chains: readonly ChainReads[]): Promise<Head> {
    return new Promise((resolve, reject) => {
        let failed = 0;
        if (chains.length === 0) reject(new Error('No official endpoint'));
        for (const chain of chains) {
            headOf(chain).then(resolve, () => {
                failed += 1;
                if (failed === chains.length) reject(new Error('No official endpoint answered'));
            });
        }
    });
}

/**
 * Proves your node against the network's own endpoints, raced: the first to answer is the one
 * compared. No official answer in time is `unreachable`; a node that fails its own reads is
 * `other-chain`. Either way the node is kept on this phone.
 */
export async function proveOwnNode(
    reads: { readonly node: ChainReads; readonly official: readonly ChainReads[] },
    deadlineMs: number = OWN_NODE_PROOF_MS
): Promise<OwnNodeVerdict> {
    // Where the deadline caught it: a node that never gave its head is another chain; past that,
    // the network's own endpoints are the ones that did not answer.
    let officialAnswered = false;
    let nodeAnswered = false;
    const proof = async (): Promise<OwnNodeVerdict> => {
        const nodeHead = headOf(reads.node).then(
            head => {
                nodeAnswered = true;
                return head;
            },
            () => null
        );
        let official: Head;
        try {
            official = await firstHead(reads.official);
        } catch {
            return 'unreachable';
        }
        officialAnswered = true;
        const node = await nodeHead;
        if (!node) return 'other-chain';
        const lower = Math.min(node.number, official.number);
        let nodeHash: string | null;
        try {
            nodeHash = lower === node.number ? node.hash : await reads.node.hashAt(lower);
        } catch {
            return 'other-chain';
        }
        let officialHash: string | null;
        try {
            officialHash =
                lower === official.number ? official.hash : await official.chain.hashAt(lower);
        } catch {
            return 'unreachable';
        }
        return sameChainVerdict({
            nodeFinalized: node.number,
            officialFinalized: official.number,
            nodeHash,
            officialHash,
        });
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<OwnNodeVerdict>(resolve => {
        timer = setTimeout(
            () => resolve(officialAnswered && !nodeAnswered ? 'other-chain' : 'unreachable'),
            deadlineMs
        );
    });
    try {
        return await Promise.race([proof(), deadline]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Whether a network takes the relay typed in Settings (`withTestnetRelay`): Testnet, and a node
 * of one's own off Finney's chain. Never Finney's genesis, proven or not: its relay is the one
 * the build describes, and a typed address never reaches real trades.
 */
export function takesTypedRelay(profile: {
    readonly id: string;
    readonly expectedGenesisHash: string;
}): boolean {
    return (
        (profile.id === 'testnet' || profile.id === 'custom') &&
        !isFinneyGenesis(profile.expectedGenesisHash)
    );
}

/**
 * The dev relay section: shown while a dev network is chosen or still in use. A node on
 * Finney's chain counts as Finney — proven, it uses TAO.app's relay; unproven, a typed relay
 * never applies to Finney's genesis — so there is no relay to set for it.
 */
export function showsCustomRelaySection(choice: TaoNetworkId, active: TaoNetworkProfile): boolean {
    const onFinneyChain = isKnownFinneyCustomNetwork(active);
    const devChosen = choice === 'testnet' || (choice === 'custom' && !onFinneyChain);
    return devChosen || takesTypedRelay(active);
}

/** Finney's metadata kept before networks had keys: Finney's, or a node proven Finney. */
export function allowsLegacyFinneyMetadata(profile: TaoNetworkProfile): boolean {
    return profile.id === 'finney' || profile.customSession?.provenAs === 'finney';
}

/** What your node is, on the Developers screen; null for Finney and Testnet themselves. */
export function ownNodeStatusOf(profile: TaoNetworkProfile): string | null {
    if (profile.kind !== 'custom') return null;
    const provenAs = profile.customSession?.provenAs ?? null;
    return provenAs ? ownNodeMatches(provenAs) : OWN_NODE_KEPT_HERE;
}
