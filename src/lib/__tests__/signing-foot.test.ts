/**
 * Between a form's "Transaction details" row and its signing control stands only what must be
 * seen before signing (docs/ui-rules.md, "The signing foot"). Each element there is listed with
 * why it stays; anything new between them fails here and goes to the sheet or the control.
 */
import * as fs from 'fs';
import * as path from 'path';

const root = path.join(__dirname, '..', '..', '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

/** The source between the details row and the slider, comments out. */
function foot(file: string, row: string): string {
    const source = read(file);
    const from = source.indexOf(`<${row}`);
    const to = source.indexOf('<SwipeToConfirm', from);
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    return source.slice(from, to).replace(/\/\*[\s\S]*?\*\//g, '');
}

const testIDs = (source: string) =>
    [
        ...source.matchAll(
            /<(InlineNotice|AppButton)\b[\s\S]*?testID=(?:"([^"]+)"|\{`?([^`}]+)`?\})/g
        ),
    ].map(match => `${match[1]}:${match[2] ?? match[3]}`);

describe('the signing foot', () => {
    it('Swap keeps there only what must be seen before the slide', () => {
        expect(testIDs(foot('src/components/swap/SwapForm.tsx', 'SwapTransactionDetails'))).toEqual(
            [
                // A command: the repeat of the call already waiting.
                'AppButton:swap-route-repeat',
                // The control itself when a signer must be chosen.
                'AppButton:swap-route-face',
            ]
        );
    });

    it('Send keeps there only what must be seen before the slide', () => {
        expect(testIDs(foot('src/screens/SendScreen.tsx', 'SendTransactionDetails'))).toEqual([
            'AppButton:send-repeat',
            'AppButton:send-route-face',
        ]);
    });
});

/** Every screen with a signing slider. */
const HOSTS = [
    'src/components/swap/SwapForm.tsx',
    'src/screens/SendScreen.tsx',
    'src/screens/BasketBuyScreen.tsx',
    'src/screens/ClaimRootScreen.tsx',
    'src/screens/IdentityEditScreen.tsx',
    'src/screens/LockActionScreen.tsx',
    'src/screens/PendingItemScreen.tsx',
    'src/screens/AccountOperationScreen.tsx',
    'src/components/dapp/DappTransactionSheet.tsx',
    'src/components/dapp/DappMessageSheet.tsx',
    'src/components/proxy/RedGrantSheet.tsx',
];
/** What a slider says and does, which only `useSigningSlider` decides. */
const FACE = [
    'slideLabel',
    'releaseLabel',
    'labelTone',
    'onBlockedPress',
    'accessibilityHint',
    'disabled',
    'held',
];

describe('every signing slider', () => {
    it.each(HOSTS)('takes its whole face from useSigningSlider in %s', file => {
        const source = read(file);
        const faces = [...source.matchAll(/const (\w+) = useSigningSlider\(/g)].map(m => m[1]);
        expect(faces.length).toBeGreaterThan(0);
        const sliders = [...source.matchAll(/<SwipeToConfirm\b[\s\S]*?\/>/g)].map(m => m[0]);
        expect(sliders.length).toBeGreaterThan(0);
        for (const slider of sliders) {
            for (const prop of FACE) {
                const value = new RegExp(`\\b${prop}=\\{(\\w+)\\.${prop}\\}`).exec(slider);
                // Written once, as the face's own field — never a value picked here.
                expect([file, prop, value !== null && faces.includes(value[1])]).toEqual([
                    file,
                    prop,
                    true,
                ]);
                expect([file, prop, slider.split(`${prop}=`).length - 1]).toEqual([file, prop, 1]);
            }
        }
    });
});

/** The stretch above a slider: from a marker on the page to the slider after it. */
function above(file: string, marker: string): string {
    const source = read(file);
    const from = source.indexOf(marker);
    const to = source.indexOf('<SwipeToConfirm', from);
    expect([file, marker, from > -1 && to > from]).toEqual([file, marker, true]);
    return source.slice(from, to).replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('above every other signing slider', () => {
    // Hosts with no "Transaction details" sheet: information is the one line above the slider;
    // an error never is (docs/ui-rules.md, "The signing foot").
    it.each([
        // The account held, an outcome that may still land, what a blocker means; the risk.
        ['src/screens/BasketBuyScreen.tsx', 'label="Paid out as"', ['InlineNotice:basket-notice']],
        // A claim that may still land.
        ['src/screens/ClaimRootScreen.tsx', '<ScreenFooter', ['InlineNotice:ClaimRootMessage']],
        // An update that may still land.
        [
            'src/screens/IdentityEditScreen.tsx',
            '<ScreenFooter',
            ['InlineNotice:identity-issue-notice'],
        ],
        // The account held, an attempt not confirmed yet, or the irreversibility the chosen
        // form carries (a move's conviction reset, a perpetual lock).
        ['src/screens/LockActionScreen.tsx', 'label="Network fee"', ['InlineNotice:lock-notice']],
        // What the reviewed step does; the step's lines above the actions it stops, which stand
        // there only with no slider (the review taken down).
        [
            'src/screens/PendingItemScreen.tsx',
            'testID="pending-route"',
            [
                'InlineNotice:pending-runs-now',
                'InlineNotice:pending-approvals-dropped',
                'InlineNotice:pending-approve-unseen',
                'InlineNotice:pending-settling',
                'InlineNotice:pending-checking',
                'InlineNotice:pending-account-settling',
                'InlineNotice:pending-error',
            ],
        ],
        [
            'src/screens/AccountOperationScreen.tsx',
            'testID="operation-route"',
            [
                'InlineNotice:operation-rides',
                'InlineNotice:operation-float-short',
                'InlineNotice:operation-stale',
                'InlineNotice:operation-error',
                'InlineNotice:operation-settling',
            ],
        ],
        // Why the signer must be chosen; a refused request has Reject, not a slider.
        [
            'src/components/dapp/DappTransactionSheet.tsx',
            "answer?.kind === 'refuse' ? null",
            ['InlineNotice:dapp-tx-route-reason'],
        ],
        [
            'src/components/dapp/DappTransactionSheet.tsx',
            'isShieldWrapper ?',
            ['InlineNotice:dapp-tx-encrypted'],
        ],
        ['src/components/dapp/DappMessageSheet.tsx', 'const footer = reading.ok', []],
        ['src/components/proxy/RedGrantSheet.tsx', '<DetailsGroup title="What it can do">', []],
    ])('%s keeps there only its information lines', (file, marker, kept) => {
        // Commands (Choose signer, Cancel, Back) are controls, not notices.
        expect(testIDs(above(file, marker)).filter(id => id.startsWith('InlineNotice:'))).toEqual(
            kept
        );
    });

    // An operation page opened for another account than the active one says so on its slider,
    // never in a line above it: drawn in removal-wait-wiring.test.ts ("Account operation, opened
    // for one account").

    it('decides no cause outside src/lib', () => {
        for (const file of HOSTS) {
            expect([file, /\bcause: '/.test(read(file))]).toEqual([file, false]);
        }
    });
});
