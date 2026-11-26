/**
 * Every account drawn as a row or a block wears its badge before the address — Watch, Dev,
 * Ledger — so a list never makes a watched or a lent account look like one held here.
 */
import * as fs from 'fs';
import * as path from 'path';
import { backupRowSource } from '@/src/lib/backup-import';
import { describeAccountBadge } from '@/src/components/ui/AccountBadge';

jest.mock('@/src/components/icons', () => ({ Icon: 'Feather' }));
jest.mock('@/src/components/ui/ArcSpinner', () => ({ ArcSpinner: 'ArcSpinner' }));

const src = path.join(__dirname, '..', '..');
const read = (file: string) => fs.readFileSync(path.join(src, file), 'utf8');

function tsxFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : tsxFiles(full);
        return full.endsWith('.tsx') ? [path.relative(src, full)] : [];
    });
}

/** Each `<Name …>` opening tag in a source, its props read to the `>` outside every `{…}`. */
function openingTags(source: string, name: string): string[] {
    const tags: string[] = [];
    const start = new RegExp(`<${name}\\b`, 'g');
    for (let match = start.exec(source); match; match = start.exec(source)) {
        let depth = 0;
        let end = match.index + 1;
        for (; end < source.length; end++) {
            const char = source[end];
            if (char === '{') depth++;
            else if (char === '}') depth--;
            else if (char === '>' && depth === 0) break;
        }
        tags.push(source.slice(match.index, end + 1));
    }
    return tags;
}

/**
 * The account rows and blocks that wear no badge on purpose: [file, the props that pick the
 * tag out, why]. Anything else drawn without one fails the scan below.
 */
const UNBADGED: readonly (readonly [string, string, string])[] = [
    ['components/AccountSheet.tsx', 'label="Portfolio"', 'the sum of every account, not one'],
    ['components/RelayAccountList.tsx', 'label="TAOApp relay"', 'TAO.app’s relay, not an account'],
    [
        'components/SettingsDevAccounts.tsx',
        'address={devAccountAddress(',
        'every row is a dev account: a Dev on each says only the page’s title',
    ],
    [
        'components/swap/SwapPositionPicker.tsx',
        'label="All positions"',
        'every position, not an account',
    ],
    ['components/swap/SwapPositionPicker.tsx', 'address={position.hotkey}', 'a validator’s hotkey'],
    ['screens/MyValidatorsScreen.tsx', 'address={entry.hotkey}', 'a validator’s hotkey'],
    ['components/PositionSheet.tsx', 'address={validator.hotkey}', 'a validator’s hotkey'],
    [
        'screens/PortfolioScreen.tsx',
        'label={`Dust accounts (${entry.count})`}',
        'the folded group of dust accounts, not an account',
    ],
    [
        'screens/onboarding/CreateAccountScreen.tsx',
        'address={pending?.address ?? null}',
        'the key being made here: a key on this phone wears no badge',
    ],
    [
        'screens/onboarding/ImportAccountScreen.tsx',
        'address={address} loading={deriving}',
        'the key being imported here: a key on this phone wears no badge',
    ],
    [
        'screens/wallet/ConnectLedgerScreen.tsx',
        'address={account.address}',
        'the Ledger’s accounts not saved yet, on the Ledger screen, beside a checkbox and a rename button',
    ],
    [
        'screens/wallet/ConnectLedgerScreen.tsx',
        'address={saved.address} label={saved.label}',
        'the account being reconnected: always a Ledger account, on the Ledger screen',
    ],
    [
        'screens/wallet/ConnectLedgerScreen.tsx',
        'label={ledgerDeviceLabel(device)}',
        'a device, not an account',
    ],
    [
        'components/proxy/CallPath.tsx',
        'address={address} label={label}',
        'a step of a signing route: any chain address, not an account held here',
    ],
    [
        'components/call/CallFace.tsx',
        'address={address} label={label}',
        'an account a call names: any chain address, not an account held here',
    ],
    [
        'screens/PendingItemScreen.tsx',
        'address={address} label={labelOf(account)}',
        'a side of an announcement: any chain address, not an account held here',
    ],
    [
        'screens/AccountOperationScreen.tsx',
        'address={accountSs58(params.delegate)}',
        'the delegate of an on-chain relation: any chain address, not an account held here',
    ],
    [
        'screens/AccountOperationScreen.tsx',
        'key={`${relation.delegate}-${relation.proxyType}-${relation.delay}`}',
        'an on-chain proxy relation: any chain address, not an account held here',
    ],
    [
        'screens/MultisigCreateScreen.tsx',
        'address={derived} label="MULTISIG ADDRESS"',
        'the multisig address being derived, named by the card’s own title',
    ],
    [
        'screens/PureAddExistingScreen.tsx',
        'address={delegate} label={labelOf(relation.delegate)}',
        'an on-chain proxy relation: any chain address, not an account held here',
    ],
];

/** Every `<AccountBadge …>` drawn in the app, its props on one line, by file. */
const badgeTags = () =>
    tsxFiles(src)
        .filter(file => file !== 'components/ui/AccountBadge.tsx')
        .flatMap(file =>
            openingTags(read(file), 'AccountBadge').map(tag => ({
                file,
                tag: tag.replace(/\s+/g, ' '),
            }))
        );

/** A backup's accounts are read from its file, not from a network: they wear no Proxy mark. */
const UNMARKED = ['screens/BackupExportScreen.tsx', 'screens/onboarding/RestoreBackupScreen.tsx'];
/** The two fields that draw a Ledger's state, each only where that account signs. */
const LEDGER_STATE = ['components/AccountChoiceField.tsx', 'components/AccountHeaderRow.tsx'];

describe('the badge on every account row', () => {
    it('marks every account the chain holds relations for, but a backup’s', () => {
        const tags = badgeTags();
        expect(tags.length).toBeGreaterThan(20);
        for (const { file, tag } of tags) {
            if (UNMARKED.includes(file)) expect(tag).not.toContain('proxyMark');
            // The two fields build the badge once, for the drawing and the words alike.
            else if (tag.includes('{...badge}'))
                expect(read(file)).toMatch(
                    /proxyMark: proxyMarks\((wallet\.activeWallet|account)\)/
                );
            else expect(`${file}: ${tag}`).toContain('proxyMark=');
        }
    });

    it('draws a Ledger’s state only in a field of a screen where that account signs', () => {
        for (const { file, tag } of badgeTags()) {
            if (/connected|ledgerConnection/.test(tag)) expect(LEDGER_STATE).toContain(file);
        }
        // Which account signs in each field, and the headers above what their account signs,
        // are drawn in account-choice-field, import-proxy-screen and account-header-row.
    });

    it('lets no caller but the header name a badge’s form', () => {
        // Beside an address the badge is icons: the row turns its caption's badge to icons
        // itself (account-list-row-a11y, "draws the badge beside the address as icons") and the
        // header draws its own so (account-header-row, "draws it beside the address as icons").
        // Anywhere else a form named by hand would be a second rule.
        for (const { file, tag } of badgeTags()) {
            if (file !== 'components/AccountHeaderRow.tsx') expect(tag).not.toContain('form=');
        }
    });

    it('draws every other account row and block with its badge', () => {
        const unexplained: string[] = [];
        const used = new Set<number>();
        for (const file of tsxFiles(src)) {
            const source = read(file);
            for (const tag of [
                ...openingTags(source, 'AccountListRow'),
                ...openingTags(source, 'AddressCard'),
            ]) {
                if (tag.includes('badge=')) continue;
                const flat = tag.replace(/\s+/g, ' ');
                const known = UNBADGED.findIndex(
                    ([where, props]) => where === file && flat.includes(props)
                );
                if (known < 0) unexplained.push(`${file}: ${flat.slice(0, 80)}`);
                else used.add(known);
            }
        }
        expect(unexplained).toEqual([]);
        // An exclusion whose row has gone, or now wears a badge, leaves the list.
        expect(UNBADGED.filter((_, index) => !used.has(index))).toEqual([]);
    });

    it('draws a restored account with the source it will have here', () => {
        expect(backupRowSource('watch_only')).toBe('viewonly');
        expect(backupRowSource('ledger')).toBe('ledger');
        expect(backupRowSource('dev')).toBe('dev');
        // A key wears no badge; kinds this phone keeps no account of have none to wear.
        for (const kind of ['software', 'qr_signer', 'multisig', 'pure_proxy'] as const) {
            expect(backupRowSource(kind)).toBeNull();
        }
        expect(describeAccountBadge({ source: 'viewonly' }, false)?.label).toBe('Watch');
        expect(describeAccountBadge({ source: 'ledger' }, false)?.label).toBe('Ledger');
        expect(describeAccountBadge({ source: 'dev' }, false)?.label).toBe('Dev');
    });

    it('never writes a comment as text inside JSX, where React Native renders it raw', () => {
        // A `//` line right after a tag is a string child: outside <Text> it crashes.
        const commentAsText = /(?<!=)>[ \t]*\n(?:[ \t]*\n)*[ \t]*\/\//;
        expect(commentAsText.test('<>\n    // The same row\n')).toBe(true);
        expect(commentAsText.test('</View>\n\n    // a note\n')).toBe(true);
        expect(commentAsText.test('onPress={() =>\n    // a note\n')).toBe(false);
        expect(tsxFiles(src).filter(file => commentAsText.test(read(file)))).toEqual([]);
    });
});
