/**
 * Who is in a validator list, and what each row says.
 *
 * Two lists, two questions. Root answers "where can TAO be staked": the 64 hotkeys
 * registered on netuid 0, because root stake earns only there — over a day, the basket
 * rate of every hotkey outside that set stood still. A subnet answers "who pays stakers
 * on it": the validators and childkey parents the APY feed reports, since a registered
 * validator that is missing from it paid nothing.
 *
 * Pure: no network, no React. The feeds fetch, the screens render, this decides.
 */
import type { MetagraphItem, ValidatorApyObservation, ValidatorIdentity } from '@/src/types/api';
import {
    orderValidatorChoices,
    TAO_APP_VALIDATOR,
    TAO_APP_VALIDATOR_LABEL,
    validatorDisplayName,
    type ValidatorChoice,
} from '@/src/lib/swap/validators';
import { truncateAddress } from '@/src/lib/address-format';
import { NO_FIGURE } from '@/src/lib/format-utils';
import { normalizeForMatch } from '@/src/lib/text-search';

/**
 * How far behind the freshest row of a subnet an observation may be and still be read as
 * current. Beyond a day the validator has missed every epoch since, and its last APY is a
 * memory, not a rate. Measured across all 126 subnets, nothing lands between 24 and 36
 * hours: rows are either of the last hours or days old.
 */
export const STALE_BEHIND_NEWEST_MS = 24 * 60 * 60 * 1000;

export interface RootValidator {
    readonly hotkey: string;
    /** The identity's name, or the one the APY row carries; '' when the validator set none. */
    readonly name: string;
    /** The logo the validator set on chain; '' when it set none. */
    readonly logoUrl: string;
    /** TAO staked on the validator on Root. */
    readonly stakeTao: number;
    /** Percent a year, or null when this run of the backend's job did not compute one. */
    readonly apy: number | null;
    /** TAO the validator pays its root stakers per day, or null with no current row. */
    readonly dividendsPerDay: number | null;
}

/**
 * Timestamps arrive without a zone (`2026-09-27T09:07:26`), which a phone would read as
 * its own. Read as UTC, so a device on summer time cannot move an observation an hour.
 */
function observedAt(timestamp: string): number {
    const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(timestamp);
    return Date.parse(hasZone ? timestamp : `${timestamp}Z`);
}

/**
 * The rows of the most recent run, for Root.
 *
 * The job that computes root APY stamps every row of a run with one time, so "the latest
 * run" is exactly the newest timestamp. A hotkey it skipped this time — its rate stopped
 * growing, or its stake fell under the job's floor — keeps an older row in the feed, and
 * that row is not a current APY: on 27.09 one validator's latest row was two days old.
 */
export function latestRunRows(
    rows: readonly ValidatorApyObservation[]
): readonly ValidatorApyObservation[] {
    if (rows.length === 0) return [];
    // Fixed-width ISO strings order as their instants do, so no parsing is needed here.
    const newest = rows.reduce((max, row) => (row.timestamp > max ? row.timestamp : max), '');
    return rows.filter(row => row.timestamp === newest);
}

/**
 * The rows of a subnet that still describe a current rate.
 *
 * Measured against the freshest row of that subnet rather than the clock: subnets run
 * epochs at their own pace, and one that steps once a day would otherwise lose every
 * validator each evening.
 */
export function currentObservations(
    rows: readonly ValidatorApyObservation[]
): readonly ValidatorApyObservation[] {
    if (rows.length === 0) return [];
    // A stamp that cannot be read is skipped rather than folded in: `Math.max` with a NaN
    // is NaN, which would make one unreadable row switch the whole rule off.
    const newest = rows.reduce((max, row) => {
        const at = observedAt(row.timestamp);
        return Number.isNaN(at) ? max : Math.max(max, at);
    }, -Infinity);
    if (!Number.isFinite(newest)) return [...rows];
    return rows.filter(row => {
        const at = observedAt(row.timestamp);
        return Number.isNaN(at) || newest - at <= STALE_BEHIND_NEWEST_MS;
    });
}

/**
 * The name the APY row carries, or '' when it carries none.
 *
 * The backend falls back to the hotkey when a validator has no identity, so a name equal
 * to the address is the absence of a name, not a name that looks like one.
 */
export function apyRowName(row: ValidatorApyObservation | undefined): string {
    if (!row) return '';
    return row.validator_name === row.hotkey ? '' : row.validator_name;
}

const byHotkey = <T extends { hotkey: string }>(rows: readonly T[]): Map<string, T> =>
    new Map(rows.map(row => [row.hotkey, row]));

/**
 * The Root list: who is registered on Root, what they hold there, and what they pay.
 *
 * Membership and stake come from the metagraph alone — one definition of the figure, the
 * chain's own `TotalHotkeyAlpha(hotkey, 0)`. The APY rows are read only for the rate and
 * the dividends; their own stake figure excludes the fund's root slot, and mixing the two
 * would put two different numbers in one sortable column.
 */
export function buildRootValidators(
    metagraph: readonly MetagraphItem[],
    apyRows: readonly ValidatorApyObservation[],
    identities: readonly ValidatorIdentity[]
): RootValidator[] {
    const apyByHotkey = byHotkey(latestRunRows(apyRows));
    const identityByHotkey = byHotkey(identities);

    const validators = new Map<string, RootValidator>();
    for (const row of metagraph) {
        if (validators.has(row.hotkey)) continue;
        const apy = apyByHotkey.get(row.hotkey);
        const identity = identityByHotkey.get(row.hotkey);
        validators.set(row.hotkey, {
            hotkey: row.hotkey,
            name: identity?.name || apyRowName(apy),
            logoUrl: identity?.image ?? '',
            stakeTao: row.alpha_stake,
            apy: apy?.alpha_apy ?? null,
            dividendsPerDay: apy?.alpha_dividends_per_hotkey ?? null,
        });
    }
    return [...validators.values()];
}

export interface SubnetValidator {
    readonly hotkey: string;
    /** The identity's name, or the one the APY row carries; '' when the validator set none. */
    readonly name: string;
    /** The logo the validator set on chain; '' when it set none. */
    readonly logoUrl: string;
    /** Percent a year, or null when this run of the backend's job did not compute one. */
    readonly apy: number | null;
    /**
     * Alpha staked on the validator on this subnet: `nominated_stake`, the same quantity
     * the chain answers `TotalHotkeyAlpha` with.
     */
    readonly stake: number;
}

/**
 * A subnet's list: everyone the subnet currently pays, largest stake first (the hotkey
 * settles a tie, so the order never shuffles between two reads of the same figures).
 */
export function buildSubnetValidators(
    apyRows: readonly ValidatorApyObservation[],
    identities: readonly ValidatorIdentity[]
): SubnetValidator[] {
    const identityByHotkey = byHotkey(identities);

    const validators = new Map<string, SubnetValidator>();
    for (const row of currentObservations(apyRows)) {
        if (validators.has(row.hotkey)) continue;
        const identity = identityByHotkey.get(row.hotkey);
        validators.set(row.hotkey, {
            hotkey: row.hotkey,
            name: identity?.name || apyRowName(row),
            logoUrl: identity?.image ?? '',
            apy: row.alpha_apy ?? null,
            stake: row.nominated_stake,
        });
    }
    return [...validators.values()].sort(
        (a, b) => b.stake - a.stake || (a.hotkey < b.hotkey ? -1 : a.hotkey > b.hotkey ? 1 : 0)
    );
}

/**
 * The validators a swap can stake to on one subnet: the subnet's list, plus TAO.app, which
 * the form recommends whether or not the subnet pays it.
 */
export function buildSubnetValidatorChoices(
    apyRows: readonly ValidatorApyObservation[],
    identities: readonly ValidatorIdentity[],
    /** The recommended validator (`recommendedValidatorFor`); null on another chain. */
    recommendedHotkey: string | null
): ValidatorChoice[] {
    return orderValidatorChoices(
        buildSubnetValidators(apyRows, identities).map(validator => ({
            hotkey: validator.hotkey,
            name: validator.name,
            totalStake: validator.stake,
        })),
        recommendedHotkey
    );
}

/**
 * What a row calls a validator, and whether that is a name at all.
 *
 * TAO.app answers to the label the app gives it everywhere, so it is searchable by the
 * word people see. A validator with no name is its address — and a row that leads with an
 * address must not repeat it underneath, which is what `named` tells the row.
 */
export function validatorRowLabel(hotkey: string, name: string): { label: string; named: boolean } {
    const named = validatorDisplayName(hotkey, name);
    return { label: named || truncateAddress(hotkey), named: named !== '' };
}

/** What a list's APY column says: the rate, or the dash for a rate that was not computed. */
export function validatorApyText(apy: number | null): string {
    return apy !== null ? `${apy.toFixed(2)}%` : NO_FIGURE;
}

/** The figure columns' natural widths, in points at fontScale 1. */
const APY_COLUMN_WIDTH = 84;
const STAKE_COLUMN_WIDTH = 100;

/**
 * The APY and stake columns of a validator row, sized for the window and the font. The
 * figures grow with the font only while the name keeps a readable strip: the budget leaves
 * the logo slot and two touch targets of name before the columns, and each column keeps a
 * touch target of its own — past the budget the fitted figures shrink instead of pushing
 * the name out.
 */
export function validatorColumnWidths(input: {
    windowWidth: number;
    fontScale: number;
    /** The page gutter, applied on both sides. */
    screenPadding: number;
    /** The logo slot plus its gap before the name. */
    markSlot: number;
    /** One touch target: each column's floor; twice it, the name's strip. */
    touchTarget: number;
}): { apy: number; stake: number } {
    const budget =
        input.windowWidth - input.screenPadding * 2 - input.markSlot - input.touchTarget * 2;
    const apy = Math.max(
        input.touchTarget,
        Math.min(Math.round(APY_COLUMN_WIDTH * input.fontScale), Math.round(budget / 2))
    );
    const stake = Math.max(
        input.touchTarget,
        Math.min(Math.round(STAKE_COLUMN_WIDTH * input.fontScale), budget - apy)
    );
    return { apy, stake };
}

/** A validator as a list shows it: its label, whether that is a name, and its figures. */
export interface ValidatorListRow {
    readonly hotkey: string;
    /** What the row is called: a name, or the address when the validator set none. */
    readonly name: string;
    /** False when `name` is the address, so the row does not print it twice. */
    readonly named: boolean;
    readonly logoUrl: string;
    readonly apy: number | null;
    /** What is staked on the validator where the list is about: TAO on Root, alpha on a subnet. */
    readonly stake: number;
}

/** Root's list and a subnet's list, as rows: each labelled the way `validatorRowLabel` says. */
export function validatorListRows(
    validators: readonly {
        hotkey: string;
        name: string;
        logoUrl: string;
        apy: number | null;
        stake: number;
    }[]
): ValidatorListRow[] {
    return validators.map(validator => {
        const { label, named } = validatorRowLabel(validator.hotkey, validator.name);
        return {
            hotkey: validator.hotkey,
            name: label,
            named,
            logoUrl: validator.logoUrl,
            apy: validator.apy,
            stake: validator.stake,
        };
    });
}

export type ValidatorSortKey = 'name' | 'apy' | 'stake';

export interface ValidatorSort {
    readonly key: ValidatorSortKey;
    readonly direction: 'asc' | 'desc';
}

/** Largest stake first: who holds the most is what a validator list is first asked. */
export const DEFAULT_VALIDATOR_SORT: ValidatorSort = { key: 'stake', direction: 'desc' };

/**
 * A tap on a column title: the same column turns around; another starts where it reads
 * best — names from A, figures from the largest.
 */
export function nextValidatorSort(current: ValidatorSort, key: ValidatorSortKey): ValidatorSort {
    if (key === current.key) {
        return { key, direction: current.direction === 'desc' ? 'asc' : 'desc' };
    }
    return { key, direction: key === 'name' ? 'asc' : 'desc' };
}

/**
 * Rows in the chosen order. A rate that was not computed counts as the lowest, as a missing
 * figure does in the subnets table; equal figures fall back to the hotkey, so two reads of
 * the same list never shuffle.
 */
export function sortValidatorRows(
    rows: readonly ValidatorListRow[],
    sort: ValidatorSort
): ValidatorListRow[] {
    const factor = sort.direction === 'asc' ? 1 : -1;
    const byHotkey = (a: ValidatorListRow, b: ValidatorListRow) =>
        a.hotkey < b.hotkey ? -1 : a.hotkey > b.hotkey ? 1 : 0;
    return [...rows].sort((a, b) => {
        if (sort.key === 'name') {
            return factor * a.name.localeCompare(b.name) || byHotkey(a, b);
        }
        const aValue = sort.key === 'apy' ? (a.apy ?? -Infinity) : a.stake;
        const bValue = sort.key === 'apy' ? (b.apy ?? -Infinity) : b.stake;
        return factor * (aValue === bValue ? 0 : aValue - bValue) || byHotkey(a, b);
    });
}

/** The Root list as swap choices: the same 64 validators, ordered as the picker wants. */
export function rootValidatorChoices(
    validators: readonly RootValidator[],
    /** The recommended validator (`recommendedValidatorFor`); null on another chain. */
    recommendedHotkey: string | null
): ValidatorChoice[] {
    // The form lands Root stake on the recommended validator by default, so the list names
    // it; with none, only Root's own members are listed.
    return orderValidatorChoices(
        validators.map(validator => ({
            hotkey: validator.hotkey,
            name: validator.name,
            totalStake: validator.stakeTao,
        })),
        recommendedHotkey
    );
}

/**
 * The validator a typed name means: TAOApp by our own label, anyone else by the name the
 * directory gives it — exactly, in any case, marks folded. A validator runs many hotkeys under one name, so
 * when several answer, the one registered on Root is it (its page is Root's); when that still
 * leaves more than one, or none, nobody is. An entry that merely calls itself TAOApp is never
 * taken for it.
 */
export function findValidatorByName(
    identities: readonly ValidatorIdentity[],
    typed: string,
    /** The hotkeys registered on Root. */
    rootHotkeys: ReadonlySet<string>
): { hotkey: string; name: string } | null {
    const wanted = normalizeForMatch(typed);
    if (wanted === '') return null;
    if (wanted === normalizeForMatch(TAO_APP_VALIDATOR_LABEL)) {
        return { hotkey: TAO_APP_VALIDATOR, name: TAO_APP_VALIDATOR_LABEL };
    }
    const hotkeys = new Set<string>();
    let name = '';
    for (const identity of identities) {
        const shown = validatorDisplayName(identity.hotkey, identity.name);
        if (identity.hotkey === TAO_APP_VALIDATOR) continue;
        if (normalizeForMatch(shown) !== wanted) continue;
        hotkeys.add(identity.hotkey);
        name = shown;
    }
    const onRoot = [...hotkeys].filter(hotkey => rootHotkeys.has(hotkey));
    const hotkey = hotkeys.size === 1 ? [...hotkeys][0] : onRoot.length === 1 ? onRoot[0] : null;
    return hotkey === null ? null : { hotkey, name };
}

/**
 * A validator by its hotkey, when the app knows it as one: TAOApp, a hotkey with a name in the
 * directory, or one registered on Root. Anything else — a wallet's address, a key nobody
 * validates with — is not a validator to open.
 */
export function knownValidator(
    identities: readonly ValidatorIdentity[],
    rootHotkeys: ReadonlySet<string>,
    hotkey: string
): { hotkey: string; name?: string } | null {
    if (hotkey === TAO_APP_VALIDATOR) return { hotkey, name: TAO_APP_VALIDATOR_LABEL };
    const identity = identities.find(entry => entry.hotkey === hotkey);
    const name = identity ? validatorDisplayName(hotkey, identity.name) : '';
    if (name !== '') return { hotkey, name };
    return identity || rootHotkeys.has(hotkey) ? { hotkey } : null;
}
