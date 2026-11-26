import { monitorSettlement } from '@/src/lib/monitor-settlement';

const receipt = { blockHash: '0xb', blockNumber: 9, extrinsicIndex: 1 } as never;
const settled = { verdict: 'confirmed' as const, blockNumber: 9 };
const opened = { verdict: 'opened' as const, blockNumber: 9 };
const refused = { verdict: 'did_not_happen' as const, reason: 'No.' };

describe('the verdict a watched transaction closes its entry with', () => {
    it('is the settlement of one that ran, one landed and waiting, and one seen refused', () => {
        expect(monitorSettlement({ status: 'success', receipt, settlement: settled })).toBe(
            settled
        );
        expect(
            monitorSettlement({
                status: 'waiting',
                effect: 'opened' as never,
                receipt,
                settlement: opened,
            })
        ).toBe(opened);
        expect(
            monitorSettlement({
                status: 'failed',
                message: 'No.',
                landed: true,
                settlement: refused,
            })
        ).toBe(refused);
    });

    it('is none for a failure of ours or a timeout: the journal asks the chain again', () => {
        expect(monitorSettlement({ status: 'failed', message: 'socket closed' })).toBeUndefined();
        expect(monitorSettlement({ status: 'timeout' })).toBeUndefined();
    });
});
