import {
    describeMevSelection,
    describeRelaySelection,
    resolveRelaySelection,
} from '../swap/mev-selection';

const accounts = [
    { id: 'w1', label: 'Savings', canSign: true },
    { id: 'w2', label: 'Watched', canSign: false },
];

describe('resolveRelaySelection', () => {
    it('names the TAOApp relay unless an account of the user’s own was chosen', () => {
        expect(
            resolveRelaySelection({ mode: 'external', personalRelayWalletId: null }, accounts)
        ).toEqual({ kind: 'taoapp' });
        expect(
            resolveRelaySelection({ mode: 'direct', personalRelayWalletId: 'w1' }, accounts)
        ).toEqual({ kind: 'taoapp' });
    });

    it('names the chosen account while it can sign', () => {
        expect(
            resolveRelaySelection({ mode: 'personal', personalRelayWalletId: 'w1' }, accounts)
        ).toEqual({ kind: 'account', label: 'Savings' });
    });

    it('calls an account that is gone, or cannot sign, removed', () => {
        expect(
            resolveRelaySelection({ mode: 'personal', personalRelayWalletId: 'gone' }, accounts)
        ).toEqual({ kind: 'removed' });
        expect(
            resolveRelaySelection({ mode: 'personal', personalRelayWalletId: 'w2' }, accounts)
        ).toEqual({ kind: 'removed' });
    });

    it('treats a personal mode naming nobody as removed', () => {
        expect(
            resolveRelaySelection({ mode: 'personal', personalRelayWalletId: null }, accounts)
        ).toEqual({ kind: 'removed' });
    });

    it('says nothing about an account before the accounts have loaded', () => {
        expect(
            resolveRelaySelection({ mode: 'personal', personalRelayWalletId: 'w1' }, null)
        ).toEqual({
            kind: 'pending',
        });
    });
});

describe('describeMevSelection', () => {
    const on = { enabled: true } as const;

    it('states the arrangement as chosen', () => {
        expect(describeMevSelection({ enabled: false, mode: 'external' }, { kind: 'taoapp' })).toBe(
            'Off'
        );
        expect(describeMevSelection({ ...on, mode: 'external' }, { kind: 'taoapp' })).toBe(
            'On · TAOApp relay'
        );
        expect(describeMevSelection({ ...on, mode: 'direct' }, { kind: 'taoapp' })).toBe(
            'On · direct'
        );
        expect(
            describeMevSelection({ ...on, mode: 'personal' }, { kind: 'account', label: 'Savings' })
        ).toBe('On · via Savings');
    });

    it('names the chosen account even when it is the one trading — the choice, as made', () => {
        // The door shows the selection; what a trade then runs under is its review's to say.
        expect(
            describeMevSelection({ ...on, mode: 'personal' }, { kind: 'account', label: 'Main' })
        ).toBe('On · via Main');
    });

    it('says when the chosen account is gone', () => {
        expect(describeMevSelection({ ...on, mode: 'personal' }, { kind: 'removed' })).toBe(
            'On · relay account removed'
        );
    });

    it('stays general while the accounts load', () => {
        expect(describeMevSelection({ ...on, mode: 'personal' }, { kind: 'pending' })).toBe(
            'On · via your relay account'
        );
    });
});

describe('describeRelaySelection', () => {
    it('labels the gear’s relay row', () => {
        expect(describeRelaySelection({ kind: 'taoapp' })).toBe('TAOApp relay');
        expect(describeRelaySelection({ kind: 'account', label: 'Savings' })).toBe('Savings');
        expect(describeRelaySelection({ kind: 'removed' })).toBe('Account removed');
    });
});
