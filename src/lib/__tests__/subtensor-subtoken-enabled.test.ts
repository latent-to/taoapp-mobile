import { SubtensorWSClient } from '@/src/lib/subtensor-ws-client';

describe('SubtokenEnabled storage read', () => {
    const client = new SubtensorWSClient();
    const call = jest.fn();
    beforeEach(() => {
        call.mockReset();
        (client as unknown as { call: jest.Mock }).call = call;
    });

    it('reads the live SN587 key in one request, with no metadata download', async () => {
        call.mockResolvedValue(null);
        await expect(client.getSubtokenEnabled(587)).resolves.toBe(false);
        expect(call).toHaveBeenCalledTimes(1);
        // Key verified against Testnet runtime 478 metadata and live storage.
        expect(call).toHaveBeenCalledWith('state_getStorage', [
            '0x658faa385070e074c85bf6b568cf0555e9348e9224ea06c9c2da12ce69e619c54b02',
        ]);
    });

    it('decodes every valid response', async () => {
        for (const [raw, enabled] of [
            [null, false],
            ['0x00', false],
            ['0x01', true],
        ] as const) {
            call.mockReset().mockResolvedValue(raw);
            await expect(client.getSubtokenEnabled(1)).resolves.toBe(enabled);
        }
    });

    it('rejects every malformed response instead of granting permission', async () => {
        for (const raw of [undefined, '0x', '0x02', '0x0100', false]) {
            call.mockReset().mockResolvedValue(raw);
            await expect(client.getSubtokenEnabled(1)).rejects.toThrow();
        }
    });

    it('propagates RPC failure; it is not a disabled subnet', async () => {
        call.mockRejectedValue(new Error('offline'));
        await expect(client.getSubtokenEnabled(1)).rejects.toThrow('offline');
    });

    it('rejects every invalid netuid before RPC', async () => {
        for (const netuid of [-1, 65536, 1.5, NaN]) {
            call.mockClear();
            await expect(client.getSubtokenEnabled(netuid)).rejects.toThrow('Invalid subnet ID');
            expect(call).not.toHaveBeenCalled();
        }
    });
});
