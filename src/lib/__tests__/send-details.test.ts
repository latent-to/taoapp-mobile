import { sendRouteDetails, sendTotalRao } from '../send-details';
import type { PublicKeyHex } from '../proxy-relations';
import type { CostLine } from '../route-costs';

const SENDER = '0x01' as PublicKeyHex;
const DELEGATE = '0x02' as PublicKeyHex;
const line = (account: PublicKeyHex, kind: CostLine['kind'], rao: bigint, stage = 0): CostLine => ({
    id: `${account}:${kind}:${stage}`,
    phase: stage === 0 ? 'current' : 'future',
    account,
    kind,
    stage,
    rao,
});

describe('sendTotalRao', () => {
    it('adds the network fee to the amount, to the rao', () => {
        expect(sendTotalRao({ amountRao: 1_000_000_001n, feeRao: 123_457n })).toBe(1_000_123_458n);
    });

    it('has no total while the fee is unknown', () => {
        expect(sendTotalRao({ amountRao: 5n, feeRao: null })).toBeNull();
    });

    it('needs no total when another account on the route pays every fee', () => {
        expect(
            sendTotalRao({
                amountRao: 5n,
                route: {
                    lines: [line(SENDER, 'intent-spend', 5n), line(DELEGATE, 'fee', 7n)],
                    stages: ['submit'],
                    sender: SENDER,
                },
            })
        ).toBeNull();
    });

    it('adds only what the sender pays now: no deposit, no fee paid later', () => {
        expect(
            sendTotalRao({
                amountRao: 5n,
                route: {
                    lines: [
                        line(SENDER, 'fee', 7n, 0),
                        line(SENDER, 'announcement-deposit', 100n, 0),
                        line(SENDER, 'fee', 11n, 1),
                        line(DELEGATE, 'fee', 13n, 0),
                    ],
                    stages: ['announce', 'execute-announced'],
                    sender: SENDER,
                },
            })
        ).toBe(12n);
    });
});

/** True when some array inside holds a bigint — what React's development build throws on. */
const holdsBigintArray = (value: unknown, seen = new Set<unknown>()): boolean => {
    if (typeof value !== 'object' || value === null || seen.has(value)) return false;
    seen.add(value);
    const items = Array.isArray(value) ? value : Object.values(value);
    if (Array.isArray(value) && value.some(item => typeof item === 'bigint')) return true;
    return items.some(item => holdsBigintArray(item, seen));
};

describe('sendRouteDetails', () => {
    // A plan as the route hook gives it: with stage fees, a bigint array, beside the route.
    const plan = {
        stageFees: [7n],
        route: {
            hops: [{ kind: 'multisig', multisig: 'M', signatory: 'S' }],
            accounts: [SENDER, DELEGATE],
            stages: [{ kind: 'submit' }],
        },
        costs: { lines: [line(DELEGATE, 'fee', 7n)], warnings: [] },
    } as unknown as Parameters<typeof sendRouteDetails>[0]['plan'];

    it('moves the exact amount-source warning to Amount without repeating it in Costs', () => {
        const amount = line(SENDER, 'intent-spend', 1_000n, 1);
        const deposit = line(SENDER, 'announcement-deposit', 30n, 1);
        const costs: Parameters<typeof sendRouteDetails>[0]['plan']['costs'] = {
            intentRunsNow: false,
            byAccount: new Map(),
            blocks: [],
            lines: [line(DELEGATE, 'fee', 7n), amount, deposit],
            warnings: [
                {
                    kind: 'shortfall',
                    account: SENDER,
                    rao: 1_000n,
                    source: amount,
                    reason: 'future',
                },
                { kind: 'shortfall', account: SENDER, rao: 30n, source: deposit, reason: 'future' },
            ],
        };
        const input = {
            plan: { ...plan, costs },
            amountRao: 1_000n,
            sender: SENDER,
            labelOf: () => 'Treasury',
            thresholdOf: () => null,
        };
        const details = sendRouteDetails(input);
        expect(details.amountFunding).toMatchObject({
            warning: 'run-funds-short',
            note: 'Snapshot top-up for Treasury: 0.000001 τ',
        });
        expect(details.costRows.some(row => row.kind === 'amount')).toBe(false);
        expect(details.costRows.find(row => row.kind === 'deposit')).toMatchObject({
            warning: 'run-funds-short',
            note: 'Snapshot top-up for Treasury: 0.00000003 τ',
        });
        expect(sendRouteDetails({ ...input, warnings: [] }).amountFunding).toBeNull();
        expect(sendRouteDetails({ ...input, warnings: [] }).costRows.some(row => row.warning)).toBe(
            false
        );
    });

    it('says the path and costs without a bigint array, so the sheet can take it as a prop', () => {
        const details = sendRouteDetails({
            plan,
            amountRao: 5n,
            sender: SENDER,
            labelOf: account => account,
            thresholdOf: () => null,
        });
        expect(holdsBigintArray(plan)).toBe(true);
        expect(holdsBigintArray(details)).toBe(false);
        expect(details.accounts).toEqual([SENDER, DELEGATE]);
        expect(details.costRows.length).toBeGreaterThan(0);
        expect(details.totalRao).toBeNull();
        // How it signs, as the route chooser says it.
        expect(details.outcome?.words).toBe('Signs now');
    });
});
