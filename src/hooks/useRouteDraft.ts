/**
 * The route chooser's draft: what the person has picked in this opening, before the primary
 * button hands it to the host. Nothing here reaches the host or the store; every opening starts
 * again from the seed (the host's pick, the default that signs, nothing picked). The words and
 * decisions come from the view model (`route-chooser.ts`); this only holds the state.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { publicKeyOf, type PublicKeyHex } from '@/src/lib/proxy-relations';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import type { StoredWallet } from '@/src/types/wallet';
import {
    completedChain,
    draftResult,
    listRows,
    matchesDefault,
    partialCaption,
    pickAt,
    primaryAction,
    prefixToKeep,
    routeOutcome,
    routeSteps,
    seedPrefix,
    stepPage,
    toggleAtOpen,
    toggleShownFor,
    type ChooserHost,
    type ChooserInput,
    type ChooserOption,
    type DraftResult,
    type PrimaryAction,
    type RouteListRow,
    type RouteListView,
    type RouteOutcome,
    type RouteStep,
    type StepPage,
} from '@/src/lib/route-chooser';
import type { FoldNode } from '@/src/lib/route-fold';
import type { RouteHop, RoutePreference } from '@/src/lib/route-preferences';
import type { ResolvedRoute } from '@/src/lib/route-resolver';

export type ChooserFace = 'steps' | 'list';

export interface RouteDraftInput {
    readonly host: ChooserHost;
    /** Null while the routes are read: the draft is empty and nothing can be used. */
    readonly fold: FoldNode | null;
    readonly routes: readonly ResolvedRoute[];
    /** The account's default as the store holds it; null when it has none. */
    readonly stored: RoutePreference | null;
    /** Where the sheet opens: the host's own pick, else what it would sign with now. */
    readonly chosen: readonly RouteHop[] | null;
    /** The host's own pick from this sheet, the prefix behind it; null when it has none. */
    readonly picked: readonly RouteHop[] | null;
    /** The route a held repeat keeps to, while it is held. */
    readonly repeat?: readonly RouteHop[] | null;
    /** The host signs with the account's own key unless told otherwise (a site's key account). */
    readonly ownKey?: boolean;
    /** Levels the host fixed (Pending's "As X"): walked, never picked here. */
    readonly floor?: number;
    readonly refuse?: ChooserInput['refuse'];
    readonly admit?: ChooserInput['admit'];
    readonly verb?: string;
    readonly labelOf: (account: PublicKeyHex) => string;
    readonly thresholdOf: ChooserInput['thresholdOf'];
    readonly accountKindOf?: ChooserInput['accountKindOf'];
    /** A new value starts a new opening: the draft goes back to its seed. */
    readonly openToken: unknown;
    /** The sheet is open: shut, nothing is rebuilt and its last view is held. */
    readonly open: boolean;
    /** The routes could not be read (Account details): a kept default can still be removed. */
    readonly readFailed?: boolean;
}

/** What the host is handed when the primary is pressed. */
export type RouteDraftResult = DraftResult;

export interface RouteDraft {
    /** The routes were read: there is something to draw. */
    readonly ready: boolean;
    readonly face: ChooserFace;
    readonly steps: readonly RouteStep[];
    readonly page: StepPage | null;
    readonly list: RouteListView;
    readonly route: ResolvedRoute | null;
    /** Signing, picked part of the way: a key is still to be picked below. */
    readonly incomplete: boolean;
    readonly outcome: RouteOutcome | null;
    readonly toggleShown: boolean;
    readonly toggle: boolean;
    readonly caption: string | null;
    readonly primary: PrimaryAction;
    /** The open list row, one at a time. */
    readonly openRow: string | null;
    readonly unavailableOpen: boolean;
    readonly hasStored: boolean;
    readonly pick: (level: number, option: ChooserOption, typeIndex?: number) => void;
    readonly pickRow: (row: RouteListRow) => void;
    readonly showLevel: (level: number) => void;
    readonly setFace: (face: ChooserFace) => void;
    readonly toggleRow: (key: string) => void;
    readonly toggleUnavailable: () => void;
    readonly setToggle: (value: boolean) => void;
    /** Up one level of the steps; false when there is none to go up to. */
    readonly back: () => boolean;
    readonly result: () => RouteDraftResult | null;
}

/** The tree a draft stands on while there is none yet: no edges, nothing to pick. */
const NO_FOLD: FoldNode = { account: '', signsAtOnce: false, signsAlone: false, edges: [] };
const NO_LIST: RouteListView = { available: [], unavailable: [], openUnavailable: false };

export function useRouteDraft(input: RouteDraftInput): RouteDraft {
    // Shut, the sheet still shows its last view through the closing slide: what it was built
    // from is held, and nothing is rebuilt until it opens again.
    const held = useRef(input);
    if (input.open) held.current = input;
    const source = held.current;
    const chooser: ChooserInput = useMemo(
        () => ({
            fold: source.fold ?? NO_FOLD,
            routes: source.routes,
            labelOf: source.labelOf,
            thresholdOf: source.thresholdOf,
            ...(source.refuse ? { refuse: source.refuse } : {}),
            ...(source.admit ? { admit: source.admit } : {}),
            ...(source.verb ? { verb: source.verb } : {}),
            ...(source.accountKindOf ? { accountKindOf: source.accountKindOf } : {}),
            // Signing takes only a path picked whole; Account details keeps a default's steps.
            ...(source.host === 'signing' ? { exact: true } : {}),
        }),
        [
            source.fold,
            source.routes,
            source.labelOf,
            source.thresholdOf,
            source.refuse,
            source.admit,
            source.verb,
            source.accountKindOf,
            source.host,
        ]
    );
    const floor = input.floor ?? 0;
    const seed = () =>
        seedPrefix({
            routes: input.routes,
            chosen: input.chosen,
            stored: input.stored,
            ...(input.repeat !== undefined ? { repeat: input.repeat } : {}),
            ...(input.ownKey ? { ownKey: true } : {}),
            ...(input.refuse ? { refuse: input.refuse } : {}),
            ...(input.admit ? { admit: input.admit } : {}),
        });
    const [prefix, setPrefix] = useState<readonly RouteHop[]>(seed);
    const [level, setLevel] = useState<number | null>(null);
    const [face, setFace] = useState<ChooserFace>('steps');
    const [openRow, setOpenRow] = useState<string | null>(null);
    const [unavailableOpen, setUnavailableOpen] = useState(false);
    const [touched, setTouched] = useState<boolean | null>(null);

    // Every opening starts from its seed, on the first level with a choice.
    useEffect(() => {
        setPrefix(seed());
        setLevel(null);
        // Nothing signs at all: the list, where every route says why.
        setFace(
            input.fold !== null &&
                completedChain(input.routes, [], input.refuse, input.admit) === null
                ? 'list'
                : 'steps'
        );
        setOpenRow(null);
        setUnavailableOpen(false);
        setTouched(null);
        // The seed is read once per opening — and once more when its routes arrive — from what
        // the host holds then.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [input.openToken, input.fold !== null]);

    // Nothing is built before the routes are read: an empty draft names no account at all.
    const ready = source.fold !== null;
    const view = useMemo(() => {
        const steps = ready ? routeSteps(chooser, prefix, floor) : [];
        const at = completedChain(
            source.routes,
            prefix,
            source.refuse,
            source.admit,
            chooser.exact
        );
        const route = at !== null ? source.routes[at] : null;
        // Picked part of the way: the rest is still the person's to pick.
        const best =
            route === null
                ? completedChain(source.routes, prefix, source.refuse, source.admit)
                : null;
        const incomplete = best !== null;
        // The default's pill stands on the chain it signs by here, as in the list.
        const defaultRoute =
            source.stored === null
                ? null
                : (source.routes.find(
                      candidate =>
                          (candidate.block === null || source.admit?.(candidate) === true) &&
                          (!source.refuse || source.refuse(candidate) === null) &&
                          matchesDefault(candidate, source.stored)
                  ) ?? null);
        const page = ready ? stepPage(steps, level, source.labelOf, { floor, defaultRoute }) : null;
        const list = ready ? listRows(chooser, prefix, { floor, stored: source.stored }) : NO_LIST;
        const outcome =
            ready && route ? routeOutcome(route, source.thresholdOf, source.labelOf) : null;
        // The toggle stands while the path is picked part of the way: the foot does not move.
        const toggleShown = toggleShownFor(route ?? (best !== null ? source.routes[best] : null));
        const matches = matchesDefault(route, source.stored);
        // Account details is about the default itself: the toggle stands on until switched off.
        const toggle =
            touched ?? (source.host === 'account' ? true : toggleAtOpen(route, source.stored));
        const keptPrefix = route ? prefixToKeep(prefix, route) : [];
        const caption = toggle
            ? partialCaption(
                  matches && source.stored ? source.stored.prefix : keptPrefix,
                  route,
                  source.labelOf
              )
            : null;
        // Account details with nothing to save: no route signs, or none was read.
        const nothingToSave =
            source.host === 'account' &&
            (source.readFailed === true ||
                (ready && completedChain(source.routes, [], source.refuse, source.admit) === null));
        const primary = primaryAction({
            host: source.host,
            signable: route !== null,
            toggleShown,
            toggle,
            matches,
            hasStored: source.stored !== null,
            nothingToSave,
        });
        return {
            steps,
            route,
            incomplete,
            page,
            list,
            outcome,
            toggleShown,
            toggle,
            caption,
            primary,
            defaultLive: defaultRoute !== null,
        };
    }, [
        ready,
        chooser,
        source.routes,
        source.refuse,
        source.admit,
        source.stored,
        source.labelOf,
        source.thresholdOf,
        source.host,
        source.readFailed,
        prefix,
        level,
        floor,
        touched,
    ]);
    const {
        steps,
        route,
        incomplete,
        page,
        list,
        outcome,
        toggleShown,
        toggle,
        caption,
        primary,
        defaultLive,
    } = view;

    const pick = useCallback(
        (at: number, option: ChooserOption, typeIndex?: number) => {
            const next = pickAt(steps, at, option, typeIndex);
            if (next === null) return;
            setPrefix(next);
            setLevel(at);
            // In Account details a pick is the default being chosen.
            if (input.host === 'account') setTouched(true);
        },
        [steps, input.host]
    );

    const pickRow = useCallback(
        (row: RouteListRow) => {
            if (row.at === null || row.reason !== null || row.selected) return;
            setPrefix(row.hops);
            setLevel(null);
            if (input.host === 'account') setTouched(true);
        },
        [input.host]
    );

    // What the host signs with now without a word from this sheet: its own pick, the repeat it
    // holds, else the own key (a site's key account) or the default where it signs this call.
    // Where the sheet opens is not it: a host that has picked nothing opens on its best route.
    const current =
        source.picked ??
        source.repeat ??
        (source.ownKey ? [] : defaultLive && source.stored ? source.stored.prefix : null);
    const result = useCallback(
        (): RouteDraftResult | null => draftResult({ route, primary, prefix, current, toggle }),
        [route, primary, prefix, current, toggle]
    );

    const showLevel = useCallback((next: number) => {
        setLevel(next);
        setUnavailableOpen(false);
    }, []);
    const back = useCallback((): boolean => {
        if (face !== 'steps' || !page) return false;
        const top = page.crumbs[0]?.level ?? page.level;
        if (page.level <= top) return false;
        showLevel(page.level - 1);
        return true;
    }, [face, page, showLevel]);

    return {
        ready,
        face,
        steps,
        page,
        list,
        route,
        incomplete,
        outcome,
        toggleShown,
        toggle,
        caption,
        primary,
        openRow,
        unavailableOpen: unavailableOpen || (face === 'list' ? list.openUnavailable : false),
        hasStored: source.stored !== null,
        pick,
        pickRow,
        showLevel,
        back,
        setFace: next => {
            setFace(next);
            setUnavailableOpen(false);
        },
        toggleRow: key => setOpenRow(current => (current === key ? null : key)),
        toggleUnavailable: () => setUnavailableOpen(current => !current),
        setToggle: value => setTouched(value),
        result,
    };
}

/** An account's row on this phone by its key, for the chooser's badges; null when none. */
export function walletByKey(
    wallets: readonly StoredWallet[]
): (account: PublicKeyHex) => StoredWallet | null {
    return account =>
        wallets.find(wallet => {
            try {
                return publicKeyOf(wallet.address) === publicKeyOf(account);
            } catch {
                return false;
            }
        }) ?? null;
}

/** A multisig's threshold and signatory count, from its definition on this phone. */
export function thresholdByKey(
    wallets: readonly StoredWallet[]
): (multisig: string) => { readonly threshold: number; readonly of: number } | null {
    const rowOf = walletByKey(wallets);
    return multisig => {
        const row = rowOf(multisig);
        const descriptor = row ? signerDescriptorOf(row) : null;
        return descriptor?.kind === 'multisig'
            ? { threshold: descriptor.threshold, of: descriptor.signatories.length }
            : null;
    };
}

/** The three lookups a route view resolves accounts with, rebuilt only when the wallets change. */
export function useRouteLookups(wallets: readonly StoredWallet[]): {
    thresholdOf: ReturnType<typeof thresholdByKey>;
    accountKindOf: ReturnType<typeof accountKindByKey>;
    walletOf: ReturnType<typeof walletByKey>;
} {
    return useMemo(
        () => ({
            thresholdOf: thresholdByKey(wallets),
            accountKindOf: accountKindByKey(wallets),
            walletOf: walletByKey(wallets),
        }),
        [wallets]
    );
}

/** What an account is on this phone, for the chooser's kind order. */
export function accountKindByKey(
    wallets: readonly StoredWallet[]
): (account: PublicKeyHex) => 'multisig' | 'pure' | 'account' {
    const rowOf = walletByKey(wallets);
    return account => {
        const row = rowOf(account);
        const descriptor = row ? signerDescriptorOf(row) : null;
        if (descriptor?.kind === 'multisig') return 'multisig';
        if (descriptor?.kind === 'pure_proxy') return 'pure';
        return 'account';
    };
}
