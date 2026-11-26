import fs from 'fs';
import path from 'path';
import ts from 'typescript';

// These files place the page/sheet controls. Vertical centering (translateY and
// the sheet close button's top) is independent of the horizontal inset contract.
const headerChrome = [
    'components/ui/ScreenHeader.tsx',
    'components/ui/IdentityHeader.tsx',
    'components/ui/ActionSearchHeader.tsx',
    'components/ui/HeaderIconButton.tsx',
    'components/BottomModal.tsx',
];
function edgePlacementViolations(source: string): string[] {
    const tree = ts.createSourceFile(
        'chrome.tsx',
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
    );
    const violations: string[] = [];
    function visit(node: ts.Node) {
        if (
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.MinusToken &&
            /\btouchTarget\b/.test(node.left.getText(tree))
        ) {
            violations.push(node.getText(tree));
        }
        if (
            ts.isPropertyAssignment(node) &&
            /^(margin.*|left|right|start|end|translateX)$/.test(node.name.getText(tree))
        ) {
            function negative(value: ts.Node) {
                if (
                    ts.isPrefixUnaryExpression(value) &&
                    value.operator === ts.SyntaxKind.MinusToken
                ) {
                    violations.push(node.getText(tree));
                }
                ts.forEachChild(value, negative);
            }
            negative(node.initializer);
        }
        ts.forEachChild(node, visit);
    }
    visit(tree);
    return violations;
}

it.each(headerChrome)(
    'forbids negative edge placement and target-minus-glyph arithmetic in %s',
    file => {
        expect(
            edgePlacementViolations(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'))
        ).toEqual([]);
    }
);

it.each([
    'const actions = { right: -(componentSizes.touchTarget - spacing.lg) / 2 };',
    'const actions = { marginRight: -12 };',
    'const actions = { right: -spacing.md };',
    'const close = { right: layout.screenPadding - (componentSizes.touchTarget - spacing.lg) / 2 };',
    'const collapsedRight = count * width - (componentSizes.touchTarget - spacing.lg) / 2;',
])('rejects an edge-placement regression: %s', source => {
    expect(edgePlacementViolations(source).length).toBeGreaterThan(0);
});

// A row's own inset and its `flush` forms are drawn in sheet-row-layout; each list chosen by
// its checkboxes stands its rows on the start edge, the line between them edge to edge, as
// drawn in its own harness (2026-10-27). Those lists, and only they, say `start`.
it('lets only the lists chosen by checkboxes stand their rows on the start edge', () => {
    const checkboxLists = [
        'components/SettingsDevAccounts.tsx',
        // Both site sheets draw one shared row (SiteAccountChoiceRow).
        'components/dapp/DappSheetParts.tsx',
        'screens/BackupExportScreen.tsx',
        'screens/onboarding/RestoreBackupScreen.tsx',
        'screens/PickAccountsScreen.tsx',
        'screens/wallet/ConnectLedgerScreen.tsx',
    ];
    const sources = (dir: string): string[] =>
        fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
            return entry.name.endsWith('.tsx') ? [full] : [];
        });
    const root = path.join(__dirname, '../..');
    for (const full of sources(root)) {
        const file = path.relative(root, full);
        const source = fs.readFileSync(full, 'utf8');
        if (!checkboxLists.includes(file))
            expect([file, /flush="start"/.test(source)]).toEqual([file, false]);
        // No account row is pulled out by a wrapper of its own any more.
        expect([file, /style=\{s\.flatRow\}>\s*<AccountListRow/.test(source)]).toEqual([
            file,
            false,
        ]);
    }
});

// A tab root's title sits in the pinned band; how far its first box stands under it is drawn
// in each one's own harness (settings-screens, market-screen-feeds, metrics-tab,
// market-rankings-gesture, on-chain-subnet-list, subnets-screen-gate; More's in more-screen).
// A screen that starts drawing the band joins this list, and that rule, on purpose.
it('holds every tab root drawn under the band to that rule', () => {
    const read = (file: string) => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
    const banded = ['screens', 'backendless'].flatMap(dir =>
        fs
            .readdirSync(path.join(__dirname, '../..', dir), { recursive: true })
            .map(String)
            .filter(file => /\.tsx$/.test(file) && !file.includes('__tests__'))
            .map(file => `${dir}/${file}`)
            .filter(file => read(file).includes('<PinnedHeaderBand>'))
    );
    expect(banded.sort()).toEqual([
        'backendless/MetricsScreen.tsx',
        'backendless/OnChainSubnetList.tsx',
        'screens/MarketScreen.tsx',
        'screens/MoreScreen.tsx',
        // Only in the pane beside the Settings map, in the map's band (settings-screens).
        'screens/SettingsPageScreen.tsx',
        'screens/SettingsScreen.tsx',
        'screens/SubnetsScreen/index.tsx',
    ]);
});
