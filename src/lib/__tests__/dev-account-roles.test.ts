import { isInAppSource } from '@/src/types/wallet';
import { controlledHere, takeMultisigSetup } from '../definition-rows';
import { SETUP_SIGNER_MISSING, walletSigners } from '../multisig-signatories';
import { DEV_ACCOUNTS, getShownDevAccounts, showDevAccounts } from '../dev-accounts';
import { operationActions, signsForRow, type PendingOperationItem } from '../pending-center';
import { publicKeyOf } from '../proxy-relations';
import { deriveMultisigAddress } from '../wallet-recovery';
import { routeStartPoints } from '../watch-capability';
import { GENESIS, key, relation, ss58 } from './fixtures/proxy-test-kit';

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined) },
}));
// `definition-rows` mints ids with uuid, which ships as ESM only.
jest.mock('uuid', () => ({}));

beforeEach(() => showDevAccounts(DEV_ACCOUNTS.map(account => account.name)));
afterEach(() => showDevAccounts([]));

describe('dev accounts in every local role', () => {
    it('starts proxy routes from every dev key as an in-app account', () => {
        const rows = getShownDevAccounts();
        expect(rows).toHaveLength(5);
        expect(rows.every(row => row.source === 'dev' && isInAppSource(row.source))).toBe(true);
        expect(routeStartPoints(rows)).toEqual(rows.map(row => row.address));
        expect(routeStartPoints(rows.map(row => ({ ...row, source: 'viewonly' })))).toEqual([]);
    });

    it('counts every dev key among the accounts the wallet signs for', () => {
        const rows = getShownDevAccounts();
        expect(walletSigners(rows)).toEqual(rows.map(row => row.address));
        expect(walletSigners(rows.map(row => ({ ...row, source: 'viewonly' })))).toEqual([]);
    });

    it('takes a share with only a dev signatory here and refuses it once that key is hidden', async () => {
        const [alice] = getShownDevAccounts();
        const signatories = [alice.address, ss58(key('remote share signatory'))];
        const opened = {
            address: deriveMultisigAddress(signatories, 2),
            config: { version: 1 as const, genesisHash: GENESIS, signatories, threshold: 2 },
        };
        // A dev key signs by itself: nothing is read either way.
        const take = (wallets: ReturnType<typeof getShownDevAccounts>) =>
            takeMultisigSetup({
                opened,
                context: { genesisHash: GENESIS },
                wallets,
                proves: async () => {
                    throw new Error('nothing is read for a dev key');
                },
                alreadyHere: false,
            });
        expect(await take([alice])).toEqual({
            taken: expect.objectContaining({
                status: 'ok',
                address: opened.address,
                signatories,
                threshold: 2,
            }),
        });

        showDevAccounts([]);
        expect(await take(getShownDevAccounts())).toEqual({ refused: SETUP_SIGNER_MISSING });
    });

    it('offers approve and execute through a dev signatory until it is hidden', () => {
        const [alice] = getShownDevAccounts();
        const local = publicKeyOf(alice.address);
        const remote = key('remote approving signatory');
        const item: PendingOperationItem = {
            kind: 'multisig-op',
            multisig: publicKeyOf(deriveMultisigAddress([local, remote], 2)),
            threshold: 2,
            signatories: [remote, local],
            operation: {
                callHash: `0x${'11'.repeat(32)}`,
                when: { height: 7, index: 2 },
                depositRao: 1n,
                depositor: remote,
                approvals: [remote],
            },
        };
        const actions = () =>
            operationActions(item, {
                signsHere: signatory =>
                    getShownDevAccounts().some(
                        row => publicKeyOf(row.address) === signatory && signsForRow(row)
                    ),
                callKnown: true,
                shareOnly: false,
            });
        expect(actions()).toEqual({
            approve: local,
            execute: local,
            cancel: null,
            shareOnly: false,
        });
        showDevAccounts([]);
        expect(actions()).toEqual({ approve: null, execute: null, cancel: null, shareOnly: false });
    });

    it('holds a pure through an Any relation to a dev key, never a Staking relation', () => {
        for (const row of getShownDevAccounts()) {
            const controller = publicKeyOf(row.address);
            expect(controlledHere([relation(controller, 'Any')], [row])).toBe(true);
            expect(controlledHere([relation(controller, 'Staking')], [row])).toBe(false);
            expect(controlledHere([relation(controller, 'Any')], [])).toBe(false);
        }
    });
});
