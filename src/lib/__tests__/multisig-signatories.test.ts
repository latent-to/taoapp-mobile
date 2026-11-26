import type { StoredWallet } from '@/src/types/wallet';

import {
    hasWalletSigner,
    signatoryChoices,
    signsInWallet,
    walletSigners,
    watchedSignatories,
    withPickedSignatories,
} from '../multisig-signatories';
import { deriveMultisigAddress } from '../wallet-recovery';
import { key, ss58 } from './fixtures/proxy-test-kit';

const row = (label: string, over: Partial<StoredWallet> = {}): StoredWallet => ({
    id: label,
    label,
    source: 'created',
    address: ss58(key(label)),
    createdAt: '2026-10-24T00:00:00.000Z',
    ...over,
});

const created = row('Created');
const dev = row('Dev', { source: 'dev' });
const watched = row('Watched', { source: 'viewonly' });
const pure = row('Pure', { source: 'viewonly', signer: { v: 1, kind: 'pure_proxy' } });
const delegated = row('Delegated', { source: 'viewonly', signer: { v: 1, kind: 'delegated' } });
const pair = [ss58(key('A')), ss58(key('B'))];
const multisig = row('Multisig', {
    source: 'viewonly',
    address: deriveMultisigAddress(pair, 2),
    signer: { v: 1, kind: 'multisig', signatories: pair, threshold: 2 },
});
const ledgerWithoutDevice = row('Ledger', { source: 'ledger' });
const outsider = ss58(key('outsider'));

describe('who signs for a multisig from this wallet (§7.6)', () => {
    it('is every account but a watched address: keys, routes the wallet holds', () => {
        expect([created, dev, pure, delegated, multisig].every(signsInWallet)).toBe(true);
        expect(signsInWallet(watched)).toBe(false);
        // A Ledger row without a device descriptor that holds up cannot sign here.
        expect(signsInWallet(ledgerWithoutDevice)).toBe(false);
        expect(walletSigners([created, watched, multisig])).toEqual([
            created.address,
            multisig.address,
        ]);
    });

    it('keeps a multisig only when one of its signatories signs here', () => {
        const wallets = [created, watched, multisig];
        expect(hasWalletSigner([outsider, created.address], wallets)).toBe(true);
        // A multisig of the wallet counts as a signatory that signs here.
        expect(hasWalletSigner([outsider, multisig.address], wallets)).toBe(true);
        // Watched addresses and outsiders alone sign nothing here.
        expect(hasWalletSigner([outsider, watched.address], wallets)).toBe(false);
        expect(hasWalletSigner([], wallets)).toBe(false);
    });
});

describe('the signatory picker (§7.6)', () => {
    it('offers every account of the wallet not yet a signatory, by name', () => {
        const choices = signatoryChoices([watched, multisig, created, dev], [created.address]);
        expect(choices.map(choice => choice.label)).toEqual(['Dev', 'Multisig', 'Watched']);
    });

    it('appends the picked in their order, never twice, never past the limit', () => {
        expect(
            withPickedSignatories([outsider], [created.address, outsider, dev.address], 3)
        ).toEqual([outsider, created.address, dev.address]);
        expect(withPickedSignatories([outsider], [created.address, dev.address], 2)).toEqual([
            outsider,
            created.address,
        ]);
    });
});

describe('a watched signatory this phone may sign for through a proxy', () => {
    const atOnce = row('At once', { source: 'viewonly' });
    const wallets = [created, watched, atOnce, delegated];

    it('names only the watched rows among the signatories', () => {
        expect(
            watchedSignatories(
                [atOnce.address, delegated.address, created.address, outsider],
                wallets
            ).map(wallet => wallet.label)
        ).toEqual(['At once']);
    });
});
