/**
 * Who signs a multisig being made here: a signatory by itself at once, a watched one only once its
 * route is read — never a verdict for another address, rows or network, and a read that fails is
 * said as such and asked again.
 */
import { encodeAddress } from '@polkadot/util-crypto';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { StoredWallet } from '@/src/types/wallet';

let mockHarness: ReactHookHarness<any>;
let mockWallets: StoredWallet[] = [];
let mockGeneration = 1;
// The proof itself is pinned in definition-rows.test.ts; here, what the screen asks of it.
let mockProve: (target: string, options?: { throughProxies?: boolean }) => Promise<boolean>;
const mockAsked: { target: string; options?: { throughProxies?: boolean } }[] = [];

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('uuid', () => ({ v4: () => 'fresh-id' }));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ wallets: mockWallets }) }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockGeneration }),
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({ getActiveSubtensorClient: () => ({}) }));
jest.mock('@/src/lib/definition-rows', () => ({
    ...jest.requireActual('@/src/lib/definition-rows'),
    proveFullControl: (
        _chain: unknown,
        target: string,
        _wallets: unknown,
        options?: { throughProxies?: boolean }
    ) => {
        mockAsked.push({ target, options });
        return mockProve(target, options);
    },
}));

const { useMultisigKeptHere } =
    require('@/src/hooks/useMultisigKeptHere') as typeof import('@/src/hooks/useMultisigKeptHere');
const { deriveMultisigAddress } =
    require('@/src/lib/wallet-recovery') as typeof import('@/src/lib/wallet-recovery');

const ss58 = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
const row = (byte: number, source: StoredWallet['source']): StoredWallet => ({
    id: `w${byte}`,
    label: `W${byte}`,
    source,
    address: ss58(byte),
    createdAt: '2026-11-05T00:00:00.000Z',
});
const KEY = row(1, 'created');
const WATCHED = row(2, 'viewonly');
const OUTSIDER = ss58(3);

function verdictFor(signatories: string[], enabled = true) {
    const address = deriveMultisigAddress(signatories, 2);
    mockHarness.render(() => useMultisigKeptHere({ address, signatories, threshold: 2, enabled }));
    return mockHarness;
}

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockWallets = [KEY, WATCHED];
    mockGeneration = 1;
    mockAsked.length = 0;
    mockProve = async () => true;
});
afterEach(() => mockHarness.unmount());

describe('who signs a multisig being made here', () => {
    it('lets a signatory that signs by itself decide at once, reading nothing', async () => {
        const out = await verdictFor([KEY.address, OUTSIDER]).flush();
        expect(out.verdict).toBe('by-itself');
        expect(mockAsked).toEqual([]);
    });

    it('reads a watched signatory’s own route, Any proxies only, and keeps on its yes', async () => {
        const harness = verdictFor([WATCHED.address, OUTSIDER]);
        expect(harness.output.verdict).toBe('checking');
        const out = await harness.flush();
        expect(out.verdict).toBe('kept');
        expect(mockAsked).toEqual([{ target: WATCHED.address, options: { throughProxies: true } }]);
    });

    it('refuses on its no, and says a read that failed, asked again on demand', async () => {
        mockProve = async () => false;
        expect((await verdictFor([WATCHED.address, OUTSIDER]).flush()).verdict).toBe('refused');
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockProve = async () => {
            throw new Error('node gone');
        };
        const out = await verdictFor([WATCHED.address, OUTSIDER]).flush();
        expect(out.verdict).toBe('unread');
        mockProve = async () => true;
        out.checkAgain();
        expect((await mockHarness.flush()).verdict).toBe('kept');
    });

    it('never shows a verdict read for another network', async () => {
        const harness = verdictFor([WATCHED.address, OUTSIDER]);
        expect((await harness.flush()).verdict).toBe('kept');
        let finish: (kept: boolean) => void = () => undefined;
        mockProve = () => new Promise(resolve => (finish = resolve));
        mockGeneration = 2;
        harness.render(() =>
            useMultisigKeptHere({
                address: deriveMultisigAddress([WATCHED.address, OUTSIDER], 2),
                signatories: [WATCHED.address, OUTSIDER],
                threshold: 2,
                enabled: true,
            })
        );
        expect(harness.output.verdict).toBe('checking');
        finish(false);
        expect((await harness.flush()).verdict).toBe('refused');
    });

    it('proves a delegated signatory’s route to the multisig, as a restore does', async () => {
        const delegated: StoredWallet = {
            ...row(5, 'viewonly'),
            signer: { v: 1, kind: 'delegated' },
        };
        mockWallets = [KEY, delegated];
        const signatories = [delegated.address, OUTSIDER];
        mockProve = async () => false;
        const harness = verdictFor(signatories);
        expect(harness.output.verdict).toBe('checking');
        expect((await harness.flush()).verdict).toBe('refused');
        expect(mockAsked).toEqual([
            { target: deriveMultisigAddress(signatories, 2), options: undefined },
        ]);
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockProve = async () => true;
        expect((await verdictFor(signatories).flush()).verdict).toBe('kept');
    });

    it('reads nothing where no signatory is a row here, or nothing is to be read', async () => {
        expect((await verdictFor([OUTSIDER, ss58(4)]).flush()).verdict).toBe('no-signer');
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        expect((await verdictFor([WATCHED.address, OUTSIDER], false).flush()).verdict).toBe(null);
        expect(mockAsked).toEqual([]);
    });
});
