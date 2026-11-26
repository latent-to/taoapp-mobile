import * as fs from 'fs';
import * as path from 'path';
import ts from 'typescript';

const src = path.join(__dirname, '..', '..');
const sources = (directory: string): string[] =>
    fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            return ['__tests__', '__mocks__'].includes(entry.name) ? [] : sources(full);
        }
        return /\.[jt]sx?$/.test(entry.name) ? [full] : [];
    });

// Only named, harmless Linking methods may leave this module. Reject exporting the
// object or extracting a method, since either can hide a later openURL call.
function bypassesHelper(source: string): boolean {
    const tree = ts.createSourceFile(
        'source.tsx',
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
    );
    const names = new Set<string>();
    for (const statement of tree.statements) {
        if (
            !ts.isImportDeclaration(statement) ||
            !ts.isStringLiteral(statement.moduleSpecifier) ||
            statement.moduleSpecifier.text !== 'react-native'
        )
            continue;
        const bindings = statement.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) {
            for (const binding of bindings.elements) {
                if ((binding.propertyName ?? binding.name).text === 'Linking')
                    names.add(binding.name.text);
            }
        }
    }
    let bypass = false;
    const allowed = new Set(['canOpenURL', 'openSettings', 'getInitialURL', 'addEventListener']);
    function visit(node: ts.Node) {
        if (ts.isIdentifier(node) && names.has(node.text) && !ts.isImportSpecifier(node.parent)) {
            const access = node.parent;
            if (!(
                ts.isPropertyAccessExpression(access) &&
                access.expression === node &&
                allowed.has(access.name.text) &&
                ts.isCallExpression(access.parent) &&
                access.parent.expression === access
            ))
                bypass = true;
        }
        ts.forEachChild(node, visit);
    }
    visit(tree);
    return bypass;
}

it.each([
    'Linking.openURL(url)',
    "Linking['openURL'](url)",
    'const { openURL } = Linking; openURL(url)',
    'open(Linking)',
    'const open = Linking.openURL',
    'const { openURL: open } = Linking',
])('rejects a Linking bypass: %s', body => {
    expect(bypassesHelper("import { Linking } from 'react-native'; " + body)).toBe(true);
});
it('detects aliased imports', () => {
    expect(bypassesHelper("import { Linking as links } from 'react-native'; use(links)")).toBe(
        true
    );
});
it('allows explicit non-opening operations', () => {
    expect(
        bypassesHelper(
            "import { Linking } from 'react-native'; Linking.canOpenURL(url); Linking.openSettings()"
        )
    ).toBe(false);
});
it('keeps URL opening inside the shared link helper', () => {
    const bypasses = sources(src).filter(
        file =>
            file !== path.join(src, 'lib', 'open-link.ts') &&
            bypassesHelper(fs.readFileSync(file, 'utf8'))
    );
    expect(bypasses.map(file => path.relative(src, file))).toEqual([]);
});
