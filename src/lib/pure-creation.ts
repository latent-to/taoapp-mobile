/**
 * Creating a pure proxy leaves something only this phone can finish recording: the block and
 * extrinsic it landed in, without which the pure can never be killed (§10.7). So the step is
 * written down before it is signed, its signed identity before it is sent, and it is settled
 * from the finalized chain (`findCreatedPure`), on a later launch as on the live verdict; one
 * held by an operation or an announcement is followed from the record it waits on to the block
 * it runs in (`captureCreation`), whoever runs it.
 *
 * States: `signing` (kept before the signature) → `submitted` (its hash and era known) →
 * `settled` (the pure kept on this device), `opened` (it waits on a multisig operation or an
 * announcement), or `absent` (it never landed, or landed refused, or its way ended without it:
 * nothing was made, a retry is safe; or the person stopped following it, and what it became is
 * theirs to add).
 */
import type { StoredWallet } from '@/src/types/wallet';
import { isSameAccount } from './address-format';
import type { PureMetaRecord } from './wallet-recovery';
import type { CreationIntent } from './wallet-recovery-store';
import {
    isRouteLayers,
    isTransactionValidity,
    type TransactionValidity,
} from './pending-transactions';
import type { RouteLayer } from './route-calls';
import { findCreatedPure, type CreatedPure } from './routed-signing';
import { captureCreation, type CaptureChain, type CreationWait } from './pure-capture';
import { creationsIn, type CallCreation, type CreationStep } from './creation-path';
import type { CallNode } from './opening-call';
import type { CallReadResult } from './subtensor-call-decoder';
import { isDiscardedStateError } from './discarded-state';
import { CHECKING_ON_CHAIN } from './pending-transactions';
import { publicKeyOf } from './proxy-relations';

export const PURE_INTENT_KIND = 'create-pure';

export interface PureIntent extends CreationIntent {
    readonly kind: typeof PURE_INTENT_KIND;
    /** The account that dispatches `create_pure`, as SS58. */
    readonly spawner: string;
    /** The name the pure is given on this device once it is kept. */
    readonly label: string;
    /** What `create_pure` asks for: its proxy type and disambiguation index. */
    readonly proxyType: string;
    readonly index: number;
    /** The waits the signed bytes put before it, outermost first (`creationsIn`). */
    readonly path: readonly CreationStep[];
    readonly extrinsicHash?: string;
    readonly signedValidity?: TransactionValidity;
    /** The route's layers, when the spawner was reached through one. */
    readonly route?: readonly RouteLayer[];
    /** The pure, once settled. */
    readonly pure?: string;
    /** The record its creation waits on now, once it landed short of running. */
    readonly waitsOn?: CreationWait;
    /** The waits still after that one, outermost first. */
    readonly ahead?: readonly CreationStep[];
    /** A block the record it waits on was seen in: where its going is looked for from. */
    readonly lastSeen?: number;
    /** No node serves the state its going would be read from: only a signatory's share brings it. */
    readonly shareNeeded?: boolean;
}

const INTENT_STATES: readonly unknown[] = ['signing', 'submitted', 'opened', 'settled', 'absent'];
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isHeight = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0;

function isCreationStep(value: unknown): value is CreationStep {
    if (typeof value !== 'object' || value === null) return false;
    const step = value as Record<string, unknown>;
    if (!isText(step.callHash)) return false;
    if (step.kind === 'multisig') return isText(step.multisig);
    return step.kind === 'announce' && isText(step.real) && isText(step.delegate);
}

const isCreationSteps = (value: unknown): value is readonly CreationStep[] =>
    Array.isArray(value) && value.every(isCreationStep);

function isCreationWait(value: unknown): value is CreationWait {
    if (typeof value !== 'object' || value === null) return false;
    const wait = value as Record<string, unknown>;
    if (!isText(wait.callHash)) return false;
    if (wait.kind === 'multisig') {
        const when = wait.when as Record<string, unknown> | null | undefined;
        return (
            isText(wait.multisig) &&
            typeof when === 'object' &&
            when !== null &&
            isHeight(when.height) &&
            isHeight(when.index)
        );
    }
    return (
        wait.kind === 'announcement' &&
        isText(wait.real) &&
        isText(wait.delegate) &&
        isHeight(wait.height)
    );
}

/**
 * A pure creation this build can follow: every field it is followed by, in the form it writes.
 * A kept entry of another form — written by another build, or damaged — stays in the package
 * (its writes carry it through) but is never followed here, nor holds back a creation, as the
 * journal leaves an entry whose route it cannot read (`isPendingRoute`).
 */
export function isPureIntent(intent: CreationIntent): intent is PureIntent {
    const kept = intent as Record<string, unknown>;
    return (
        intent.kind === PURE_INTENT_KIND &&
        INTENT_STATES.includes(intent.state) &&
        isText(kept.spawner) &&
        typeof kept.label === 'string' &&
        isText(kept.proxyType) &&
        isHeight(kept.index) &&
        isCreationSteps(kept.path) &&
        (kept.extrinsicHash === undefined || isText(kept.extrinsicHash)) &&
        (kept.signedValidity === undefined || isTransactionValidity(kept.signedValidity)) &&
        (kept.route === undefined || isRouteLayers(kept.route)) &&
        (kept.waitsOn === undefined || isCreationWait(kept.waitsOn)) &&
        (kept.ahead === undefined || isCreationSteps(kept.ahead)) &&
        (kept.lastSeen === undefined || isHeight(kept.lastSeen))
    );
}

/**
 * What a creation still being made waits on, in words: by its state, and once it waits on a
 * record of the chain, by that record — only once this run of the app has read it on chain
 * (`checked`), else the words would be what was last seen, however long ago.
 */
export function pureIntentNote(intent: PureIntent, checked: boolean): string {
    if (intent.shareNeeded) return 'Import a signatory’s share';
    if (intent.state === 'signing') return 'Not sent yet';
    if (intent.state === 'submitted') return 'Waiting for the chain';
    if (!checked) return CHECKING_ON_CHAIN;
    return intent.waitsOn?.kind === 'announcement'
        ? 'Waiting for its announcement to run'
        : 'Waiting for multisig approvals';
}

/** States of a creation not yet settled: still signing, sent, or waiting for approvals. */
export const OPEN_PURE_STATES: readonly PureIntent['state'][] = ['signing', 'submitted', 'opened'];

/**
 * A spawner's creation still open. Another is not started meanwhile (§10.7): the first may yet
 * land, and only its event says whether a repeat is wanted.
 */
export function openPureIntentOf(
    intents: readonly CreationIntent[],
    spawner: string
): PureIntent | null {
    return (
        intents.filter(isPureIntent).find(
            intent =>
                isSameAccount(intent.spawner, spawner) &&
                OPEN_PURE_STATES.includes(intent.state) &&
                // Past finding on chain: it no longer holds back another creation.
                intent.shareNeeded !== true
        ) ?? null
    );
}

/**
 * The kept pure that answers a creation past finding on chain, however it came to be kept (a
 * share, Add existing). Spawner, type and index do not tell creations apart: this app always asks
 * for the same two. So only a creation nothing more can be learned of is closed this way, and
 * only by a checked pure from its signature on that no other creation has claimed.
 */
export function pureAnsweringIntent(
    intent: PureIntent,
    kept: readonly PureMetaRecord[],
    intents: readonly PureIntent[]
): PureMetaRecord | null {
    const from = intent.signedValidity?.firstValidBlock;
    if (
        from === undefined ||
        intent.shareNeeded !== true ||
        !OPEN_PURE_STATES.includes(intent.state)
    ) {
        return null;
    }
    return (
        kept.find(
            meta =>
                meta.status === 'verified' &&
                isSameAccount(meta.spawner, intent.spawner) &&
                meta.proxyType === intent.proxyType &&
                meta.index === intent.index &&
                meta.height >= from &&
                !intents.some(
                    other =>
                        other.id !== intent.id &&
                        other.pure !== undefined &&
                        isSameAccount(other.pure, meta.address)
                )
        ) ?? null
    );
}

/**
 * Whether the person can stop following a creation: every open one but one still being signed,
 * which sends nothing and lets itself go (`usePureIntents`).
 */
export const canStopFollowing = (intent: PureIntent): boolean =>
    OPEN_PURE_STATES.includes(intent.state) && intent.state !== 'signing';

/**
 * What stopping changes: a creation still followed, even one a pass has moved on since the page
 * read it. One that has ended (kept, or found absent) stays as it ended.
 */
export const STOP_FOLLOWING = {
    patch: { state: 'absent' as const },
    onlyIf: (kept: CreationIntent) => kept.state === 'submitted' || kept.state === 'opened',
};

/**
 * Whether the intent as read back from the store records this signature: sent under its hash,
 * so the chain can be searched for it later. Nothing is sent until it does (§10.7).
 */
export function keepsSignature(
    intents: readonly CreationIntent[],
    id: string,
    extrinsicHash: string
): boolean {
    const kept = intents.find(entry => entry.id === id);
    return kept?.state === 'submitted' && kept.extrinsicHash === extrinsicHash;
}

/** 24 random hex characters: what an intent's id is made of (`newPureIntent`). */
export const randomIntentHex = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(12)), byte =>
        byte.toString(16).padStart(2, '0')
    ).join('');

/** A new intent, kept before anything is signed; `randomHex` gives 24 hex characters. */
export function newPureIntent(input: {
    readonly spawner: string;
    readonly label: string;
    readonly proxyType: string;
    readonly index: number;
    readonly path: readonly CreationStep[];
    readonly now: Date;
    readonly randomHex: () => string;
}): PureIntent {
    const hex = input.randomHex().toLowerCase();
    if (!/^[0-9a-f]{24}$/.test(hex)) throw new Error('An intent id needs 24 hex characters');
    return {
        id: `int_${hex}`,
        kind: PURE_INTENT_KIND,
        state: 'signing',
        createdAt: input.now.toISOString(),
        spawner: input.spawner,
        label: input.label,
        proxyType: input.proxyType,
        index: input.index,
        path: input.path,
    };
}

/**
 * The pure proxies a call about to be signed creates, read from its own bytes as the live runtime
 * reads them (`creationsIn`): who each runs as, with what, and the waits before it. `announced`
 * are the call data this phone keeps for the announcements it makes, so a creation behind one is
 * followed into it.
 */
export async function creationsToSign(
    chain: {
        callTreeOf(callHex: string): Promise<CallNode>;
        readCallHex(callHex: string): Promise<CallReadResult>;
    },
    input: {
        readonly callHex: string;
        readonly origin: string;
        readonly announced?: readonly { readonly callHash: string; readonly callHex: string }[];
    }
): Promise<CallCreation[]> {
    const announced = new Map<string, CallNode>();
    for (const entry of input.announced ?? []) {
        announced.set(entry.callHash.toLowerCase(), await chain.callTreeOf(entry.callHex));
    }
    let root: CallNode;
    try {
        root = await chain.callTreeOf(input.callHex);
    } catch {
        // Bytes these types cannot read show no creation: a caller that expects one refuses.
        return [];
    }
    return creationsIn({
        root,
        origin: input.origin,
        read: async callHex => {
            const read = await chain.readCallHex(callHex);
            return read.status === 'read' ? read.call : null;
        },
        announced: callHash => announced.get(callHash.toLowerCase()) ?? null,
    });
}

/** What the intent records once signed and before it is sent: enough to find it on chain. */
export function signedPureIntentPatch(signed: {
    readonly extrinsicHash: string;
    readonly signedValidity: TransactionValidity;
    readonly route?: readonly RouteLayer[];
}): Partial<PureIntent> {
    return {
        state: 'submitted',
        extrinsicHash: signed.extrinsicHash,
        signedValidity: signed.signedValidity,
        ...(signed.route ? { route: signed.route } : {}),
    };
}

export type PureIntentOutcome =
    | { readonly status: 'settled'; readonly wallet: StoredWallet }
    | { readonly status: 'opened' }
    | { readonly status: 'absent'; readonly message?: string }
    /** Not known yet, or not ready to be asked: the intent stays as it is. */
    | { readonly status: 'unknown' };

/**
 * Settles a submitted intent from the finalized chain: the pure kept on this device and the
 * intent settled, or the intent marked opened or absent. An intent never sent stays as it is.
 */
export async function settlePureIntent(
    deps: {
        readonly chain: Parameters<typeof findCreatedPure>[0];
        /** `ProxyType` index by name, from this runtime's filter table. */
        readonly proxyTypeIndexOf: (name: string) => number | null;
        /** `keepPureProxyAccount` with this intent's label. */
        keep(created: Extract<CreatedPure, { status: 'created' }>): Promise<StoredWallet>;
        update(patch: Partial<PureIntent>): Promise<void>;
    },
    intent: PureIntent
): Promise<PureIntentOutcome> {
    if (intent.state !== 'submitted' || !intent.extrinsicHash || !intent.signedValidity) {
        return { status: 'unknown' };
    }
    const found = await findCreatedPure(deps.chain, {
        extrinsicHash: intent.extrinsicHash,
        signedValidity: intent.signedValidity,
        ...(intent.route ? { route: intent.route } : {}),
        expected: { spawner: intent.spawner, proxyType: intent.proxyType, index: intent.index },
        steps: intent.path,
        proxyTypeIndexOf: deps.proxyTypeIndexOf,
    });
    switch (found.status) {
        case 'created': {
            const wallet = await deps.keep(found);
            await deps.update({ state: 'settled', pure: wallet.address });
            return { status: 'settled', wallet };
        }
        case 'waiting':
            await deps.update({
                state: 'opened',
                waitsOn: found.wait,
                ahead: found.ahead,
                lastSeen: found.height,
            });
            return { status: 'opened' };
        case 'refused':
            await deps.update({ state: 'absent' });
            return { status: 'absent', message: found.message };
        case 'absent':
            await deps.update({ state: 'absent' });
            return { status: 'absent' };
        case 'unknown':
            return { status: 'unknown' };
    }
}

/** The block a wait was opened in: the first it is seen in. */
const openedAt = (wait: CreationWait) =>
    wait.kind === 'multisig' ? wait.when.height : wait.height;

/**
 * A creation left `opened`, followed from the record it waits on: kept waiting while that
 * is on chain, moved on to the next record its way reaches, kept as a pure once it runs, let go
 * when its way ends without it — and said as needing a share when no node serves the state its
 * going would be read from.
 */
export async function settleOpenedPureIntent(
    deps: {
        readonly chain: CaptureChain;
        readonly keep: (
            created: Extract<CreatedPure, { status: 'created' }>
        ) => Promise<StoredWallet>;
        readonly update: (patch: Partial<PureIntent>) => Promise<void>;
        /** How far it was seen still waiting: the search's bound, moving nothing on. */
        readonly noteSeen: (height: number) => Promise<void>;
    },
    intent: PureIntent
): Promise<'settled' | 'waiting' | 'share-needed' | 'absent' | 'unknown'> {
    const wait = intent.waitsOn;
    if (intent.state !== 'opened' || !wait || intent.shareNeeded) return 'unknown';
    const spawner = publicKeyOf(intent.spawner);
    let outcome: Awaited<ReturnType<typeof captureCreation>>;
    try {
        outcome = await captureCreation(deps.chain, {
            wait,
            ahead: intent.ahead ?? [],
            lastSeen: intent.lastSeen ?? openedAt(wait),
            expected: { spawner, proxyType: intent.proxyType, index: intent.index },
        });
    } catch (error) {
        if (!isDiscardedStateError(error)) throw error;
        await deps.update({ shareNeeded: true });
        return 'share-needed';
    }
    switch (outcome.status) {
        case 'still':
            if (outcome.seenAt > (intent.lastSeen ?? openedAt(wait))) {
                await deps.noteSeen(outcome.seenAt);
            }
            return 'waiting';
        case 'waiting':
            await deps.update({
                waitsOn: outcome.wait,
                ahead: outcome.ahead,
                lastSeen: openedAt(outcome.wait),
            });
            return 'waiting';
        case 'created': {
            const wallet = await deps.keep({
                status: 'created',
                pure: outcome.pure,
                spawner,
                proxyType: intent.proxyType,
                index: intent.index,
                height: outcome.height,
                extIndex: outcome.extIndex,
            });
            await deps.update({ state: 'settled', pure: wallet.address });
            return 'settled';
        }
        case 'absent':
            await deps.update({ state: 'absent' });
            return 'absent';
        case 'unknown':
            return 'unknown';
    }
}
