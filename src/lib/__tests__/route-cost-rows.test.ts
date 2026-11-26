import { costCardShape, routeCostRows } from '../route-cost-rows';
import type { CostLine } from '../route-costs';
import type { PublicKeyHex } from '../proxy-relations';

const ROBIN = `0x${'01'.repeat(32)}` as PublicKeyHex;
const TREASURY = `0x${'02'.repeat(32)}` as PublicKeyHex;
const ALICE = `0x${'03'.repeat(32)}` as PublicKeyHex;
const labelOf = (account: PublicKeyHex) =>
    account === ROBIN ? 'Robin' : account === TREASURY ? 'Treasury' : 'Alice';

const line = (
    account: PublicKeyHex,
    kind: CostLine['kind'],
    stage: number,
    rao: bigint
): CostLine => ({
    id: `${account}:${kind}:${stage}`,
    phase: stage === 0 ? 'current' : 'future',
    account,
    kind,
    stage,
    rao,
});
const rows = (
    lines: CostLine[],
    stages: Parameters<typeof routeCostRows>[0]['stages'],
    wait?: string
) =>
    routeCostRows({
        lines,
        stages,
        labelOf,
        networkHelp: 'send-network-fee',
        ...(wait ? { wait } : {}),
    }).map(row => [row.label, row.value, row.note ?? null]);

describe('one way of saying what a signature costs', () => {
    it('an immediate route reads as a direct one, plus who pays', () => {
        expect(rows([line(ROBIN, 'fee', 0, 124_000n)], ['submit'])).toEqual([
            ['Network fee', '0.000124 τ', null],
            ['Paid from', 'Robin', null],
        ]);
    });

    it('names the payer as an account, so every host draws it with its identicon', () => {
        const payer = routeCostRows({
            lines: [line(TREASURY, 'fee', 0, 124_000n)],
            stages: ['submit'],
            labelOf,
        }).find(row => row.kind === 'payer');
        expect(payer).toEqual({
            label: 'Paid from',
            value: 'Treasury',
            kind: 'payer',
            account: TREASURY,
        });
    });

    it('a direct review names no payer: it pays for itself', () => {
        expect(rows([line(ROBIN, 'fee', 0, 124_000n)], null)).toEqual([
            ['Network fee', '0.000124 τ', null],
        ]);
    });

    it('announced: a fee now, a fee later with its wait, the deposit held, a total of fees only', () => {
        expect(
            rows(
                [
                    line(ROBIN, 'fee', 0, 124_000n),
                    line(ROBIN, 'announcement-deposit', 0, 104_000_000n),
                    line(ROBIN, 'fee', 1, 254_000n),
                ],
                ['announce', 'execute-announced'],
                '1 day'
            )
        ).toEqual([
            ['Fee now · announcement', '0.000124 τ', null],
            ['Fee later · when it runs', '0.000254 τ', 'After 1 day, paid by whoever runs it'],
            ['Announcement deposit', '0.104 τ', null],
            ['Total fees', '0.000378 τ', null],
            ['Paid from', 'Robin', null],
        ]);
    });

    it('a multisig: the opening fee and its deposit, no later line', () => {
        expect(
            rows(
                [line(ALICE, 'fee', 0, 124_000n), line(ALICE, 'multisig-deposit', 0, 196_000_000n)],
                ['open-multisig']
            )
        ).toEqual([
            ['Fee now · opening', '0.000124 τ', null],
            ['Multisig deposit', '0.196 τ', null],
            ['Paid from', 'Alice', null],
        ]);
    });

    it('labels each announcement refund by its own phase, including two phases on one delegate', () => {
        expect(
            rows(
                [
                    line(ROBIN, 'fee', 0, 1n),
                    line(ROBIN, 'refund', 0, 80n),
                    line(ROBIN, 'refund', 1, 10n),
                ],
                ['announce', 'execute-announced']
            )
        ).toEqual([
            ['Fee now · announcement', '0.000000001 τ', null],
            ['Returned to Robin', '0.00000008 τ', null],
            ['Returned later to Robin', '0.00000001 τ', null],
            ['Paid from', 'Robin', null],
        ]);
    });

    it('a removal: what comes back, never added to the fees', () => {
        expect(
            rows(
                [line(TREASURY, 'fee', 0, 124_000n), line(TREASURY, 'refund', 0, 93_000_000n)],
                ['submit']
            )
        ).toEqual([
            ['Network fee', '0.000124 τ', null],
            ['Returned to Treasury', '0.093 τ', null],
            ['Paid from', 'Treasury', null],
        ]);
    });

    it('fees on two accounts: each line names its payer, and no single "Paid from"', () => {
        expect(
            rows(
                [line(TREASURY, 'fee', 0, 124_000n), line(ROBIN, 'envelope-fee', 0, 40_000n)],
                ['submit']
            )
        ).toEqual([
            ['Network fee', '0.000124 τ', 'Paid by Treasury'],
            ['Network fee · envelope', '0.00004 τ', 'Paid by Robin'],
            ['Total fees', '0.000164 τ', null],
        ]);
    });

    it('the amount only where a host lists it', () => {
        const lines = [line(ROBIN, 'intent-spend', 0, 5_000_000_000n), line(ROBIN, 'fee', 0, 1n)];
        expect(
            routeCostRows({
                lines,
                stages: null,
                labelOf,
                networkHelp: 'send-network-fee',
            }).some(row => row.kind === 'amount')
        ).toBe(false);
        expect(
            routeCostRows({
                lines,
                stages: null,
                labelOf,
                withAmount: true,
            })[0]
        ).toMatchObject({ label: 'Amount', kind: 'amount' });
    });
});

describe('a (?) only where the row cannot say it', () => {
    const helps = (
        lines: CostLine[],
        stages: Parameters<typeof routeCostRows>[0]['stages'],
        networkHelp?: 'send-network-fee'
    ) =>
        routeCostRows({
            lines,
            stages,
            labelOf,
            ...(networkHelp ? { networkHelp } : {}),
        }).map(row => [row.label, row.help ?? null]);

    it('a host’s own network fee keeps its (?); an operation’s plain one has none', () => {
        const lines = [line(ROBIN, 'fee', 0, 1n)];
        expect(helps(lines, null, 'send-network-fee')).toEqual([
            ['Network fee', 'send-network-fee'],
        ]);
        expect(helps(lines, null)).toEqual([['Network fee', null]]);
    });

    it('every deposit carries its topic’s (?) in place of a note; a refund has none', () => {
        expect(
            helps(
                [
                    line(ROBIN, 'fee', 0, 1n),
                    line(ROBIN, 'announcement-deposit', 0, 1n),
                    line(TREASURY, 'proxy-deposit', 0, 1n),
                    line(ROBIN, 'pure-deposit', 0, 1n),
                    line(ROBIN, 'refund', 0, 1n),
                    line(ROBIN, 'fee', 1, 1n),
                ],
                ['announce', 'execute-announced']
            )
        ).toEqual([
            ['Fee now · announcement', null],
            ['Fee later · when it runs', 'fee-later'],
            ['Announcement deposit', 'announcement-deposit'],
            ['Proxy deposit', 'proxy-deposit'],
            ['Pure proxy deposit', 'pure-deposit'],
            ['Returned to Robin', null],
            ['Total fees', null],
            ['Paid from', null],
        ]);
        expect(
            helps(
                [line(ALICE, 'fee', 0, 1n), line(ALICE, 'multisig-deposit', 0, 1n)],
                ['open-multisig']
            )
        ).toEqual([
            ['Fee now · opening', 'fee-now-opening'],
            ['Multisig deposit', 'multisig-deposit'],
            ['Paid from', null],
        ]);
    });
});

describe('what a costs card shows (Swap)', () => {
    const row = (label: string, kind: 'fee' | 'deposit' | 'refund' | 'total' | 'payer') => ({
        label,
        value: '1',
        kind,
    });
    const rows = [
        row('Fee now · announcement', 'fee'),
        row('Fee later · when it runs', 'fee'),
        row('Announcement deposit', 'deposit'),
        row('Total fees', 'total'),
        row('Paid from', 'payer'),
    ];

    it('folded: the deposit stays in sight, the fees summed, the payer last', () => {
        const shape = costCardShape(rows, false);
        expect(shape.title).toBe('Costs');
        expect(shape.parts.map(part => part.label)).toEqual(['Announcement deposit']);
        expect(shape.total).toBe(true);
        expect(shape.payer.map(part => part.label)).toEqual(['Paid from']);
    });

    it('unfolded: every part, its own total never twice', () => {
        const shape = costCardShape(rows, true);
        expect(shape.parts.map(part => part.label)).toEqual([
            'Fee now · announcement',
            'Fee later · when it runs',
            'Announcement deposit',
        ]);
        expect(shape.total).toBe(true);
    });

    it('one fee unfolded is not restated as its total; fees only: "Fees"', () => {
        const shape = costCardShape([row('Network fee', 'fee')], true);
        expect(shape.title).toBe('Fees');
        expect(shape.total).toBe(false);
    });
});

describe('payers when a later fee is run by whoever runs it', () => {
    it('the later line never counts as a second payer', () => {
        const lines = [line(ROBIN, 'fee', 0, 1n), line(TREASURY, 'fee', 1, 1n)];
        const shown = routeCostRows({
            lines,
            stages: ['announce', 'execute-announced'],
            labelOf,
            networkHelp: 'send-network-fee',
        });
        expect(shown.find(entry => entry.kind === 'payer')?.value).toBe('Robin');
        expect(shown[0].note).toBeUndefined();
    });
});

describe('a multisig announcing as a delegate', () => {
    it('marks only the exact future source and shows its incremental snapshot top-up', () => {
        const amount = { ...line(TREASURY, 'intent-spend', 0, 50n), phase: 'future' as const };
        const deposit = { ...line(TREASURY, 'pure-deposit', 0, 100n), phase: 'future' as const };
        const otherDeposit = { ...deposit, id: deposit.id + ':second' };
        const futureFee = { ...line(ROBIN, 'fee', 1, 20n), phase: 'future' as const };
        const shown = routeCostRows({
            lines: [line(ROBIN, 'fee', 0, 10n), amount, deposit, otherDeposit, futureFee],
            stages: ['open-multisig', 'execute-announced'],
            labelOf,
            withAmount: true,
            warnings: [
                {
                    kind: 'shortfall',
                    account: TREASURY,
                    rao: 30n,
                    source: amount,
                    reason: 'future',
                },
                {
                    kind: 'shortfall',
                    account: TREASURY,
                    rao: 100n,
                    source: otherDeposit,
                    reason: 'future',
                },
                {
                    kind: 'shortfall',
                    account: ROBIN,
                    rao: 20n,
                    source: futureFee,
                    reason: 'future',
                },
            ],
        });
        expect(shown.filter(row => row.warning)).toHaveLength(3);
        expect(shown.find(row => row.kind === 'amount')).toMatchObject({
            label: 'Amount later',
            warning: 'run-funds-short',
            note: 'Snapshot top-up for Treasury: 0.00000003 τ',
        });
        expect(shown.filter(row => row.kind === 'deposit').map(row => row.warning)).toEqual([
            undefined,
            'run-funds-short',
        ]);
        expect(shown.find(row => row.label === 'Fee later · when it runs')).toMatchObject({
            warning: 'run-funds-short',
            note: 'Snapshot top-up for Robin: 0.00000002 τ',
        });
    });

    it('its later fee counts the wait from the last approval; a deposit it may be short of wears a (!)', () => {
        const shown = routeCostRows({
            lines: [
                line(ROBIN, 'fee', 0, 1n),
                line(ROBIN, 'fee', 1, 1n),
                line(TREASURY, 'announcement-deposit', 0, 104_000_000n),
            ],
            stages: ['open-multisig', 'execute-announced'],
            labelOf,
            networkHelp: 'send-network-fee',
            wait: '1 day',
            warnings: [
                {
                    kind: 'shortfall',
                    account: TREASURY,
                    rao: 104_000_000n,
                    source: line(TREASURY, 'announcement-deposit', 0, 104_000_000n),
                    reason: 'multisig-announcement',
                },
            ],
        });
        expect(shown.find(row => row.label === 'Fee later · when it runs')?.note).toBe(
            '1 day after the last approval, paid by whoever runs it'
        );
        expect(shown.find(row => row.label === 'Announcement deposit')?.warning).toBe(
            'announcement-deposit-short'
        );
        expect(shown.filter(row => row.warning !== undefined)).toHaveLength(1);
    });
});
