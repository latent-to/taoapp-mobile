/**
 * What a pure's menu says of its rows that sign as it: read when the menu opens — on its host's
 * own read where it has one — whether the chain still holds it (the rule its removal uses) and
 * why its page would refuse a transfer; not known — read under way, failed, or the pure still
 * being created — leaves them open.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
const mockRead = jest.fn();
const mockChain = jest.fn();
let mockWallets: { id: string; source: string; address: string }[] = [];

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ generation: 1 }) }));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ wallets: mockWallets }) }));
jest.mock('@/src/lib/subtensor-client-owner', () => ({ getActiveSubtensorClient: () => ({}) }));
jest.mock('@/src/lib/proxy-account-state', () => ({
    readAccountProxyState: (...args: unknown[]) => mockRead(...args),
}));
jest.mock('@/src/lib/chain-removal', () => ({
    pureChainState: (...args: unknown[]) => mockChain(...args),
}));

import { useHandOverBlock } from '../useHandOverBlock';
import { publicKeyOf } from '@/src/lib/proxy-relations';

const PURE = '5CP3CtfAcgL82pyioPNP8jWxt6obRVri24CjVWqhTL5rkFrh';
const KEY = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const read = (
    relations: { proxyType: string; delegate?: string }[],
    openBy: [string, number][] = []
) => ({
    account: publicKeyOf(PURE),
    blockHash: '0xb1',
    proxies: {
        relations: relations.map(relation => ({
            delegate: publicKeyOf(relation.delegate ?? KEY),
            proxyType: relation.proxyType,
            delay: 0,
        })),
        depositRao: 0n,
    },
    openAnnouncementsBy: new Map(openBy.map(([who, n]) => [publicKeyOf(who), n])),
});

async function menu(input: Parameters<typeof useHandOverBlock>[0]) {
    mockHarness.render(() => useHandOverBlock(input));
    return mockHarness.flush();
}

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockRead.mockReset();
    mockChain.mockReset();
    mockChain.mockImplementation((_client, _address, onFinalized: number) =>
        Promise.resolve(onFinalized > 0 ? 'held' : 'gone')
    );
    mockWallets = [{ id: 'k', source: 'created', address: KEY }];
});
afterEach(() => mockHarness.unmount());

it('reads nothing while its menu is closed', async () => {
    expect(await menu({ address: null })).toBeUndefined();
    expect(mockRead).not.toHaveBeenCalled();
});

it('says a pure the chain holds nothing for gone, by the removal’s rule', async () => {
    mockRead.mockResolvedValue(read([]));
    expect(await menu({ address: PURE })).toEqual({ gone: true, blocks: [] });
    expect(mockRead).toHaveBeenCalledWith({}, PURE);
    expect(mockChain).toHaveBeenCalledWith({}, PURE, 0);
});

it('leaves it open while the pure is still being created', async () => {
    mockRead.mockResolvedValue(read([]));
    mockChain.mockResolvedValue('creating');
    expect(await menu({ address: PURE })).toBeUndefined();
});

it('keeps a transfer open where a full-control proxy here holds it', async () => {
    mockRead.mockResolvedValue(read([{ proxyType: 'Any' }]));
    expect(await menu({ address: PURE })).toEqual({ gone: false, blocks: [] });
});

it('closes it where its page would: no controller, none here, all announcing, items waiting', async () => {
    mockRead.mockResolvedValue(read([{ proxyType: 'Staking' }]));
    expect(await menu({ address: PURE })).toEqual({ gone: false, blocks: ['no-controller'] });
    mockHarness.unmount();
    mockHarness = new ReactHookHarness();
    mockWallets = [];
    mockRead.mockResolvedValue(read([{ proxyType: 'Any' }], [[KEY, 1]]));
    expect(await menu({ address: PURE, waitingThrough: 2 })).toEqual({
        gone: false,
        blocks: ['not-here', 'announcing', 'waiting'],
    });
});

it('judges by its host’s own read where it has one, and reads none of its own', async () => {
    expect(await menu({ address: PURE, hostRead: { data: null } })).toBeUndefined();
    expect(mockRead).not.toHaveBeenCalled();
    mockHarness.unmount();
    mockHarness = new ReactHookHarness();
    expect(
        await menu({ address: PURE, hostRead: { data: read([{ proxyType: 'Any' }]) as any } })
    ).toEqual({ gone: false, blocks: [] });
    expect(mockRead).not.toHaveBeenCalled();
});

it('keeps it open when the read fails: its page decides', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockRead.mockRejectedValue(new Error('node gone'));
    expect(await menu({ address: PURE })).toBeUndefined();
});

it('reads again when its menu opens again, unknown until then', async () => {
    mockRead.mockResolvedValue(read([]));
    expect(await menu({ address: PURE })).toEqual({ gone: true, blocks: [] });
    expect(await menu({ address: null })).toBeUndefined();
    let resolve: (value: unknown) => void = () => undefined;
    mockRead.mockReturnValue(new Promise(r => (resolve = r)));
    expect(mockHarness.render(() => useHandOverBlock({ address: PURE }))).toBeUndefined();
    resolve(read([{ proxyType: 'Any' }]));
    expect(await mockHarness.flush()).toEqual({ gone: false, blocks: [] });
    expect(mockRead).toHaveBeenCalledTimes(2);
});
