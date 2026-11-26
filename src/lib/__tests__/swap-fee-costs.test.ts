import { buildSwapExecution, swapDeliveryFor, swapStepProgress } from '../swap/execution';
import { TAO_APP_VALIDATOR } from '../swap/validators';
import { routedFeeTotalRao, swapCostRows } from '../swap/fee-costs';

describe('buildSwapExecution', () => {
    const SOURCE = '5SourceValidatorHotkeyAddressXXXXXXXXXXXXXXXXXX';
    const names = new Map<string, string>([[SOURCE, 'Foundation']]);
    const base = {
        batchEntries: [{ hotkey: SOURCE, amountRao: 5_000_000_000n }],
        destHotkey: TAO_APP_VALIDATOR,
        allowPartial: false,
        relayAccountName: null,
        names,
    };

    it('names a single source and the destination from the identity map, with their hotkeys', () => {
        const exec = buildSwapExecution({ ...base, mevMode: 'external' });
        expect(exec.source).toEqual({ kind: 'single', hotkey: SOURCE, name: 'Foundation' });
        expect(exec.dest).toEqual({ hotkey: TAO_APP_VALIDATOR, name: 'TAOApp' });
        expect(exec.mevShield).toBe('On · TAOApp relay');
    });

    it('lists every validator with its amount when several fund the sale', () => {
        const exec = buildSwapExecution({
            ...base,
            batchEntries: [
                { hotkey: SOURCE, amountRao: 1_200_000_000n },
                { hotkey: 'b', amountRao: 800_000_000n },
            ],
            mevMode: 'off',
        });
        expect(exec.source).toEqual({
            kind: 'multi',
            count: 2,
            entries: [
                { hotkey: SOURCE, name: 'Foundation', amountRao: 1_200_000_000n },
                { hotkey: 'b', name: 'b', amountRao: 800_000_000n },
            ],
        });
        expect(exec.mevShield).toBe('Off');
    });

    it('has no source on a buy from free TAO and no destination on a sell to it', () => {
        const buy = buildSwapExecution({ ...base, batchEntries: [], mevMode: 'off' });
        expect(buy.source).toBeNull();
        const sell = buildSwapExecution({ ...base, destHotkey: '', mevMode: 'off' });
        expect(sell.dest).toBeNull();
    });

    it('names the relay account that actually carries it', () => {
        expect(
            buildSwapExecution({ ...base, mevMode: 'personal', relayAccountName: 'Savings' })
                .mevShield
        ).toBe('On · via Savings');
        expect(buildSwapExecution({ ...base, mevMode: 'direct' }).mevShield).toBe('On · direct');
    });
});

describe('swapCostRows', () => {
    const components = [
        { kind: 'network' as const, amountRao: 500_000_000n, payer: 'trader' as const },
    ];
    const names = { trader: 'Trading', relayAccount: null };

    it('states each fee in τ alone, whatever unit the app reads in', () => {
        expect(swapCostRows(components, names)[0]?.value).toBe('0.5 τ');
    });
});

describe('the steps a swap walks until the chain answers', () => {
    it('fills a little more with every step, and never the whole line before the answer', () => {
        const shielded = [
            'signing',
            'relay_encrypting',
            'signing_wrapper',
            'submitting',
            'accepted',
            'verifying',
        ] as const;
        const fractions = shielded.map(step => swapStepProgress('shielded', step)!);
        expect(fractions).toEqual([...fractions].sort((a, b) => a - b));
        expect(new Set(fractions).size).toBe(shielded.length);
        expect(Math.max(...fractions)).toBeLessThan(1);
    });

    it('knows each route by how the swap travels', () => {
        expect(swapDeliveryFor('direct')).toBe('shielded');
        expect(swapDeliveryFor('personal')).toBe('shielded');
        expect(swapDeliveryFor('external')).toBe('relay');
        expect(swapDeliveryFor('off')).toBe('plain');
        // The relay carries the envelope: there is no wrapper to sign here.
        expect(swapStepProgress('relay', 'signing_wrapper')).toBeUndefined();
    });
});

describe('the fees of a swap signed through a route', () => {
    const LEAF = `0x${'22'.repeat(32)}` as const;
    const REAL = `0x${'11'.repeat(32)}` as const;
    const lines = [
        {
            account: REAL,
            kind: 'fee' as const,
            id: 'fixture',
            phase: 'current' as const,
            stage: 0,
            rao: 1_000_000n,
        },
        {
            account: LEAF,
            kind: 'envelope-fee' as const,
            id: 'fixture',
            phase: 'current' as const,
            stage: 0,
            rao: 400_000n,
        },
        {
            account: LEAF,
            kind: 'multisig-deposit' as const,
            id: 'fixture',
            phase: 'current' as const,
            stage: 0,
            rao: 5_000_000n,
        },
        {
            account: REAL,
            kind: 'intent-spend' as const,
            id: 'fixture',
            phase: 'current' as const,
            stage: 0,
            rao: 9_000_000_000n,
        },
    ];

    it('adds up its fees alone: never a deposit or the amount', () => {
        expect(routedFeeTotalRao(lines)).toBe(1_400_000n);
    });
});
