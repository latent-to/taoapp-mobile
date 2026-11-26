import * as fs from 'fs';
import * as path from 'path';
import ts from 'typescript';

const src = path.join(__dirname, '..', '..');
const sources = (directory: string): string[] =>
    fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory())
            return ['__tests__', '__mocks__'].includes(entry.name) ? [] : sources(full);
        return /\.tsx$/.test(entry.name) ? [full] : [];
    });

// Call-level exceptions, never whole-file exemptions: another unsorted list in the
// same screen must still fail. The delegated sorting has its own focused unit tests.
const delegated = {
    '@/src/lib/account-name:suggestAccountName': {
        reason: 'Reads existing names to suggest one name; does not return a list.',
        state: 0,
    },
    '@/src/lib/swap/mev-selection:describeMevSelection': {
        reason: 'Produces the single MEV settings line, not rendered account rows.',
        state: 0,
    },
    '@/src/lib/ledger-devices:groupLedgerDevices': {
        reason: 'Device order is preserved; accounts inside every group are sorted by the helper.',
        state: 2,
    },
    '@/src/lib/backup-export:backupRows': {
        reason: 'Both backup sections are sorted with compareAccountsByLabel inside the helper.',
        state: 2,
    },
    '@/src/lib/route-cost-rows:routeCostRows': {
        reason: 'A route’s cost lines, each naming the account that pays or holds it; not account rows.',
        state: 0,
    },
    '@/src/lib/account-choices:accountChoices': {
        reason: 'The account picker’s accounts for a field, sorted with sortAccountsByLabel inside the helper.',
        state: 2,
    },
    '@/src/lib/backup-import:buildImportRows': {
        reason: 'Rows come from the backup; wallet accounts only mark duplicates. groupImportRows sorts them.',
        state: 0,
    },
} as const;

/**
 * Local source-flow guard, not a whole-program proof. Follow lexical bindings,
 * filters/maps, copies and memo callbacks from useWallet / WalletContext to JSX
 * children and list props. Scalar reads (find/count/join) are not account lists.
 * ConnectLedgerScreen's scan data has no wallet origin and keeps derivation order.
 */
function unsortedLists(source: string): string[] {
    const file = 'source.tsx';
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const host = ts.createCompilerHost({});
    host.getSourceFile = name => (name === file ? tree : undefined);
    const program = ts.createProgram(
        [file],
        { noResolve: true, noLib: true, jsx: ts.JsxEmit.Preserve },
        host
    );
    const checker = program.getTypeChecker();
    const declaration = (node: ts.Node) => checker.getSymbolAtLocation(node)?.declarations?.[0];
    const imported = (node: ts.Node): string => {
        const binding = declaration(node);
        if (!binding || !ts.isImportSpecifier(binding)) return '';
        const statement = binding.parent.parent.parent;
        return ts.isStringLiteral(statement.moduleSpecifier)
            ? `${statement.moduleSpecifier.text}:${(binding.propertyName ?? binding.name).text}`
            : '';
    };
    const isShared = (node: ts.Node, name: string) =>
        imported(node) === `@/src/lib/account-list:${name}`;
    // Bit flags: an unsorted branch stays unsorted even alongside a sorted branch.
    const RAW = 1,
        SORTED = 2,
        CONTEXT = 4;
    const visiting = new Set<ts.Node>();
    function flow(node: ts.Node | undefined): number {
        if (!node || visiting.has(node)) return 0;
        visiting.add(node);
        const result = inspect(node);
        visiting.delete(node);
        return result;
    }
    function inspect(node: ts.Node): number {
        if (ts.isIdentifier(node)) {
            const binding = declaration(node);
            if (binding && ts.isVariableDeclaration(binding)) return flow(binding.initializer);
            if (binding && ts.isBindingElement(binding)) {
                const owner = binding.parent.parent;
                if (ts.isVariableDeclaration(owner)) {
                    const state = flow(owner.initializer);
                    const key = (binding.propertyName ?? binding.name).getText(tree);
                    return state & CONTEXT ? (key === 'wallets' ? RAW : 0) : state;
                }
            }
            return 0;
        }
        if (ts.isPropertyAccessExpression(node)) {
            const state = flow(node.expression);
            if (node.name.text === 'wallets' && state & CONTEXT) return RAW;
            // An array's scalar properties cannot themselves be lists.
            return 0;
        }
        if (ts.isCallExpression(node)) {
            const name = node.expression.getText(tree);
            const origin = imported(node.expression);
            if (origin === '@/src/hooks/useWallet:useWallet') return CONTEXT;
            // The device's accounts as a site sees them: a list in the wallets' own order.
            if (origin === '@/src/hooks/useSiteSigners:useSiteSigners') return RAW;
            if (
                (name === 'useContext' || name === 'React.useContext') &&
                node.arguments[0] &&
                imported(node.arguments[0]) === '@/src/contexts/WalletContext:WalletContext'
            )
                return CONTEXT;
            if (origin in delegated) return delegated[origin as keyof typeof delegated].state;
            if (isShared(node.expression, 'sortAccountsByLabel'))
                return flow(node.arguments[0]) ? SORTED : 0;
            if (name === 'useMemo' || name === 'React.useMemo') return flow(node.arguments[0]);
            if (ts.isPropertyAccessExpression(node.expression)) {
                const method = node.expression.name.text;
                const receiver = flow(node.expression.expression);
                if (
                    [
                        'find',
                        'findIndex',
                        'some',
                        'every',
                        'includes',
                        'join',
                        'reduce',
                        'forEach',
                    ].includes(method)
                )
                    return 0;
                if (method === 'sort' || method === 'toSorted')
                    return receiver
                        ? node.arguments[0] && isShared(node.arguments[0], 'compareAccountsByLabel')
                            ? SORTED
                            : RAW
                        : 0;
                if (method === 'reverse' || method === 'toReversed') return receiver ? RAW : 0;
                if (['filter', 'map', 'flatMap', 'slice', 'concat'].includes(method))
                    return (
                        receiver |
                        node.arguments.reduce((state, argument) => state | flow(argument), 0)
                    );
            }
            // Unknown wrappers cannot silently certify an account collection as sorted.
            return node.arguments.reduce((state, argument) => state | flow(argument), 0) & ~CONTEXT;
        }
        if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return flow(node.body);
        if (ts.isBlock(node)) {
            let state = 0;
            const returns = (child: ts.Node) => {
                if (ts.isReturnStatement(child)) state |= flow(child.expression);
                else if (!ts.isFunctionLike(child)) ts.forEachChild(child, returns);
            };
            ts.forEachChild(node, returns);
            return state;
        }
        if (ts.isConditionalExpression(node)) return flow(node.whenTrue) | flow(node.whenFalse);
        if (ts.isBinaryExpression(node)) {
            return [
                ts.SyntaxKind.QuestionQuestionToken,
                ts.SyntaxKind.BarBarToken,
                ts.SyntaxKind.AmpersandAmpersandToken,
            ].includes(node.operatorToken.kind)
                ? flow(node.left) | flow(node.right)
                : 0;
        }
        if (
            ts.isParenthesizedExpression(node) ||
            ts.isAsExpression(node) ||
            ts.isNonNullExpression(node) ||
            ts.isSpreadElement(node)
        )
            return flow(node.expression);
        if (ts.isArrayLiteralExpression(node))
            return node.elements.reduce((state, element) => state | flow(element), 0);
        return 0;
    }
    const failures = new Set<string>();
    const check = (node: ts.Node) => {
        if (flow(node) & RAW) failures.add(node.getText(tree));
    };
    const hasJsx = (node: ts.Node): boolean =>
        ts.isJsxElement(node) ||
        ts.isJsxSelfClosingElement(node) ||
        ts.isJsxFragment(node) ||
        !!ts.forEachChild(node, child => hasJsx(child) || undefined);
    function visit(node: ts.Node) {
        if (ts.isReturnStatement(node) && node.expression) {
            let owner: ts.Node | undefined = node.parent;
            while (owner && !ts.isFunctionLike(owner)) owner = owner.parent;
            const name =
                owner && ts.isFunctionDeclaration(owner)
                    ? owner.name?.text
                    : owner && ts.isVariableDeclaration(owner.parent)
                      ? owner.parent.name.getText(tree)
                      : undefined;
            if (name && /^[A-Z]/.test(name)) check(node.expression);
        }
        if (ts.isJsxExpression(node) && node.expression) {
            if (
                !ts.isJsxAttribute(node.parent) ||
                ['data', 'items', 'accounts', 'rows', 'sections'].includes(
                    node.parent.name.getText(tree)
                )
            )
                check(node.expression);
        }
        if (
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            ['map', 'flatMap'].includes(node.expression.name.text) &&
            node.arguments.some(hasJsx)
        )
            check(node.expression.expression);
        ts.forEachChild(node, visit);
    }
    visit(tree);
    return [...failures];
}

const prelude = `
import { useWallet } from '@/src/hooks/useWallet';
import { WalletContext } from '@/src/contexts/WalletContext';
import { suggestAccountName } from '@/src/lib/account-name';
import { describeMevSelection } from '@/src/lib/swap/mev-selection';
import { sortAccountsByLabel, compareAccountsByLabel } from '@/src/lib/account-list';
`;

it.each([
    'return wallets.map(renderRow)',
    'return <View>{wallets.map(w => <Row label={w.label} />)}</View>',
    'const rows = wallets.filter(canSign); return <FlatList data={rows} />',
    'const rows = useMemo(() => wallets.filter(canSign).map(w => ({ ...w })), [wallets]); return <View>{rows.map(renderRow)}</View>',
    'const rows = [...wallets]; return <FlatList data={rows} />',
    'const rows = wallets.map(w => <Row label={w.label} />); return <View>{rows}</View>',
    'const unused = sortAccountsByLabel(wallets); return <FlatList data={wallets} />',
    'return <FlatList data={ready ? sortAccountsByLabel(wallets) : wallets} />',
    'return <FlatList data={sortAccountsByLabel(wallets).reverse()} />',
])('rejects an unsorted account render: %s', body => {
    expect(
        unsortedLists(`${prelude} function Screen() { const { wallets } = useWallet(); ${body} }`)
            .length
    ).toBeGreaterThan(0);
});

it.each([
    'const wallet = useWallet(); return <FlatList data={wallet.wallets.filter(canSign)} />',
    'const wallet = useContext(WalletContext); return <FlatList data={wallet?.wallets ?? []} />',
    'const { wallets: accounts } = useWallet(); return <View>{accounts.map(renderRow)}</View>',
])('follows context and wallet aliases: %s', body => {
    expect(unsortedLists(`${prelude} function Screen() { ${body} }`).length).toBeGreaterThan(0);
});

it.each([
    'return <View>{sortAccountsByLabel(wallets).filter(canSign).map(renderRow)}</View>',
    'const rows = useMemo(() => { return [...wallets].sort(compareAccountsByLabel); }, [wallets]); return <FlatList data={rows} />',
    'const label = suggestAccountName(wallets.map(w => w.label)); return <Text>{label}</Text>',
    'const line = describeMevSelection(wallets.map(w => ({ label: w.label }))); return <Text>{line}</Text>',
    'return <Text>{wallets.length}{wallets.find(matches)?.label}</Text>',
    'return <Text>{wallets.map(w => w.label).join(", ")}</Text>',
    'return <FlatList data={scannedAccounts} extraData={wallets} renderItem={({ item }) => <Row added={wallets.some(w => w.address === item.address)} />} />',
])('accepts sorting or a non-list use: %s', body => {
    expect(
        unsortedLists(`${prelude} function Screen() { const { wallets } = useWallet(); ${body} }`)
    ).toEqual([]);
});

it('checks lexical bindings and shared helper imports, not just matching text', () => {
    expect(
        unsortedLists(`${prelude}
        function Good() { const { wallets } = useWallet(); const rows = sortAccountsByLabel(wallets); return <FlatList data={rows} />; }
        function Bad() { const { wallets } = useWallet(); const rows = wallets; return <FlatList data={rows} />; }
    `)
    ).toEqual(['rows']);
    expect(
        unsortedLists(`import { useWallet } from '@/src/hooks/useWallet';
        const sortAccountsByLabel = value => value;
        function Bad() { const { wallets } = useWallet(); return <FlatList data={sortAccountsByLabel(wallets)} />; }
    `)
    ).toHaveLength(1);
});

it('routes rendered wallet collections throughout src through shared account sorting', () => {
    const violations = sources(src).flatMap(file =>
        unsortedLists(fs.readFileSync(file, 'utf8')).map(expression => ({
            file: path.relative(src, file),
            expression,
        }))
    );
    expect(violations).toEqual([]);
});

it.each([
    ['DappProposalSheet', 'signers'],
    ['DappSiteSheet', 'rows'],
])('catches removal of sorting from %s', (name, list) => {
    const source = fs.readFileSync(path.join(src, 'components', 'dapp', `${name}.tsx`), 'utf8');
    const withoutSort = source.replace(
        'sortAccountsByLabel(listed.map(entry => entry.wallet))',
        'listed.map(entry => entry.wallet)'
    );
    expect(withoutSort).not.toBe(source);
    expect(unsortedLists(withoutSort)).toContain(list);
});
