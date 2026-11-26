import type { TransactionMethod } from '@/src/types/wallet';
import { publicKeyOf, type ProxyRelation, type PublicKeyHex } from '../proxy-relations';
import { foldRoutes, type FoldEdge, type FoldNode } from '../route-fold';
import { resolveRoutes, type LeafKind, type ResolveInput } from '../route-resolver';
import type { MultisigDefinition, RouteSnapshot } from '../route-snapshot';
import { deriveMultisigAddress } from '../wallet-recovery';
import { filterTable, hashOf, key, read, relation, snapshotOf } from './fixtures/proxy-test-kit';

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined) },
}));

const t479 = filterTable('479');

const TARGET = key('target');
const PHONE = key('phone key');
const OTHER = key('other key');
const MIDDLE = key('middle');
const STRANGER = key('stranger');

const addStake: TransactionMethod = {
    moduleName: 'SubtensorModule',
    callName: 'add_stake',
    args: { hotkey: STRANGER, netuid: '1', amount_staked: '1000' },
};
const transfer: TransactionMethod = {
    moduleName: 'Balances',
    callName: 'transfer_keep_alive',
    args: { dest: STRANGER, value: '1000' },
};

function fold(input: {
    proxies?: Record<PublicKeyHex, ProxyRelation[]>;
    snapshot?: Partial<Parameters<typeof snapshotOf>[0]>;
    multisigs?: [PublicKeyHex, MultisigDefinition][];
    leaves?: [PublicKeyHex, LeafKind][];
    intent?: TransactionMethod;
    extra?: Partial<ResolveInput>;
}): { tree: FoldNode; routes: readonly import('../route-resolver').ResolvedRoute[] } {
    const leaves = input.leaves ?? [[PHONE, 'in-app']];
    const known = [
        ...leaves.map(([leaf]) => leaf),
        ...(input.multisigs ?? []).flatMap(([address, definition]) => [
            address,
            ...definition.signatories,
        ]),
    ];
    const snapshot: RouteSnapshot = snapshotOf({
        target: TARGET,
        known,
        proxies: input.proxies,
        ...input.snapshot,
    });
    const multisigs = new Map(input.multisigs ?? []);
    const resolution = resolveRoutes({
        target: TARGET,
        intent: input.intent ?? addStake,
        snapshot,
        table: t479,
        constants: { maxSignatories: 100, maxPending: 75, maxProxies: 20 },
        multisigs,
        leaves: new Map(leaves),
        preference: null,
        read,
        hashOf,
        ...input.extra,
    });
    const routes = resolution.ok ? resolution.routes : [];
    const truncated = resolution.ok ? resolution.truncated : false;
    return { tree: foldRoutes({ routes, truncated, snapshot, multisigs }), routes };
}

const edgeTo = (node: FoldNode, account: PublicKeyHex): FoldEdge => {
    const found = node.edges.find(edge => edge.account === account);
    if (!found) throw new Error('no edge to that account');
    return found;
};

describe('foldRoutes: the chains folded into steps', () => {
    it('one question per account, a key ending a chain and a deeper branch side by side', () => {
        const { address: multisig, definition } = (() => {
            const signatories = [PHONE, OTHER].sort();
            return {
                address: publicKeyOf(deriveMultisigAddress(signatories, 2)),
                definition: { signatories, threshold: 2 } as MultisigDefinition,
            };
        })();
        const { tree, routes } = fold({
            proxies: { [TARGET]: [relation(PHONE, 'Staking'), relation(multisig, 'Any')] },
            multisigs: [[multisig, definition]],
        });
        expect(tree.account).toBe(TARGET);
        expect(tree.edges).toHaveLength(2);
        const direct = edgeTo(tree, PHONE);
        expect(direct.kind).toBe('live');
        expect(direct.leafChain).not.toBeNull();
        expect(direct.node).toBeNull();
        const through = edgeTo(tree, multisig);
        expect(through.kind).toBe('live');
        expect(through.leafChain).toBeNull();
        expect(through.node).not.toBeNull();
        const signer = edgeTo(through.node!, PHONE);
        expect(signer.kind).toBe('live');
        expect(signer.leafChain).not.toBeNull();
        // The best signable chain through an edge is the first in the resolver's order.
        expect(routes[direct.bestLive!].hops).toHaveLength(1);
        expect(routes[through.bestLive!].hops).toHaveLength(2);
    });

    it('the fold owns the at-once and alone reach verdicts', () => {
        const now = fold({ proxies: { [TARGET]: [relation(PHONE, 'Any')] } }).tree;
        expect(now).toMatchObject({ signsAtOnce: true, signsAlone: true });
        const delayed = fold({ proxies: { [TARGET]: [relation(PHONE, 'Any', 10)] } }).tree;
        expect(delayed).toMatchObject({ signsAtOnce: false, signsAlone: false });
    });

    it('a chain through a signatory multisig folds live, step by step', () => {
        const innerSignatories = [PHONE, OTHER].sort();
        const inner = publicKeyOf(deriveMultisigAddress(innerSignatories, 2));
        const outerSignatories = [inner, STRANGER];
        const outer = publicKeyOf(deriveMultisigAddress(outerSignatories, 2));
        const multisigs: [PublicKeyHex, MultisigDefinition][] = [
            [outer, { signatories: outerSignatories, threshold: 2 }],
            [inner, { signatories: innerSignatories, threshold: 2 }],
        ];
        const existing = {
            kind: 'multisig-approve' as const,
            multisig: outer,
            callHash: hashOf(addStake),
            timepoint: { height: 5, index: 1 },
            callKnown: true,
        };
        const { tree, routes } = fold({
            multisigs,
            snapshot: { target: outer },
            extra: { target: outer, existing },
        });
        expect(tree.account).toBe(outer);
        const through = edgeTo(tree, inner);
        expect(through.kind).toBe('live');
        const signer = edgeTo(through.node!, PHONE);
        expect(signer.kind).toBe('live');
        expect(routes[through.bestLive!].stages[0]?.kind).toBe('open-step');
        // The same shape without the open operation is honestly blocked, not hidden.
        const shut = fold({ multisigs, snapshot: { target: outer }, extra: { target: outer } });
        expect(edgeTo(shut.tree, inner).kind).toBe('blocked');
        expect(edgeTo(shut.tree, inner).reason?.kind).toBe('collect-in-collect');
    });

    it('a blocked branch carries the most specific reason below it', () => {
        const { tree } = fold({
            intent: transfer,
            proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
        });
        const blocked = edgeTo(tree, PHONE);
        expect(blocked.kind).toBe('blocked');
        expect(blocked.bestLive).toBeNull();
        expect(blocked.reason?.kind).toBe('refused');
    });

    it('a read delegate with no key below is a dead end; unread and capped are not', () => {
        const { tree } = fold({
            proxies: {
                [TARGET]: [
                    relation(PHONE, 'Any'),
                    relation(MIDDLE, 'Any'),
                    relation(STRANGER, 'Any'),
                ],
                [MIDDLE]: [],
            },
            // STRANGER was never reached: the node budget cut it.
            snapshot: { unread: [STRANGER] },
        });
        expect(edgeTo(tree, MIDDLE).kind).toBe('dead-end');
        expect(edgeTo(tree, STRANGER).kind).toBe('unread');
        expect(edgeTo(tree, PHONE).kind).toBe('live');
    });

    it('an unjudged local key is unread after the route budget even with no proxies', () => {
        const input = {
            target: TARGET,
            known: [PHONE, OTHER],
            proxies: {
                [TARGET]: [relation(PHONE, 'Any'), relation(OTHER, 'Any')],
                [PHONE]: [],
                [OTHER]: [],
            },
        };
        const snapshot = snapshotOf(input);
        const leaves = new Map<PublicKeyHex, LeafKind>([
            [PHONE, 'in-app'],
            [OTHER, 'in-app'],
        ]);
        const resolution = resolveRoutes({
            target: TARGET,
            intent: addStake,
            snapshot,
            table: t479,
            constants: { maxSignatories: 100, maxPending: 75, maxProxies: 20 },
            multisigs: new Map(),
            leaves,
            preference: null,
            read,
            hashOf,
            maxRoutes: 1,
        });
        if (!resolution.ok) throw new Error(resolution.refusal);
        const tree = foldRoutes({
            routes: resolution.routes,
            truncated: resolution.truncated,
            snapshot,
            multisigs: new Map(),
            leaves,
        });
        const judged = resolution.routes[0].leaf;
        const unjudged = judged === PHONE ? OTHER : PHONE;
        expect(edgeTo(tree, unjudged).kind).toBe('unread');
    });

    it('an account listed at the depth cap reads as capped, not dead', () => {
        const capped = key('at the cap');
        const { tree } = fold({
            proxies: { [TARGET]: [relation(PHONE, 'Any'), relation(capped, 'Any')] },
            snapshot: { unread: [capped], reachedOnly: [capped] },
        });
        expect(edgeTo(tree, capped).kind).toBe('depth-capped');
    });

    it('a read dead end stays a dead end under truncation; an open subtree dims as unread', () => {
        const open = key('open subtree');
        const { tree } = fold({
            proxies: {
                [TARGET]: [relation(PHONE, 'Any'), relation(MIDDLE, 'Any'), relation(open, 'Any')],
                // MIDDLE was read and has no way out: dead whatever cut the search.
                [MIDDLE]: [],
                // `open` was read and still has unwalked edges: a cut search may have missed them.
                [open]: [relation(key('beyond'), 'Any')],
            },
            snapshot: { truncated: true, unread: [key('beyond')] },
        });
        expect(edgeTo(tree, MIDDLE).kind).toBe('dead-end');
        expect(edgeTo(tree, open).kind).toBe('unread');
    });

    it('an edge standing at the depth cap is capped even when its account was read', () => {
        const a = key('hop a');
        const b = key('hop b');
        const c = key('hop c');
        const capped = key('capped tail');
        const { tree } = fold({
            proxies: {
                [TARGET]: [relation(a, 'Any')],
                [a]: [relation(b, 'Any')],
                [b]: [relation(c, 'Any')],
                [c]: [relation(PHONE, 'Any'), relation(capped, 'Any')],
                [capped]: [],
            },
        });
        const last = edgeTo(edgeTo(edgeTo(edgeTo(tree, a).node!, b).node!, c).node!, capped);
        // Depth 4 is the cap: a key right here would be a chain; deeper was never searched.
        expect(last.kind).toBe('depth-capped');
    });

    it('the best signable chain through an edge is the first in the resolver order', () => {
        const other = key('deeper key');
        const { tree, routes } = fold({
            proxies: {
                [TARGET]: [relation(MIDDLE, 'Any')],
                [MIDDLE]: [relation(PHONE, 'Staking'), relation(other, 'Any')],
            },
            leaves: [
                [PHONE, 'in-app'],
                [other, 'in-app'],
            ],
        });
        const through = edgeTo(tree, MIDDLE);
        expect(through.kind).toBe('live');
        // Two live chains run through MIDDLE; the edge points at the better-ranked one.
        const best = routes[through.bestLive!];
        expect(routes.filter(route => route.block === null).indexOf(best)).toBe(0);
    });

    it('never walks back into an account already on the path', () => {
        const { tree } = fold({
            proxies: {
                [TARGET]: [relation(MIDDLE, 'Any')],
                [MIDDLE]: [relation(TARGET, 'Any'), relation(PHONE, 'Any')],
            },
        });
        const through = edgeTo(tree, MIDDLE);
        expect(through.node!.edges.map(edge => edge.account)).toEqual([PHONE]);
    });
});
