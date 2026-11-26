import type { StoredWallet } from '@/src/types/wallet';
import { accountChoices, actAsStanding, upgradesToPure } from '../account-choices';
import { deriveMultisigAddress } from '../wallet-recovery';
import { key, ss58 } from './fixtures/proxy-test-kit';

const row = (label: string, over: Partial<StoredWallet> = {}): StoredWallet => ({
    id: label,
    label,
    source: 'created',
    address: ss58(key(label)),
    createdAt: '2026-10-28T00:00:00.000Z',
    ...over,
});

const created = row('Created');
const ledger = row('Ledger', { source: 'ledger' });
const watched = row('Watched', { source: 'viewonly' });
const pure = row('Pure', { source: 'viewonly', signer: { v: 1, kind: 'pure_proxy' } });
const delegated = row('Delegated', { source: 'viewonly', signer: { v: 1, kind: 'delegated' } });
const pair = [ss58(key('A')), ss58(key('B'))];
const multisig = row('Multisig', {
    source: 'viewonly',
    address: deriveMultisigAddress(pair, 2),
    signer: { v: 1, kind: 'multisig', signatories: pair, threshold: 2 },
});
const wallets = [watched, multisig, created, pure, ledger, delegated];
const labels = (choices: StoredWallet[]) => choices.map(choice => choice.label);

describe('the accounts an address field offers on the picker', () => {
    it.each(['recipient', 'delegate', 'controller'] as const)(
        'offers every account but the field’s own for %s, by name',
        purpose => {
            expect(labels(accountChoices(purpose, wallets, [created.address]))).toEqual([
                'Delegated',
                'Ledger',
                'Multisig',
                'Pure',
                'Watched',
            ]);
        }
    );

    it('offers signatories not yet listed, as the signatory rule does', () => {
        expect(labels(accountChoices('signatories', wallets, [watched.address]))).toEqual([
            'Created',
            'Delegated',
            'Ledger',
            'Multisig',
            'Pure',
        ]);
    });

    it('offers Import Proxy any account as the real one, the delegate left out', () => {
        expect(labels(accountChoices('real', wallets, [created.address]))).toEqual([
            'Delegated',
            'Ledger',
            'Multisig',
            'Pure',
            'Watched',
        ]);
    });

    it('says what the real account is to this phone', () => {
        expect(actAsStanding(watched.address, wallets)).toBe('watched');
        expect(actAsStanding(delegated.address, wallets)).toBe('delegated');
        expect(actAsStanding(created.address, wallets)).toBe('own');
        expect(actAsStanding(ss58(key('outsider')), wallets)).toBe('new');
    });

    it('offers a pure proxy only rows it upgrades: watched, proxy or pure, never a key or multisig', () => {
        expect(labels(accountChoices('pure', wallets))).toEqual(['Delegated', 'Pure', 'Watched']);
        expect([created, ledger, multisig].some(upgradesToPure)).toBe(false);
    });

    it('offers Import Proxy as its delegate only an account this phone signs for', () => {
        expect(labels(accountChoices('signer', wallets, [pure.address]))).toEqual([
            'Created',
            'Delegated',
            'Multisig',
        ]);
    });
});
