/**
 * The multisig and proxy events a pure's creation is followed by, read from their fields as the
 * client gives them — real Finney events (spec 486), read the way `getBlockEvents` reads them.
 */
import { multisigApprovalOf, multisigExecutedOf, newMultisigOf } from '../multisig-events';
import { announcedOf } from '../proxy-events';
import { publicKeyOf } from '../proxy-relations';
import { pureIntentNote, type PureIntent } from '../pure-creation';
import finney from './fixtures/finney-multisig-proxy-events-486.json';

const event = (name: keyof typeof finney.events) => {
    const { section, method, data } = finney.events[name];
    return { section, method, data };
};

describe('the events a creation is followed by', () => {
    it('an operation opened, approved and run, each by its multisig and call hash', () => {
        const opened = event('multisig.NewMultisig');
        expect(newMultisigOf(opened)).toEqual({
            multisig: publicKeyOf(opened.data[1]),
            callHash: opened.data[2],
        });
        const approved = event('multisig.MultisigApproval');
        expect(multisigApprovalOf(approved)).toEqual({
            multisig: publicKeyOf(approved.data[2]),
            callHash: approved.data[3],
            timepoint: { height: 9_382_882, index: 17 },
        });
        const ran = event('multisig.MultisigExecuted');
        expect(multisigExecutedOf(ran)).toEqual({
            multisig: publicKeyOf(ran.data[2]),
            callHash: ran.data[3],
        });
    });

    it('an announcement made: its real, its delegate and the hash of the call', () => {
        const made = event('proxy.Announced');
        expect(announcedOf(made)).toEqual({
            real: publicKeyOf(made.data[0]),
            delegate: publicKeyOf(made.data[1]),
            callHash: made.data[2],
        });
    });

    it('another event is none of these; one with fields it cannot read says so', () => {
        const cancelled = event('multisig.MultisigCancelled');
        expect(newMultisigOf(cancelled)).toBeNull();
        expect(multisigExecutedOf(cancelled)).toBeNull();
        expect(announcedOf(event('proxy.ProxyExecuted'))).toBeNull();
        expect(newMultisigOf({ ...event('multisig.NewMultisig'), data: ['a', 'b', 'c'] })).toBe(
            'unreadable'
        );
        expect(
            multisigApprovalOf({
                ...event('multisig.MultisigApproval'),
                data: ['a', '{', 'b', 'c'],
            })
        ).toBe('unreadable');
        expect(announcedOf({ ...event('proxy.Announced'), data: ['a', 'b', '0x12'] })).toBe(
            'unreadable'
        );
    });
});

describe('what a creation being made says it waits on', () => {
    const intent = (extra: Partial<PureIntent>): PureIntent => ({
        id: 'int_aaaaaaaaaaaaaaaaaaaaaaaa',
        kind: 'create-pure',
        state: 'opened',
        createdAt: '2026-10-28T00:00:00Z',
        spawner: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        label: 'Vault',
        proxyType: 'Any',
        index: 0,
        path: [],
        ...extra,
    });
    const multisig = {
        kind: 'multisig' as const,
        multisig: `0x${'01'.repeat(32)}`,
        callHash: `0x${'02'.repeat(32)}`,
        when: { height: 1, index: 0 },
    };
    const announcement = {
        kind: 'announcement' as const,
        real: `0x${'03'.repeat(32)}`,
        delegate: `0x${'04'.repeat(32)}`,
        callHash: `0x${'05'.repeat(32)}`,
        height: 2,
    };

    it('says what it waits on only once this run of the app has read it', () => {
        expect(pureIntentNote(intent({ waitsOn: multisig }), true)).toBe(
            'Waiting for multisig approvals'
        );
        expect(pureIntentNote(intent({ waitsOn: announcement }), true)).toBe(
            'Waiting for its announcement to run'
        );
        expect(pureIntentNote(intent({ waitsOn: announcement }), false)).toBe('Checking on chain…');
    });

    it('before it is sent, while it is looked for, and once no node serves its going', () => {
        expect(pureIntentNote(intent({ state: 'signing' }), false)).toBe('Not sent yet');
        expect(pureIntentNote(intent({ state: 'submitted' }), false)).toBe('Waiting for the chain');
        expect(pureIntentNote(intent({ waitsOn: multisig, shareNeeded: true }), false)).toBe(
            'Import a signatory’s share'
        );
    });
});
