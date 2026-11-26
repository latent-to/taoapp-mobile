/**
 * What a route costs and who pays it (§10.3): every deposit lands on the account whose origin
 * dispatches the call that takes it — not on the key that signs — and every fee on the payer
 * the chain picks (§10.1). Current and future requirements are checked separately below;
 * reserved funds cannot pay withdrawals. Execution projects the actual multisig deposit refund
 * into the depositor's free/reserved balances before checking the complete call. Exact rao.
 *
 * - `announce` reserves on the announcing delegate: its announcements' deposit grows to
 *   base + factor × (pending + 1) (`rejig_deposit`); the resolver already refuses past `MaxPending`.
 *   The route's own announcement and every one an operation a multisig runs makes, each
 *   on the account that dispatches it. One a multisig makes is reserved when its operation runs, not by this
 *   signature: an account that pays only that is warned, never blocked.
 * - `as_multi` opening reserves base + factor × threshold on the signatory that dispatches it —
 *   the collecting hop's, which a proxy beyond it may reach.
 * - The intent itself runs as the target, alone or as a batch: each `add_proxy` grows the
 *   target's proxy deposit to base + factor × relations and each `remove_proxy` shrinks it, so
 *   what must be free is the growth at the batch's peak (add before remove, §10.4); a
 *   `create_pure` reserves base + factor; whatever the intent spends (a transfer's amount) is
 *   the caller's figure, on the target.
 *
 * Lines say current or future independently of their stage number. An opening or approval
 * prices the undispatched intent as future: current shortfalls block, future shortfalls warn.
 * Each phase uses the reserve rule only when it contains a reserve. Full need remains available
 * to MAX; currentNeed/currentIntentSpend/currentNonAmountNeed describe this signature alone.
 * A direct submit or plain delayed-proxy announcement keeps its full-requirement admission rule.
 * Unknown balances and unpriced deposits always block, including future requirements.
 * Warning increments identify their exact source and sum to one snapshot top-up estimate.
 *
 * Balances are the caller's, read on the snapshot's own block (§10.10). Funding a new pure or a
 * real's fee float is the flow's own amount (`intentSpendRao`), not priced here.
 */
import { accountOf, argOf, intOf, walkDispatch } from './call-dispatch';
import type { CallStructure, CallValue } from './subtensor-call-decoder';
import type { ProxyConstants } from './proxy-constants';
import type { PublicKeyHex } from './proxy-relations';
import type { ResolvedRoute } from './route-resolver';
import type { RouteSnapshot } from './route-snapshot';

export interface AccountBalance {
    readonly free: bigint;
    readonly reserved: bigint;
    readonly frozen: bigint;
}

export type CostKind =
    | 'fee'
    | 'announcement-deposit'
    | 'multisig-deposit'
    | 'proxy-deposit'
    | 'pure-deposit'
    | 'intent-spend'
    /** The MEV Shield wrapper a routed swap travels in, paid by whoever signs it. */
    | 'envelope-fee'
    /**
     * A deposit the chain gives back: a removal returns `old − deposit(n after)` to
     * the real, a kill the pure's deposit to its spawner. Never a cost — it is left out of every
     * account's need and of what reserves (its name ends in no `-deposit` on purpose).
     */
    | 'refund';

export interface CostLine {
    readonly account: PublicKeyHex;
    readonly kind: CostKind;
    /** Stable cost source within this priced route, independent of the amount. */
    readonly id: string;
    readonly phase: 'current' | 'future';
    /** The route stage associated with this cost; its intent may run later. */
    readonly stage: number;
    readonly rao: bigint;
}

export interface AccountCost {
    /** Full requirements, including future costs, retained for MAX. */
    readonly need: bigint;
    readonly currentNeed: bigint;
    readonly currentIntentSpend: bigint;
    /** currentNeed minus currentIntentSpend: safe as a CTA fee input. */
    readonly currentNonAmountNeed: bigint;
    readonly spendable: bigint;
    /** How much more the account needs; 0 when it can pay. */
    readonly shortfall: bigint;
}

export type CostBlock =
    | { readonly kind: 'too-many-proxies'; readonly account: PublicKeyHex }
    /** The intent takes a deposit this table does not price (one nested below its batch). */
    | { readonly kind: 'unpriced-deposit'; readonly call: string }
    /** An account that pays something whose balance was not read: never assumed enough. */
    | { readonly kind: 'balance-unknown'; readonly account: PublicKeyHex }
    | { readonly kind: 'shortfall'; readonly account: PublicKeyHex; readonly rao: bigint };

export type ShortfallBlock = Extract<CostBlock, { kind: 'shortfall' }>;

/** A block that is an account short of what it pays. */
export const isShortfall = (block: CostBlock): block is ShortfallBlock =>
    block.kind === 'shortfall';

export interface CostWarning extends ShortfallBlock {
    /** Exact priced line; shared by review, confirmation and execution funding. */
    readonly source: CostLine;
    readonly reason: 'future' | 'multisig-announcement';
}

/** The same cost source, even when its estimate or shortfall changes. */
export function sameCostSource(a: CostLine, b: CostLine): boolean {
    return (
        a.account === b.account &&
        a.kind === b.kind &&
        a.stage === b.stage &&
        a.phase === b.phase &&
        a.id === b.id
    );
}

export interface RouteCosts {
    /** The stage being signed dispatches the operation's intent. */
    readonly intentRunsNow: boolean;
    readonly lines: readonly CostLine[];
    readonly byAccount: ReadonlyMap<PublicKeyHex, AccountCost>;
    /** What the target itself could spend, even when this route charges it nothing. */
    readonly targetSpendable?: bigint;
    /** Empty when every account can pay the share required for this signature. */
    readonly blocks: readonly CostBlock[];
    /**
     * Future requirement shortfalls, attributed once to each source. The explicit
     * executing-multisig announcement-only exception is distinguished by reason.
     */
    readonly warnings: readonly CostWarning[];
}

const atLeastZero = (value: bigint) => (value > 0n ? value : 0n);
const larger = (a: bigint, b: bigint) => (a > b ? a : b);

/**
 * What an account can pay in fees and transfers: free above `max(frozen − reserved, ED)` — the
 * fungible withdrawal rule, where reserved funds count toward the frozen amount.
 */
export function spendableRao(balance: AccountBalance, existentialDeposit: bigint): bigint {
    return atLeastZero(
        balance.free - larger(balance.frozen - balance.reserved, existentialDeposit)
    );
}

/**
 * What an account can pay when part of it is a deposit: `reserve` leaves free at or above
 * `frozen` (balances impl_currency 315-326, 540-551) and, for an account kept alive by its free
 * balance, at or above ED (lib.rs 1036-1080) — stricter than the fee rule, so the whole need is
 * held to it.
 */
export function reservableRao(balance: AccountBalance, existentialDeposit: bigint): bigint {
    return atLeastZero(balance.free - larger(balance.frozen, existentialDeposit));
}

export type ExecutionFunding =
    | { readonly kind: 'sufficient' }
    | { readonly kind: 'shortfall'; readonly account: PublicKeyHex; readonly rao: bigint }
    | { readonly kind: 'unknown' }
    | { readonly kind: 'unsupported'; readonly call: string };

/**
 * Current fee admission, then this operation's actual unreserve, then all inner outgoing
 * amounts. Reserves use a conservative gross bound: every prefix keeps free >= max(frozen, ED).
 * Later credits/refunds never finance a debit. This proves no stake availability.
 */
export function executionFunding(input: {
    readonly analysis: import('./call-dispatch').CallFunding;
    readonly costs: RouteCosts;
    readonly balances: ReadonlyMap<PublicKeyHex, AccountBalance>;
    readonly operation: import('./proxy-relations').MultisigOperation;
    readonly existentialDeposit: bigint;
}): ExecutionFunding {
    const { analysis, costs, operation, existentialDeposit: ed } = input;
    if (!analysis.supported) return { kind: 'unsupported', call: analysis.call };
    const unpriced = costs.blocks.find(block => block.kind === 'unpriced-deposit');
    if (unpriced?.kind === 'unpriced-deposit') return { kind: 'unsupported', call: unpriced.call };
    if (costs.blocks.some(block => block.kind !== 'shortfall')) return { kind: 'unknown' };
    const projected = new Map(input.balances);
    const fees = new Map<PublicKeyHex, bigint>();
    const reserves = new Map<PublicKeyHex, bigint>();
    for (const line of costs.lines) {
        if (line.phase !== 'current' || line.kind === 'refund' || line.kind === 'intent-spend')
            continue;
        // Preserve pricing's explicit exception for an executing multisig that only
        // announces. Removal/rejection deltas never receive that warning classification.
        // A debit on the same account makes the combined outgoing bound a hard check.
        if (
            line.kind === 'announcement-deposit' &&
            (analysis.debits.get(line.account) ?? 0n) === 0n &&
            costs.warnings.some(
                warning =>
                    warning.reason === 'multisig-announcement' &&
                    sameCostSource(warning.source, line)
            )
        )
            continue;
        const into = line.kind.endsWith('-deposit') ? reserves : fees;
        into.set(line.account, (into.get(line.account) ?? 0n) + line.rao);
    }
    for (const [account, amount] of fees) {
        const balance = projected.get(account);
        if (!balance) return { kind: 'unknown' };
        const available = spendableRao(balance, ed);
        if (amount > available) return { kind: 'shortfall', account, rao: amount - available };
        projected.set(account, { ...balance, free: balance.free - amount });
    }
    const depositor = projected.get(operation.depositor);
    if (!depositor) return { kind: 'unknown' };
    const actual =
        depositor.reserved < operation.depositRao ? depositor.reserved : operation.depositRao;
    projected.set(operation.depositor, {
        ...depositor,
        free: depositor.free + actual,
        reserved: depositor.reserved - actual,
    });
    for (const account of new Set([...analysis.debits.keys(), ...reserves.keys()])) {
        const balance = projected.get(account);
        if (!balance) return { kind: 'unknown' };
        const reserve = reserves.get(account) ?? 0n;
        const need = (analysis.debits.get(account) ?? 0n) + reserve;
        const available = reserve > 0n ? reservableRao(balance, ed) : spendableRao(balance, ed);
        if (need > available) return { kind: 'shortfall', account, rao: need - available };
    }
    return { kind: 'sufficient' };
}

const DEPOSIT_TAKING = new Set([
    'Proxy.add_proxy',
    'Proxy.create_pure',
    'Proxy.announce',
    'Multisig.as_multi',
    'Multisig.approve_as_multi',
    // A hold (frame/preimage 196-205, runtime HoldConsideration) and a reserve
    // (pallets/commitments 317): neither is priced here, so an intent taking one blocks.
    'Preimage.note_preimage',
    'Commitments.set_commitment',
]);
const PRICED_IN_INTENT = new Set([
    'Proxy.add_proxy',
    'Proxy.remove_proxy',
    'Proxy.remove_proxies',
    'Proxy.create_pure',
]);

/** Every call a call carries, itself included, at any depth. */
function everyCall(call: CallStructure): CallStructure[] {
    const found: CallStructure[] = [call];
    const visit = (value: CallValue) => {
        if (value.kind === 'call') found.push(...everyCall(value.call));
        else if (value.kind === 'list') value.items.forEach(visit);
        else if (value.kind === 'some') visit(value.value);
        else if (value.kind === 'variant' && value.value) visit(value.value);
        else if (value.kind === 'struct') Object.values(value.fields).forEach(visit);
    };
    call.args.forEach(arg => visit(arg.value));
    return found;
}

const grows = (next: bigint, current: bigint) => (next > current ? next - current : 0n);

export function routeCosts(input: {
    readonly route: ResolvedRoute;
    /** Each stage's fee, as weighed for its payer. */
    readonly stageFees: readonly bigint[];
    readonly constants: ProxyConstants;
    readonly snapshot: RouteSnapshot;
    readonly balances: ReadonlyMap<PublicKeyHex, AccountBalance>;
    /** What the intent spends from the target besides deposits (a transfer's amount). */
    readonly intentSpendRao: bigint;
    /** Costs around the route's own calls (its shield envelope), checked with the rest. */
    readonly extraLines?: readonly Omit<CostLine, 'id' | 'phase'>[];
}): RouteCosts {
    const { route, constants, snapshot } = input;
    if (route.block !== null) throw new Error('A blocked route is not priced');
    if (route.blockHash !== snapshot.blockHash) {
        throw new Error('The route was judged on another block than the one priced');
    }
    if (input.stageFees.length !== route.stages.length) {
        throw new Error('One fee per stage');
    }
    const target = route.accounts[0];
    const lines: CostLine[] = [];
    const blocks: CostBlock[] = [];
    const preparing = routePreparesIntent(route);
    const sourceCounts = new Map<string, number>();
    const add = (
        account: PublicKeyHex,
        kind: CostKind,
        stage: number,
        rao: bigint,
        phase: CostLine['phase'] = stage === 0 ? 'current' : 'future'
    ) => {
        const source = `${account}:${kind}:${stage}:${phase}`;
        const occurrence = sourceCounts.get(source) ?? 0;
        sourceCounts.set(source, occurrence + 1);
        if (rao <= 0n) return null;
        const line: CostLine = { account, kind, stage, rao, phase, id: `${source}:${occurrence}` };
        lines.push(line);
        return line;
    };

    route.stages.forEach((stage, at) => {
        if (stage.fee.payer !== null) add(stage.fee.payer, 'fee', at, input.stageFees[at]);
    });

    // The stage that carries the target's own call: the execution of its announcement when the
    // route announces it, else the first that is no bare announcement.
    const executing = route.stages.findIndex(stage => stage.kind === 'execute-announced');
    const intentStage =
        executing >= 0 ? executing : route.stages.findIndex(stage => stage.kind !== 'announce');
    const intentRunsNow = !preparing && intentStage === 0;
    const intentPhase: CostLine['phase'] = intentRunsNow ? 'current' : 'future';
    const addIntent = (account: PublicKeyHex, kind: CostKind, stage: number, rao: bigint) =>
        add(account, kind, stage, rao, intentPhase);
    // An operation a multisig runs may announce: priced on its announcing delegate.
    // Anywhere else an announcement in the intent stays unpriced, and blocks.
    const collects = route.modes.includes('collect');
    // Lists, stored deposits and constants all belong to this snapshot. Every positive
    // reserve delta is charged; a later release never pays another line.
    const announcementLists = new Map(snapshot.announcements);
    const announcementChanged = new Map<
        string,
        {
            account: PublicKeyHex;
            stage: number;
            phase: CostLine['phase'];
            before: bigint;
            after: bigint;
        }
    >();
    const announcementMade = new Set<CostLine>();
    const announcementDeposit = (count: number) =>
        count === 0
            ? 0n
            : constants.announcementDepositBase +
              constants.announcementDepositFactor * BigInt(count);
    const adjustAnnouncements = (
        delegate: PublicKeyHex,
        entries: NonNullable<ReturnType<typeof announcementLists.get>>['announcements'],
        stage: number,
        making = false,
        phase: CostLine['phase'] = intentPhase
    ) => {
        const before = announcementLists.get(delegate);
        if (!before) throw new Error("The delegate's announcements were not read");
        const kept = announcementDeposit(entries.length);
        const line = add(
            delegate,
            'announcement-deposit',
            stage,
            grows(kept, before.depositRao),
            phase
        );
        if (line && making) announcementMade.add(line);
        announcementLists.set(delegate, { announcements: entries, depositRao: kept });
        const source = `${delegate}:${stage}:${phase}`;
        announcementChanged.set(source, {
            account: delegate,
            stage,
            phase,
            before: announcementChanged.get(source)?.before ?? before.depositRao,
            after: kept,
        });
    };
    const announce = (
        delegate: PublicKeyHex,
        real: PublicKeyHex,
        callHash: string,
        stage: number,
        phase: CostLine['phase'] = intentPhase
    ) => {
        const before = announcementLists.get(delegate);
        if (!before) throw new Error("The delegate's announcements were not read");
        adjustAnnouncements(
            delegate,
            [...before.announcements, { real, callHash, height: snapshot.blockNumber }],
            stage,
            true,
            phase
        );
    };
    const announcing = route.stages.findIndex(stage => stage.announcement !== undefined);
    const own = announcing >= 0 ? route.stages[announcing].announcement : undefined;
    if (own)
        announce(
            own.delegate,
            own.real,
            own.callHash,
            announcing,
            preparing || announcing > 0 ? 'future' : 'current'
        );
    const intentAnnounces = collects && own === undefined;
    const opening = route.stages.findIndex(
        stage => stage.kind === 'open-multisig' || stage.kind === 'open-step'
    );
    if (opening >= 0) {
        // The operation opened is the last collecting multisig's: its deposit is
        // reserved on the origin of its `as_multi` — that hop's signatory, even proxied. An
        // operation already open took its deposit from its own depositor when it was opened.
        const hop = route.hops[route.modes.lastIndexOf('collect')];
        const opened = wrappedCall(route.stages[opening].call, 'Multisig', 'as_multi');
        const threshold = opened?.args.find(arg => arg.name === 'threshold')?.value;
        if (hop?.kind !== 'multisig' || threshold?.kind !== 'int') {
            throw new Error('An opening stage without its collecting multisig');
        }
        add(
            hop.signatory,
            'multisig-deposit',
            opening,
            constants.multisigDepositBase + constants.multisigDepositFactor * threshold.value
        );
    }

    const intentCalls = batchItems(route.intent);
    const priced = new Set(
        intentCalls.filter(call => PRICED_IN_INTENT.has(`${call.pallet}.${call.call}`))
    );
    for (const call of everyCall(route.intent)) {
        const name = `${call.pallet}.${call.call}`;
        if (name === 'Proxy.announce' && intentAnnounces) continue;
        if (DEPOSIT_TAKING.has(name) && !priced.has(call)) {
            blocks.push({ kind: 'unpriced-deposit', call: name });
        }
    }
    const proxyLists = new Map(snapshot.proxies);
    const proxyChanged = new Set<PublicKeyHex>();
    const proxyDeposit = (count: number) =>
        count === 0
            ? 0n
            : constants.proxyDepositBase + constants.proxyDepositFactor * BigInt(count);
    walkDispatch(route.intent, target, constants, (call, origin, step) => {
        if (call.pallet !== 'Proxy') return;
        const unpriced = () =>
            blocks.push({ kind: 'unpriced-deposit', call: `${call.pallet}.${call.call}` });
        if (['add_proxy', 'remove_proxy', 'remove_proxies'].includes(call.call)) {
            if (call.call === 'add_proxy' && !priced.has(call)) return;
            const current = proxyLists.get(origin);
            if (!current) {
                unpriced();
                return;
            }
            let relations = [...current.relations];
            if (call.call === 'remove_proxies') relations = [];
            else {
                const delegate = accountOf(argOf(call, 'delegate'));
                const type = argOf(call, 'proxy_type');
                const delay = intOf(argOf(call, 'delay'));
                if (!delegate || type?.kind !== 'variant' || delay === null || delay < 0n) {
                    unpriced();
                    return;
                }
                const matches = (entry: (typeof relations)[number]) =>
                    entry.delegate === delegate &&
                    entry.proxyType === type.name &&
                    BigInt(entry.delay) === delay;
                if (call.call === 'add_proxy') {
                    if (!relations.some(matches))
                        relations.push({
                            delegate,
                            proxyType: type.name,
                            delay: Number(delay),
                        });
                } else {
                    if (!relations.some(matches)) {
                        unpriced();
                        return;
                    }
                    relations = relations.filter(entry => !matches(entry));
                }
            }
            if (relations.length > constants.maxProxies)
                blocks.push({ kind: 'too-many-proxies', account: origin });
            const kept = proxyDeposit(relations.length);
            addIntent(origin, 'proxy-deposit', intentStage, grows(kept, current.depositRao));
            proxyLists.set(origin, { relations, depositRao: kept });
            proxyChanged.add(origin);
        } else if (call.call === 'create_pure' && priced.has(call)) {
            addIntent(origin, 'pure-deposit', intentStage, proxyDeposit(1));
        } else if (call.call === 'kill_pure') {
            const spawner = accountOf(argOf(call, 'spawner'));
            const current = proxyLists.get(origin);
            if (spawner && current) addIntent(spawner, 'refund', intentStage, current.depositRao);
            else unpriced();
        } else if (call.call === 'announce' && intentAnnounces) {
            const real = accountOf(argOf(call, 'real'));
            const hash = argOf(call, 'call_hash');
            if (real && hash?.kind === 'bytes') announce(origin, real, hash.hex, intentStage);
            else unpriced();
        } else if (
            ['remove_announcement', 'reject_announcement', 'proxy_announced'].includes(call.call)
        ) {
            const delegate =
                call.call === 'reject_announcement'
                    ? accountOf(argOf(call, 'delegate'))
                    : step.kind === 'proxy'
                      ? step.delegate
                      : origin;
            const real =
                call.call === 'reject_announcement' ? origin : accountOf(argOf(call, 'real'));
            const hash = argOf(call, 'call_hash');
            const callHash =
                hash?.kind === 'bytes'
                    ? hash.hex
                    : step.kind === 'proxy' && step.announced
                      ? step.inner.callHash
                      : undefined;
            if (!delegate || !real || !callHash) {
                unpriced();
                return;
            }
            const current = announcementLists.get(delegate);
            if (!current) {
                unpriced();
                return;
            }
            // proxy_announced removes matching mature entries only; remove/reject remove
            // every matching pair. A successful route has already proved the relation.
            const delay =
                step.kind === 'proxy'
                    ? snapshot.proxies
                          .get(real)
                          ?.relations.find(
                              entry =>
                                  entry.delegate === delegate &&
                                  (step.force === null || entry.proxyType === step.force)
                          )?.delay
                    : 0;
            if (delay === undefined) {
                unpriced();
                return;
            }
            const remaining = current.announcements.filter(
                entry =>
                    entry.real !== real ||
                    entry.callHash.toLowerCase() !== callHash.toLowerCase() ||
                    (call.call === 'proxy_announced' && snapshot.blockNumber - entry.height < delay)
            );
            if (remaining.length === current.announcements.length) {
                unpriced();
                return;
            }
            adjustAnnouncements(delegate, remaining, intentStage);
        }
    });
    // Display the stored deposit released by the final list, as before. It never enters
    // admission funding, including a temporary release between two positive reservations.
    for (const origin of proxyChanged) {
        addIntent(
            origin,
            'refund',
            intentStage,
            grows(snapshot.proxies.get(origin)!.depositRao, proxyLists.get(origin)!.depositRao)
        );
    }
    // Keep each stage/phase's existing net refund with the list adjustment that produced it.
    // A current announcement and a later intent can adjust the same delegate's list.
    for (const change of announcementChanged.values()) {
        add(
            change.account,
            'refund',
            change.stage,
            grows(change.before, change.after),
            change.phase
        );
    }
    addIntent(target, 'intent-spend', intentStage, input.intentSpendRao);
    for (const line of input.extraLines ?? []) add(line.account, line.kind, line.stage, line.rao);

    const byAccount = new Map<PublicKeyHex, AccountCost>();
    const paid = lines.filter(line => line.kind !== 'refund');
    // This narrow historical exception is only for an account whose entire share is a
    // newly made announcement. A removal's positive reserve delta never qualifies.
    const announcementOnly = (account: PublicKeyHex) =>
        collects && paid.every(line => line.account !== account || announcementMade.has(line));
    const warnings: CostWarning[] = [];
    for (const account of new Set(paid.map(line => line.account))) {
        const ownLines = paid.filter(line => line.account === account);
        const current = ownLines.filter(line => line.phase === 'current');
        const sum = (items: readonly CostLine[]) =>
            items.reduce((total, line) => total + line.rao, 0n);
        const balance = input.balances.get(account);
        if (!balance) {
            blocks.push({ kind: 'balance-unknown', account });
            continue;
        }
        const available = (items: readonly CostLine[]) =>
            items.some(line => line.kind.endsWith('-deposit'))
                ? reservableRao(balance, constants.existentialDeposit)
                : spendableRao(balance, constants.existentialDeposit);
        const need = sum(ownLines);
        const currentNeed = sum(current);
        const currentIntentSpend = sum(current.filter(line => line.kind === 'intent-spend'));
        const spendable = available(ownLines);
        const shortfall = atLeastZero(need - spendable);
        const currentShortfall = atLeastZero(currentNeed - available(current));
        byAccount.set(account, {
            need,
            currentNeed,
            currentIntentSpend,
            currentNonAmountNeed: currentNeed - currentIntentSpend,
            spendable,
            shortfall,
        });
        const exception = announcementOnly(account);
        const blockingShortfall = preparing ? currentShortfall : shortfall;
        if (blockingShortfall > 0n && !exception) {
            blocks.push({ kind: 'shortfall', account, rao: blockingShortfall });
        }
        if (!preparing && !exception) continue;
        // Attribute only the increase in the account's top-up estimate to each source.
        // Ordering current before future prevents a future reserve rule charging today's fee.
        const prefix = exception ? [] : [...current];
        let previousShortfall = exception ? 0n : currentShortfall;
        const warningLines = exception
            ? [...current, ...ownLines.filter(line => line.phase === 'future')]
            : ownLines.filter(line => line.phase === 'future');
        for (const source of warningLines) {
            prefix.push(source);
            const nextShortfall = atLeastZero(sum(prefix) - available(prefix));
            const rao = atLeastZero(nextShortfall - previousShortfall);
            previousShortfall = nextShortfall;
            if (rao > 0n)
                warnings.push({
                    kind: 'shortfall',
                    account,
                    rao,
                    source,
                    reason: source.phase === 'future' ? 'future' : 'multisig-announcement',
                });
        }
    }
    const targetBalance = input.balances.get(target);
    return {
        intentRunsNow,
        lines,
        byAccount,
        blocks,
        warnings,
        ...(targetBalance
            ? { targetSpendable: spendableRao(targetBalance, constants.existentialDeposit) }
            : {}),
    };
}

/** The first signature only opens or approves a multisig operation. */
export function routePreparesIntent(route: Pick<ResolvedRoute, 'stages'>): boolean {
    return ['open-multisig', 'open-step', 'approve-multisig'].includes(route.stages[0]?.kind);
}

const BATCHES = new Set(['batch', 'batch_all', 'force_batch']);

/** The intent's own calls: a batch's items in order, or the call itself. */
function batchItems(call: CallStructure): CallStructure[] {
    if (call.pallet !== 'Utility' || !BATCHES.has(call.call)) return [call];
    const calls = call.args.find(arg => arg.name === 'calls')?.value;
    if (calls?.kind !== 'list') return [call];
    return calls.items.flatMap(item => (item.kind === 'call' ? [item.call] : []));
}

/**
 * The first call of this name in a chain of wrapped calls, outermost first — through a wrapper's
 * `call` and the leaf-paid envelope's one item.
 */
function wrappedCall(call: CallStructure, pallet: string, name: string): CallStructure | null {
    let current: CallStructure | null = call;
    while (current) {
        if (current.pallet === pallet && current.call === name) return current;
        let inner: CallValue | undefined = current.args.find(arg => arg.name === 'call')?.value;
        if (current.pallet === 'Utility' && current.call === 'batch') {
            const calls: CallValue | undefined = current.args.find(
                arg => arg.name === 'calls'
            )?.value;
            inner = calls?.kind === 'list' && calls.items.length === 1 ? calls.items[0] : undefined;
        }
        current = inner?.kind === 'call' ? inner.call : null;
    }
    return null;
}
