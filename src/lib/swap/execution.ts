/**
 * What a swap does with the stake and how it travels, built once for the live sheet and
 * the frozen review so the two can never name a validator one way before signing and
 * another after. Pure data — the cards that render it live in the component layer.
 */
import type { PreparedStakingStatus } from '../staking-executor';
import { truncateAddress } from '../address-format';
import { describeMevMode, type SwapMevMode } from './mev-mode';
import { validatorDisplayName } from './validators';

/** A validator as the sheet draws it: its name, and the hotkey its mark and copy are of. */
export interface SwapValidator {
    hotkey: string;
    name: string;
}

export interface SwapExecutionEntry extends SwapValidator {
    /** What this position gives, in the source token's rao; the sheet says it in τ. */
    amountRao: bigint;
}

export type SwapExecutionSource =
    | ({ kind: 'single' } & SwapValidator)
    | { kind: 'multi'; count: number; entries: SwapExecutionEntry[] }
    | null;

export interface SwapExecution {
    /** Where the stake leaves: one validator, several, or nowhere (a buy from free TAO). */
    source: SwapExecutionSource;
    /** Where the stake lands, or null when the trade ends in free TAO. */
    dest: SwapValidator | null;
    allowPartial: boolean;
    /** MEV Shield in words, naming the account that carries the trade. */
    mevShield: string;
}

/** A validator's one name: its network identity, else its shortened hotkey. */
export function validatorNameOr(hotkey: string, identity: string | undefined): string {
    return validatorDisplayName(hotkey, identity?.trim() || truncateAddress(hotkey));
}

/** The same name, read from a map of identities by hotkey. */
export function resolveValidatorName(hotkey: string, names: Map<string, string>): string {
    return validatorNameOr(hotkey, names.get(hotkey));
}

export function buildSwapExecution(input: {
    batchEntries: readonly { hotkey: string; amountRao: bigint }[];
    destHotkey: string;
    allowPartial: boolean;
    mevMode: SwapMevMode;
    relayAccountName: string | null;
    names: Map<string, string>;
}): SwapExecution {
    const { batchEntries, destHotkey, allowPartial, mevMode, relayAccountName, names } = input;
    const validator = (hotkey: string): SwapValidator => ({
        hotkey,
        name: resolveValidatorName(hotkey, names),
    });

    let source: SwapExecutionSource = null;
    if (batchEntries.length > 1) {
        source = {
            kind: 'multi',
            count: batchEntries.length,
            entries: batchEntries.map(entry => ({
                ...validator(entry.hotkey),
                amountRao: entry.amountRao,
            })),
        };
    } else if (batchEntries.length === 1) {
        source = { kind: 'single', ...validator(batchEntries[0].hotkey) };
    }

    return {
        source,
        dest: destHotkey !== '' ? validator(destHotkey) : null,
        allowPartial,
        mevShield:
            mevMode === 'personal' && relayAccountName !== null
                ? `On · via ${relayAccountName}`
                : describeMevMode(mevMode),
    };
}

/**
 * How a swap reaches the chain, as far as its steps go: signed here and wrapped here
 * (direct, or a relay account of the user's), carried by the relay, or sent in the clear.
 */
export type SwapDelivery = 'shielded' | 'relay' | 'plain';

export function swapDeliveryFor(mode: SwapMevMode): SwapDelivery {
    if (mode === 'external') return 'relay';
    return mode === 'off' ? 'plain' : 'shielded';
}

/** The steps each delivery walks, in order — the ones the executor reports. */
const SWAP_STEPS: Record<SwapDelivery, readonly PreparedStakingStatus[]> = {
    shielded: [
        'signing',
        'relay_encrypting',
        'signing_wrapper',
        'submitting',
        'accepted',
        'verifying',
    ],
    relay: ['signing', 'relay_encrypting', 'relay_submitting', 'verifying'],
    plain: ['signing', 'submitting', 'accepted'],
};

/**
 * How far along a step is, 0 to 1. The last step is not the end — the chain's answer is,
 * and the slider says that one itself — so no step fills the line.
 */
export function swapStepProgress(
    delivery: SwapDelivery,
    step: PreparedStakingStatus | undefined
): number | undefined {
    const steps = SWAP_STEPS[delivery];
    const index = step === undefined ? -1 : steps.indexOf(step);
    return index < 0 ? undefined : (index + 1) / (steps.length + 1);
}
