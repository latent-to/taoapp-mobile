/**
 * A pure proxy whose creation waits on others: its `create_pure` is held by a multisig
 * operation or behind an announcement, and runs in a transaction this phone may never sign. The
 * wait is the chain's own record of it — `Multisigs(multisig, hash)` opened at `when`, or a
 * delegate's announcement `{real, hash, height}` — and once that record is gone it never comes
 * back: an operation goes only when it runs or is cancelled (frame/multisig lib.rs 679-684, 527),
 * an announcement only when it runs, is rejected or withdrawn (pallets/proxy 1086-1107), and a new
 * one is opened at a later block, so it is another record. The block it went in is found by
 * halving between the last block it was seen in and the finalized head, each block read with its
 * own runtime, and that block's events say what became of it: the pure, the next wait on its way,
 * or nothing made. Pure apart from the reads it is given.
 */
import { Binary } from '@polkadot-api/substrate-bindings';
import { callHashOf } from './call-hash';
import type { CreationStep } from './creation-path';
import {
    multisigApprovalOf,
    multisigExecutedOf,
    newMultisigOf,
    type MultisigTimepoint,
} from './multisig-events';
import type { CallNode } from './opening-call';
import { announcedOf, pureCreatedOf, readEvents, type ChainEvent } from './proxy-events';
import {
    accountSs58,
    announcementsOf,
    multisigOperationOf,
    publicKeyOf,
    type PublicKeyHex,
} from './proxy-relations';
import { derivePureAddress } from './wallet-recovery';

/** The record a creation waits on now, by the keys the chain keeps it under. */
export type CreationWait =
    | {
          readonly kind: 'multisig';
          readonly multisig: PublicKeyHex;
          readonly callHash: string;
          /** The block and extrinsic that opened it: the operation's own `when`. */
          readonly when: MultisigTimepoint;
      }
    | {
          readonly kind: 'announcement';
          readonly real: PublicKeyHex;
          readonly delegate: PublicKeyHex;
          readonly callHash: string;
          /** The block it was announced at: its own `height`. */
          readonly height: number;
      };

/** The `create_pure` being followed: who dispatches it, with what. */
export interface ExpectedCreation {
    readonly spawner: PublicKeyHex;
    readonly proxyType: string;
    readonly index: number;
}

export type CreationOutcome =
    | {
          readonly status: 'created';
          readonly pure: PublicKeyHex;
          readonly height: number;
          readonly extIndex: number;
      }
    /** It reached the next record on its way, and waits there. */
    | {
          readonly status: 'waiting';
          readonly wait: CreationWait;
          readonly ahead: readonly CreationStep[];
      }
    /** Its way ended without the creation: cancelled, refused, or run and failed. */
    | { readonly status: 'absent' };

/**
 * What one extrinsic's events say of a creation that reached it with `steps` still ahead: each
 * operation it runs passes its step, the first it opens or approves becomes the wait, an
 * announcement it makes the same, and at the end the spawner's `PureCreated` is the pure — taken
 * only when its creation point derives its address. 'unreadable' when an event it would rest on
 * could not be read: never "nothing made" on that.
 */
export function followCreation(
    events: readonly ChainEvent[],
    steps: readonly CreationStep[],
    expected: ExpectedCreation,
    at: { readonly height: number; readonly extrinsicIndex: number },
    proxyTypeIndexOf: (name: string) => number | null
): CreationOutcome | 'unreadable' {
    for (let next = 0; next < steps.length; next++) {
        const step = steps[next];
        const ahead = steps.slice(next + 1);
        if (step.kind === 'multisig') {
            const same = (read: { multisig: PublicKeyHex; callHash: string }) =>
                read.multisig === step.multisig && read.callHash === step.callHash;
            const executed = events.map(multisigExecutedOf);
            const opened = events.map(newMultisigOf);
            const approved = events.map(multisigApprovalOf);
            if ([...executed, ...opened, ...approved].includes('unreadable')) return 'unreadable';
            if (readEvents(executed).some(same)) continue;
            if (readEvents(opened).some(same)) {
                const when = { height: at.height, index: at.extrinsicIndex };
                return { status: 'waiting', wait: { ...step, when }, ahead };
            }
            const approval = readEvents(approved).find(same);
            if (approval) {
                return {
                    status: 'waiting',
                    wait: { ...step, when: approval.timepoint },
                    ahead,
                };
            }
            return { status: 'absent' };
        }
        const announced = events.map(announcedOf);
        if (announced.includes('unreadable')) return 'unreadable';
        const made = readEvents(announced).some(
            read =>
                read.real === step.real &&
                read.delegate === step.delegate &&
                read.callHash === step.callHash
        );
        if (!made) return { status: 'absent' };
        return {
            status: 'waiting',
            wait: {
                kind: 'announcement',
                real: step.real,
                delegate: step.delegate,
                callHash: step.callHash,
                height: at.height,
            },
            ahead,
        };
    }
    const created = events.map(pureCreatedOf);
    if (created.includes('unreadable')) return 'unreadable';
    const pure = readEvents(created).find(
        read =>
            read.spawner === expected.spawner &&
            read.proxyType === expected.proxyType &&
            read.index === expected.index
    );
    if (!pure) return { status: 'absent' };
    const typeIndex = proxyTypeIndexOf(expected.proxyType);
    if (typeIndex === null) return 'unreadable';
    const derived = publicKeyOf(
        derivePureAddress({
            spawner: expected.spawner,
            proxyTypeIndex: typeIndex,
            index: expected.index,
            height: at.height,
            extIndex: at.extrinsicIndex,
        })
    );
    // The chain named another account than its creation point derives: nothing is taken.
    if (pure.pure !== derived) return 'unreadable';
    return { status: 'created', pure: derived, height: at.height, extIndex: at.extrinsicIndex };
}

/** What the history the capture reads is asked; the client's own calls, or a fake in tests. */
export interface CaptureChain {
    finalizedHeight(): Promise<number>;
    blockHashAt(height: number): Promise<string | null>;
    /** One storage value at a block, by that block's own runtime (`readStorageAtBlock`). */
    storageAt(
        blockHash: string,
        pallet: string,
        item: string,
        ...args: unknown[]
    ): Promise<unknown>;
    blockEvents(
        blockHash: string
    ): Promise<readonly { readonly extrinsicIndex: number; readonly event: ChainEvent }[]>;
    /** The call of one extrinsic in a block, by that block's own runtime. */
    extrinsicCallAt(blockHash: string, extrinsicIndex: number): Promise<CallNode | null>;
    readonly proxyTypeIndexOf: (name: string) => number | null;
}

export type CaptureOutcome =
    | CreationOutcome
    /** Its record is still on chain, seen at this height. */
    | { readonly status: 'still'; readonly seenAt: number }
    /** It is gone, but what became of it could not be read: asked again later. */
    | { readonly status: 'unknown' };

/** Whether the record `wait` names is on chain at the block `blockHash`. */
async function holds(chain: CaptureChain, wait: CreationWait, blockHash: string) {
    if (wait.kind === 'multisig') {
        const value = await chain.storageAt(
            blockHash,
            'Multisig',
            'Multisigs',
            accountSs58(wait.multisig),
            Binary.fromHex(wait.callHash)
        );
        if (value === undefined || value === null) return false;
        const { when } = multisigOperationOf(wait.callHash, value);
        return when.height === wait.when.height && when.index === wait.when.index;
    }
    const value = await chain.storageAt(
        blockHash,
        'Proxy',
        'Announcements',
        accountSs58(wait.delegate)
    );
    return announcementsOf(value).announcements.some(
        entry =>
            entry.real === wait.real &&
            entry.callHash === wait.callHash &&
            entry.height === wait.height
    );
}

/** Whether `node`, at any depth, runs `proxy_announced` with the call of `callHash`. */
function runsAnnounced(node: CallNode, callHash: string, depth = 0): boolean {
    if (depth > 32) return false;
    if (node.pallet === 'Proxy' && node.call === 'proxy_announced') {
        const [call] = node.inner;
        if (call && callHashOf(call.hex).toLowerCase() === callHash) return true;
    }
    return node.inner.some(inner => runsAnnounced(inner, callHash, depth + 1));
}

/**
 * Follows a creation from the record it waits on: still there on the finalized head, or gone —
 * then the block it went in, found by halving from `lastSeen` (the block it was opened, approved
 * or last seen in), and what its events say. A read the node cannot serve throws: the caller tells pruned state from the rest.
 */
export async function captureCreation(
    chain: CaptureChain,
    input: {
        readonly wait: CreationWait;
        readonly ahead: readonly CreationStep[];
        readonly lastSeen: number;
        readonly expected: ExpectedCreation;
    }
): Promise<CaptureOutcome> {
    const hashAt = async (height: number) => {
        const hash = await chain.blockHashAt(height);
        if (!hash) throw new Error(`No block at ${height}`);
        return hash;
    };
    const finalized = await chain.finalizedHeight();
    // A node behind the block it was last seen in cannot say where it went.
    if (finalized < input.lastSeen) return { status: 'unknown' };
    if (await holds(chain, input.wait, await hashAt(finalized))) {
        return { status: 'still', seenAt: finalized };
    }
    // Held at `low`, gone at `high`: the first block it is gone in is found between them. A
    // block's state is the state after it, so one run later in the very block it was opened or
    // approved in is gone already at `lastSeen`: that block is where it went.
    let low = input.lastSeen;
    let high = finalized;
    if (low < high && !(await holds(chain, input.wait, await hashAt(low)))) high = low;
    while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (await holds(chain, input.wait, await hashAt(middle))) low = middle;
        else high = middle;
    }
    const blockHash = await hashAt(high);
    const events = await chain.blockEvents(blockHash);
    const byExtrinsic = new Map<number, ChainEvent[]>();
    for (const { extrinsicIndex, event } of events) {
        byExtrinsic.set(extrinsicIndex, [...(byExtrinsic.get(extrinsicIndex) ?? []), event]);
    }
    const follow = (extrinsicIndex: number, extrinsic: readonly ChainEvent[]) =>
        followCreation(
            extrinsic,
            input.ahead,
            input.expected,
            { height: high, extrinsicIndex },
            chain.proxyTypeIndexOf
        );
    const wait = input.wait;
    if (wait.kind === 'multisig') {
        // The extrinsic that ran it; none ran it: it was cancelled.
        for (const [extrinsicIndex, extrinsic] of byExtrinsic) {
            const ran = extrinsic.map(multisigExecutedOf);
            if (ran.includes('unreadable')) return { status: 'unknown' };
            const ours = readEvents(ran).some(
                read => read.multisig === wait.multisig && read.callHash === wait.callHash
            );
            if (!ours) continue;
            const outcome = follow(extrinsicIndex, extrinsic);
            return outcome === 'unreadable' ? { status: 'unknown' } : outcome;
        }
        return { status: 'absent' };
    }
    // An announcement leaves no event of its own when it runs: of the extrinsics whose events go
    // on its way, the one that ran it is the one whose call runs `proxy_announced` with its call.
    // None: it was rejected or withdrawn.
    for (const [extrinsicIndex, extrinsic] of byExtrinsic) {
        const outcome = follow(extrinsicIndex, extrinsic);
        if (outcome === 'unreadable') return { status: 'unknown' };
        if (outcome.status === 'absent') continue;
        const call = await chain.extrinsicCallAt(blockHash, extrinsicIndex);
        // An extrinsic with events is in its block: a node that cannot give it is not read as
        // "another one".
        if (!call) return { status: 'unknown' };
        if (runsAnnounced(call, wait.callHash)) return outcome;
    }
    return { status: 'absent' };
}
