import { hexToU8a } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import type { PublicKeyHex } from '../proxy-relations';
import { plainWatchedRows, routeStartPoints, usableProxyTypes } from '../watch-capability';
import { deriveMultisigAddress } from '../wallet-recovery';
import type { StoredWallet } from '@/src/types/wallet';
import { filterTable, key } from './fixtures/proxy-test-kit';

const ss58 = (publicKey: PublicKeyHex) => encodeAddress(hexToU8a(publicKey), 42);

const PHONE = key('watch phone');
const VIA_KEY = ss58(key('watch via key'));
const NOT_OURS = ss58(key('watch not ours'));
const NO_LIST = ss58(key('watch no list'));

describe('the proxy types that allow something', () => {
    it('takes neither a retired type nor one the runtime does not name', () => {
        const usable = usableProxyTypes(filterTable('479'));
        expect(usable('Staking')).toBe(true);
        expect(usable('Any')).toBe(true);
        expect(usable('Senate')).toBe(false);
        expect(usable('NotARuntimeType')).toBe(false);
    });
});

describe('which rows a route starts from, and which are read for one', () => {
    const at = '2026-10-15T00:00:00.000Z';
    const signatories = [ss58(PHONE), ss58(key('watch cosigner'))];
    const multisig = deriveMultisigAddress(signatories, 2);
    const rows: StoredWallet[] = [
        { id: 'k', label: 'Key', source: 'created', address: ss58(PHONE), createdAt: at },
        { id: 'w', label: 'Watch', source: 'viewonly', address: VIA_KEY, createdAt: at },
        {
            id: 'd',
            label: 'Delegated',
            source: 'viewonly',
            address: NOT_OURS,
            createdAt: at,
            signer: { v: 1, kind: 'delegated' },
        },
        {
            id: 'm',
            label: 'Multisig',
            source: 'viewonly',
            address: multisig,
            createdAt: at,
            signer: { v: 1, kind: 'multisig', signatories, threshold: 2 },
        },
        { id: 'l', label: 'Bad Ledger', source: 'ledger', address: NO_LIST, createdAt: at },
    ];

    it('starts from keys and held multisigs; never from a watched or broken row', () => {
        expect(routeStartPoints(rows)).toEqual([ss58(PHONE), multisig]);
    });

    it('reads only plain watched rows: a row with a route kept is not asked again', () => {
        expect(plainWatchedRows(rows).map(row => row.address)).toEqual([VIA_KEY]);
    });
});
