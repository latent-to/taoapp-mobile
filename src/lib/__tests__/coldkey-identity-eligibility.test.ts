import { decodeAddress, blake2AsU8a, xxhashAsU8a } from '@polkadot/util-crypto';
import { u8aConcat, u8aToHex } from '@polkadot/util';
import { fetchColdkeyIdentityEligibility, subnetAdminKeys } from '../subnet-admin';
import { myValidatorsKeys } from '../my-validators';
import headers from './fixtures/chain-headers.json';
import { SubtensorWSClient } from '../subtensor-ws-client';

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const HOTKEYS = [new Uint8Array(32).fill(1), new Uint8Array(32).fill(2)];
const owned = (hotkeys = HOTKEYS) =>
    u8aToHex(u8aConcat(new Uint8Array([hotkeys.length << 2]), ...hotkeys));
const memberKey = (hotkey: Uint8Array, netuid: number) =>
    subnetAdminKeys.networkMemberPrefix(hotkey) +
    u8aToHex(new Uint8Array([netuid & 255, netuid >> 8])).slice(2);
function reader(raw: string | null = owned()) {
    return {
        getStorageRaw: jest.fn().mockResolvedValue(raw),
        getStorageKeysPaged: jest.fn().mockResolvedValue([]),
        getStorageBatch: jest.fn().mockResolvedValue(new Map()),
    };
}

describe('set_identity registration prerequisite', () => {
    it('uses the exact Subtensor IsNetworkMember double-map prefix/hashers', () => {
        // Rust main f87cada: StorageDoubleMap<Blake2_128Concat AccountId, Identity NetUid, bool>.
        expect(subnetAdminKeys.networkMemberPrefix(HOTKEYS[0])).toBe(
            u8aToHex(
                u8aConcat(
                    xxhashAsU8a('SubtensorModule', 128),
                    xxhashAsU8a('IsNetworkMember', 128),
                    blake2AsU8a(HOTKEYS[0], 128),
                    HOTKEYS[0]
                )
            )
        );
    });
    it.each([null, '0x00'])(
        'rejects an account without owned hotkeys (%s), regardless of delegated stake',
        async raw => {
            const rpc = reader(raw);
            await expect(fetchColdkeyIdentityEligibility(rpc, ALICE)).resolves.toBe(false);
            expect(rpc.getStorageRaw).toHaveBeenCalledWith(
                myValidatorsKeys.ownedHotkeys(decodeAddress(ALICE))
            );
            expect(rpc.getStorageKeysPaged).not.toHaveBeenCalled();
        }
    );
    it('accepts root-only registration of any owned hotkey, not just the first', async () => {
        const rpc = reader();
        const key = memberKey(HOTKEYS[1], 0);
        rpc.getStorageKeysPaged.mockResolvedValueOnce([]).mockResolvedValueOnce([key]);
        rpc.getStorageBatch.mockResolvedValue(new Map([[key, '0x01']]));
        await expect(fetchColdkeyIdentityEligibility(rpc, ALICE)).resolves.toBe(true);
        expect(rpc.getStorageKeysPaged).toHaveBeenNthCalledWith(
            2,
            subnetAdminKeys.networkMemberPrefix(HOTKEYS[1]),
            256,
            undefined
        );
    });
    it('does not confuse a stored false membership with registration', async () => {
        const rpc = reader(owned([HOTKEYS[0]]));
        const key = memberKey(HOTKEYS[0], 7);
        rpc.getStorageKeysPaged.mockResolvedValue([key]);
        rpc.getStorageBatch.mockResolvedValue(new Map([[key, '0x00']]));
        await expect(fetchColdkeyIdentityEligibility(rpc, ALICE)).resolves.toBe(false);
    });
    it('continues after a full page of false registrations', async () => {
        const rpc = reader(owned([HOTKEYS[0]]));
        const page = Array.from({ length: 256 }, (_, i) => memberKey(HOTKEYS[0], i));
        const last = memberKey(HOTKEYS[0], 256);
        rpc.getStorageKeysPaged.mockResolvedValueOnce(page).mockResolvedValueOnce([last]);
        rpc.getStorageBatch
            .mockResolvedValueOnce(new Map(page.map(k => [k, '0x00'])))
            .mockResolvedValueOnce(new Map([[last, '0x01']]));
        await expect(fetchColdkeyIdentityEligibility(rpc, ALICE)).resolves.toBe(true);
        expect(rpc.getStorageKeysPaged).toHaveBeenLastCalledWith(
            subnetAdminKeys.networkMemberPrefix(HOTKEYS[0]),
            256,
            page[255]
        );
    });
    it.each([null, undefined, '0x02', '0x'])(
        'fails closed on incomplete/malformed membership %s',
        async value => {
            const rpc = reader(owned([HOTKEYS[0]]));
            const key = memberKey(HOTKEYS[0], 1);
            rpc.getStorageKeysPaged.mockResolvedValue([key]);
            rpc.getStorageBatch.mockResolvedValue(new Map([[key, value]]));
            await expect(fetchColdkeyIdentityEligibility(rpc, ALICE)).rejects.toThrow(
                'Could not read hotkey registration'
            );
        }
    );
    it.each(['0x', '0x04', '0x00ff'])('rejects malformed owned hotkeys %s', async raw => {
        await expect(fetchColdkeyIdentityEligibility(reader(raw), ALICE)).rejects.toThrow();
    });
    it('propagates RPC failure instead of declaring eligibility', async () => {
        const rpc = reader();
        rpc.getStorageKeysPaged.mockRejectedValue(new Error('offline'));
        await expect(fetchColdkeyIdentityEligibility(rpc, ALICE)).rejects.toThrow('offline');
    });
    it('reads ownership, paged keys and membership values at the same fresh block', async () => {
        const client = new SubtensorWSClient();
        // A real header: the block is the one its own hash names.
        const { header, hash: blockHash } = headers.testnet;
        const key = memberKey(HOTKEYS[0], 0);
        const call = jest
            .spyOn(client as any, 'call')
            .mockImplementation(async (...args: any[]) => {
                const [method] = args;
                if (method === 'chain_getHeader') return header;
                if (method === 'state_getStorage') return owned([HOTKEYS[0]]);
                if (method === 'state_getKeysPaged') return [key];
                if (method === 'state_queryStorageAt') return [{ changes: [[key, '0x01']] }];
                throw new Error(`Unexpected RPC ${method}`);
            });
        await expect(client.canSetColdkeyIdentity(ALICE)).resolves.toBe(true);
        expect(call).toHaveBeenCalledWith('state_getStorage', [
            myValidatorsKeys.ownedHotkeys(decodeAddress(ALICE)),
            blockHash,
        ]);
        expect(call).toHaveBeenCalledWith('state_getKeysPaged', [
            subnetAdminKeys.networkMemberPrefix(HOTKEYS[0]),
            256,
            null,
            blockHash,
        ]);
        expect(call).toHaveBeenCalledWith('state_queryStorageAt', [[key], blockHash]);
    });
});
