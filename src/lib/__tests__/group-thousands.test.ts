/**
 * Every figure that is only read groups its thousands one way, whatever the phone's
 * language; the amount fields and anything read back as a number stay ungrouped.
 */
import * as path from 'path';
import { groupThousands } from '../group-thousands';
import { formatPortfolioNumber, formatCompactNumber } from '../format-utils';
import { formatTaoUsdPresentation } from '../currency-preference';
import { formatFeeAmount } from '../fee-breakdown';
import { formatRaoDown, formatSwapAmount, raoToTaoString } from '../swap/amount';
import { formatUsdAmount } from '../swap/usd-mode';
import { ratioOfNumber } from '../swap/rational';
import { USD_META } from '../fiat-currencies';
import { appSources, scanGroupedFigures, type GroupedFlow } from './grouped-figure-flow';

describe('groupThousands', () => {
    it.each([
        ['0', '0'],
        ['999.999999', '999.999999'],
        ['1000', '1,000'],
        ['242076.43', '242,076.43'],
        ['1234567.123456789', '1,234,567.123456789'],
        ['-1234.5', '-1,234.5'],
        ['$1234.56', '$1,234.56'],
        ['≈ $12345', '≈ $12,345'],
        ['τ 1234.000001', 'τ 1,234.000001'],
        ['Selling 12345.6 to close', 'Selling 12,345.6 to close'],
        ['1.23e-7', '1.23e-7'],
        ['.123456', '.123456'],
        ['—', '—'],
        ['', ''],
    ])('%s → %s', (input, output) => {
        expect(groupThousands(input)).toBe(output);
    });

    it('groups the whole part only, never the decimals', () => {
        expect(groupThousands('1.000000001')).toBe('1.000000001');
        expect(groupThousands('1000.0001234')).toBe('1,000.0001234');
    });
});

describe('the shown figures group their thousands', () => {
    it('in tokens and dollars alike', () => {
        expect(formatRaoDown(242_076_430_000_000n)).toBe('242,076.43');
        expect(formatSwapAmount(1234.5)).toBe('1,234.5');
        expect(formatFeeAmount(1_234_000_000_000n)).toBe('1,234 τ');
        expect(
            formatTaoUsdPresentation({
                taoAmount: 1234.5,
                taoUsdPrice: 400,
                isUsdMode: false,
                fiat: USD_META,
                fxNumber: 1,
            })
        ).toBe('1,234.5000 τ');
        expect(
            formatTaoUsdPresentation({
                taoAmount: 1234.5,
                taoUsdPrice: 400,
                isUsdMode: true,
                fiat: USD_META,
                fxNumber: 1,
            })
        ).toBe('$493,800.00');
        expect(formatCompactNumber(1.5e15, USD_META)).toBe('$1,500.00T');
        // A known zero keeps its sign, as every other figure beside it does.
        expect(formatCompactNumber(0, USD_META)).toBe('$0');
        expect(formatCompactNumber(0, false)).toBe('0');
    });

    it('one style whatever the phone is set to', () => {
        expect(formatPortfolioNumber(242076.43, USD_META, 2)).toBe('$242,076.43');
        expect(formatPortfolioNumber(1234.5, false, 4)).toBe('1,234.5000');
    });

    it('while what a field holds or a sum reads back stays a plain number', () => {
        expect(raoToTaoString(242_076_430_000_000n)).toBe('242076.43');
        expect(formatUsdAmount('1234', ratioOfNumber(400)!, 'down', 2)).toBe('493600.00');
    });
});

/**
 * Offenders, never whole-file exemptions: `file|sink|code` of a flow the scan reports that is
 * right as it is, with the reason. Empty today. A key that matches nothing fails the test, so
 * a fixed flow cannot leave a stale pass behind.
 */
const GROUPED_FLOW_EXCEPTIONS: Readonly<Record<string, string>> = {};

describe('a grouped figure never reaches a field or a number read', () => {
    const scan = scanGroupedFigures(appSources(path.join(__dirname, '..', '..', '..')));
    const key = (flow: GroupedFlow) => `${flow.file}|${flow.sink}|${flow.code}`;

    it('anywhere in the app: a field’s value, a draft, the form’s amount, a parsed figure', () => {
        const offenders = scan.flows
            .filter(flow => !(key(flow) in GROUPED_FLOW_EXCEPTIONS))
            .map(flow => `${flow.file}:${flow.line} ${flow.sink}: ${flow.code}`);
        expect(offenders).toEqual([]);
        const used = new Set(scan.flows.map(key));
        expect(Object.keys(GROUPED_FLOW_EXCEPTIONS).filter(entry => !used.has(entry))).toEqual([]);
    });

    it('follows every formatter that groups, whatever it is called, and only those', () => {
        expect(scan.formatters).toEqual(
            expect.arrayContaining([
                'src/lib/group-thousands.ts#groupThousands',
                'src/lib/format-utils.ts#formatPortfolioNumber',
                'src/lib/swap/amount.ts#formatRaoDown',
                'src/lib/swap/usd-mode.ts#formatHoldingFigure',
                'src/lib/swap/usd-mode.ts#fiatEstimateText',
                'src/lib/fee-breakdown.ts#formatFeeAmount',
                'src/lib/currency-preference.ts#formatTaoUsdPresentation',
            ])
        );
        // What a field holds or a sum reads back is built by these, and they never group.
        for (const plain of [
            'src/lib/swap/amount.ts#raoToTaoString',
            'src/lib/swap/usd-mode.ts#formatUsdAmount',
            'src/lib/swap/usd-mode.ts#minimumStakeFill',
            'src/hooks/useUsdAmountEntry.ts#useUsdAmountEntry',
        ]) {
            expect(scan.formatters).not.toContain(plain);
        }
    });
});

describe('the grouped-figure scan', () => {
    const flowsIn = (files: Record<string, string>) =>
        scanGroupedFigures(
            Object.entries(files).map(([file, text]) => ({ path: file, text }))
        ).flows.map(flow => `${flow.file}:${flow.line} ${flow.sink}`);
    const GROUPING = {
        'src/lib/group-thousands.ts':
            'export function groupThousands(figure: string): string { return figure; }',
        // A formatter that groups under another name, re-exported under a third.
        'src/lib/money.ts': [
            "import { groupThousands as group } from './group-thousands';",
            'export const money = (rao: bigint) => `${group(String(rao))} τ`;',
            'export function plain(rao: bigint) { return String(rao); }',
        ].join('\n'),
        'src/lib/index.ts': "export { money as shownMoney, plain } from './money';",
    };

    it('finds a grouped figure in a field, through aliases, re-exports, hooks and wrappers', () => {
        expect(
            flowsIn({
                ...GROUPING,
                'src/components/Field.tsx': [
                    "import { AppTextInput } from './AppTextInput';",
                    'export function Field({ value: text }: { value: string }) {',
                    '    return <AppTextInput value={text} />;',
                    '}',
                ].join('\n'),
                'src/hooks/useEntry.ts': [
                    "import { shownMoney, plain } from '@/src/lib';",
                    'export function useEntry(rao: bigint) {',
                    '    const value = shownMoney(rao);',
                    '    const raw = plain(rao);',
                    '    return { value, raw };',
                    '}',
                ].join('\n'),
                'src/screens/Screen.tsx': [
                    "import { Field } from '@/src/components/Field';",
                    "import { useEntry } from '@/src/hooks/useEntry';",
                    'export function Screen() {',
                    '    const { value: shown, raw } = useEntry(1n);',
                    '    return (<>',
                    '        <Field value={raw} />',
                    '        <Field value={shown} />',
                    '        <Row value={shown} />',
                    '    </>);',
                    '}',
                ].join('\n'),
            })
        ).toEqual(['src/screens/Screen.tsx:7 field <Field value>']);
    });

    it('finds one read back as a number, written into the amount, or kept as a draft', () => {
        expect(
            flowsIn({
                ...GROUPING,
                'src/lib/read.ts': [
                    'export const sizeOf = (text: string) => parseFloat(text);',
                    'export const sumOf = (text: string) => text.length;',
                ].join('\n'),
                'src/screens/Flows.ts': [
                    "import { groupThousands } from '@/src/lib/group-thousands';",
                    "import { sizeOf, sumOf } from '@/src/lib/read';",
                    'export function flows(dispatch: any, fill: any, rao: bigint) {',
                    '    const shown = groupThousands(String(rao));',
                    '    sizeOf(shown);',
                    '    sumOf(shown);',
                    "    dispatch({ type: 'setAmount', value: shown });",
                    "    dispatch({ type: 'setLabel', label: shown });",
                    '    fill(String(rao), shown);',
                    '    return { usdFigure: `${shown}` };',
                    '}',
                ].join('\n'),
            })
        ).toEqual([
            'src/screens/Flows.ts:5 read as a number by sizeOf()',
            'src/screens/Flows.ts:7 form action value',
            'src/screens/Flows.ts:9 written into the amount by fill()',
            'src/screens/Flows.ts:10 draft field usdFigure',
        ]);
    });

    it('takes the platform’s grouping for what it is too', () => {
        expect(
            flowsIn({
                'src/screens/Platform.ts': [
                    "const digits = new Intl.NumberFormat('en-US');",
                    'export function platform(setAmount: any, value: number) {',
                    '    setAmount(digits.format(value));',
                    '    setAmount(value.toLocaleString());',
                    '    setAmount(String(value));',
                    '}',
                ].join('\n'),
            })
        ).toEqual([
            'src/screens/Platform.ts:3 written into the amount by setAmount()',
            'src/screens/Platform.ts:4 written into the amount by setAmount()',
        ]);
    });
});
