import { decodeAddress } from '@polkadot/util-crypto';
import { blake2AsU8a, xxhashAsU8a } from '@polkadot/util-crypto';
import { u8aConcat, u8aToHex } from '@polkadot/util';
import { SubtensorWSClient } from '@/src/lib/subtensor-ws-client';

const HOTKEY = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

function expectedDelegatesKey(): string {
    const hotkeyBytes = decodeAddress(HOTKEY);
    return u8aToHex(
        u8aConcat(
            xxhashAsU8a('SubtensorModule', 128),
            xxhashAsU8a('Delegates', 128),
            blake2AsU8a(hotkeyBytes, 128),
            hotkeyBytes
        )
    );
}

describe('SubtensorWSClient.getDelegateTake', () => {
    let client: SubtensorWSClient;
    let call: jest.Mock;

    beforeEach(() => {
        client = new SubtensorWSClient();
        call = jest.fn();
        (client as unknown as { call: jest.Mock }).call = call;
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    it('queries the exact SubtensorModule.Delegates Blake2_128Concat key', async () => {
        call.mockResolvedValue('0x0000');

        await client.getDelegateTake(HOTKEY);

        expect(call).toHaveBeenCalledWith('state_getStorage', [expectedDelegatesKey()]);
    });

    it('decodes the PerU16 value as little-endian percentage', async () => {
        call.mockResolvedValue('0x3412');

        await expect(client.getDelegateTake(HOTKEY)).resolves.toBeCloseTo((0x1234 / 65535) * 100);
    });

    it('uses the runtime default when the storage key is absent', async () => {
        call.mockResolvedValue(null);

        await expect(client.getDelegateTake(HOTKEY)).resolves.toBeCloseTo((11_796 / 65535) * 100);
    });

    it('fails closed for malformed storage and RPC failure', async () => {
        call.mockResolvedValueOnce('0x01').mockRejectedValueOnce(new Error('offline'));

        await expect(client.getDelegateTake(HOTKEY)).resolves.toBeNull();
        await expect(client.getDelegateTake(HOTKEY)).resolves.toBeNull();
    });
});
