/**
 * The gap under a page's or a sheet's title is the title's own: the header's inset, the
 * sheet's title gap. Whatever is drawn first under it — the next block, the block inside it,
 * a component's own root — adds no space above itself, and a page never stacks its title in
 * a column whose gap would add some. Read from the source: the first boxes any branch may
 * draw under every `ScreenHeader`, `ActionSearchHeader` and `BottomModal` title.
 */
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

const src = path.join(__dirname, '../..');
const HEADERS = new Set(['ScreenHeader', 'ActionSearchHeader']);
const ABOVE = /^(paddingTop|marginTop|paddingVertical|marginVertical|padding|margin)$/;
const BELOW = /^(paddingBottom|marginBottom|paddingVertical|marginVertical|padding|margin)$/;
const STACK_GAP = /^(gap|rowGap)$/;
const DEPTH = 3;

/** What may stay, each with why it is not a gap of the page's own. */
const KEPT: Record<string, string> = {
    'components/SubnetAboutModal.tsx emptyBlock paddingVertical':
        'the subtitle is the first box; the block after it keeps its own',
    'components/savant/ChatInterface.tsx listContent paddingTop': 'zero',
    'components/savant/SessionHistory.tsx emptyContainer paddingVertical':
        'an empty state centred in the page',
    'components/savant/SessionHistory.tsx listContent paddingVertical': 'zero',
    'components/ui/LoadingState.tsx overlay paddingVertical':
        'a loading state centred in its block',
    'components/ui/LoadingState.tsx fill paddingVertical': 'a loading state centred in its block',
    'components/ui/LoadingState.tsx inline paddingVertical': 'a loading state centred in its sheet',
    'components/ui/PageMessage.tsx page paddingVertical': 'a page’s only words, centred in it',
    'components/AlertsModal.tsx loadingContainer paddingVertical': 'a loading state, centred',
    'components/AlertsModal.tsx permissionPrompt paddingVertical':
        'a prompt centred in the sheet, like its loading state',
    'components/AlertsModal.tsx addAlertForm padding': 'a filled card’s inside',
    'screens/WalletScreen.tsx sortOption paddingVertical':
        'a list row’s inside, at the touch height',
    'components/AlertsModal.tsx addAlertButton paddingVertical': 'a filled button’s inside',
    'components/AccountSheet.tsx empty paddingVertical': 'an empty line, centred in the list',
    'components/AccountSheet.tsx error marginTop': 'an error, after the list it reports on',
    'components/AccountActionsSheet.tsx error paddingTop': 'an error, after the rows',
    'components/swap/SwapPositionPicker.tsx empty paddingVertical':
        'an empty line, centred in the list',
    'components/swap/SwapSidePicker.tsx empty paddingVertical':
        'an empty line, centred in the list (first where no free balance stands above)',
    'components/swap/SwapValidatorPicker.tsx empty paddingVertical':
        'an empty line, centred in the list',
    'components/swap/SwapSidePicker.tsx row paddingVertical': 'a row’s inside, under the header',
    'screens/ValidatorsScreen.tsx apyCard paddingVertical': 'the summary row’s inside',
    'components/SettingsRow.tsx row paddingVertical': 'a list row’s inside, at the row height',
    'screens/PendingScreen.tsx content paddingTop':
        'air under the header before the first account heading (2026-10-22)',
    'components/pending/PendingItemView.tsx row paddingVertical':
        'a list row’s inside, at the row height',
    'components/ui/InlineNotice.tsx row paddingVertical': 'a filled notice’s inside',
    'components/ReceiveModal.tsx qrContainer paddingVertical':
        'the reach of the QR’s pulse ring, which would run under the title (2026-10-27)',
    'components/swap/DetailsGroup.tsx row paddingVertical':
        'a details row’s inside, the rhythm of every details block',
    'components/swap/DetailsGroup.tsx totalRow marginTop':
        'the sum rule over a total, which a group never draws on its first row',
    'components/swap/DetailsGroup.tsx totalRow paddingTop':
        'the sum rule over a total, which a group never draws on its first row',
    'components/ui/AddressCard.tsx card padding': 'a filled card’s inside',
    'screens/onboarding/RestoreBackupScreen.tsx card padding': 'a filled card’s inside',
    'screens/onboarding/RestoreBackupScreen.tsx failureBlock padding': 'a filled card’s inside',
    'screens/SubnetAdminScreen.tsx empty paddingTop':
        'inside its section, clear of the caption the section draws first',
    'screens/IdentityEditScreen.tsx contentUnderRow paddingTop':
        'under the account row, drawn only where the row is (as Buy into basket steps off it)',
    'screens/MyValidatorsScreen.tsx contentUnderRow paddingTop':
        'under the account row, drawn only where the row is (as Coldkey identity steps off it)',
    'screens/LockedStakeScreen.tsx contentUnderRow paddingTop':
        'under the account row, drawn only where the row is (as My validators steps off it)',
    'screens/SubnetAdminScreen.tsx contentUnderRow paddingTop':
        'under the account row, drawn only where the row is (as Coldkey identity steps off it)',
    'components/ui/SegmentedControl.tsx tab paddingVertical':
        'a filled control’s inside, at the touch height',
    'components/ui/FilterChips.tsx chip paddingVertical':
        'a filled control’s inside, at the touch height',
    'components/ui/FilterChips.tsx row marginTop':
        'the top line’s touch reach, taken back from the header’s gap: net zero',
    'components/ui/FilterChips.tsx content paddingTop':
        'the top line’s touch reach, taken back from the header’s gap: net zero',
    'components/ui/RawBytes.tsx card paddingVertical': 'a filled card’s inside: the share’s bytes',
};

/**
 * The wallet setup stack takes the gutter off the one screen top (`useScreenTopInset`), and
 * each of its pages pads by the gutter: the title lands where every other page's does.
 */
const WALLET_SETUP_GUTTER = [
    'screens/onboarding/CreateAccountScreen.tsx content padding',
    'screens/onboarding/ImportAccountScreen.tsx content padding',
    'screens/onboarding/RestoreBackupScreen.tsx content padding',
    'screens/onboarding/WalletSetupPinScreen.tsx container padding',
    'screens/onboarding/WatchAccountScreen.tsx content padding',
    'screens/wallet/ConnectLedgerScreen.tsx pinnedHeader paddingTop',
];
for (const gutter of WALLET_SETUP_GUTTER) {
    KEPT[`${gutter} (above the title)`] =
        'the wallet setup stack leaves the gutter out of its top inset; this puts it back';
}

/**
 * A tab root's title sits in the pinned band, whose hairline closes the band itself. Where
 * the first content box is bare text (More's and Settings' captions), it starts the one
 * title gap below the line; a first box with visual weight of its own sits right under it.
 * The value is pinned to `appLayout.titleGap` exactly in review-layout-regressions
 * ("one gap under every title").
 */
const BANDED_TAB_ROOTS = [
    'screens/MoreScreen.tsx content paddingTop',
    'screens/SettingsScreen.tsx content paddingTop',
];
for (const banded of BANDED_TAB_ROOTS) {
    KEPT[banded] = 'a tab root under the pinned band: the title gap under its hairline';
}

function sources(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
        return /\.tsx$/.test(entry.name) ? [full] : [];
    });
}

type Jsx = ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment;
const isJsx = (node: ts.Node): node is Jsx =>
    ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node);

interface Parsed {
    file: string;
    sf: ts.SourceFile;
    styles: Map<string, ts.ObjectLiteralExpression[]>;
}
const parsed = new Map<string, Parsed>();
function parse(file: string): Parsed {
    const known = parsed.get(file);
    if (known) return known;
    const sf = ts.createSourceFile(
        file,
        fs.readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
    );
    const styles = new Map<string, ts.ObjectLiteralExpression[]>();
    (function visit(node: ts.Node) {
        if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.initializer)) {
            const key = node.name.getText(sf);
            styles.set(key, [...(styles.get(key) ?? []), node.initializer]);
        }
        ts.forEachChild(node, visit);
    })(sf);
    const result = { file: path.relative(src, file), sf, styles };
    parsed.set(file, result);
    return result;
}

const tagOf = (node: ts.JsxElement | ts.JsxSelfClosingElement, sf: ts.SourceFile) =>
    (ts.isJsxElement(node) ? node.openingElement : node).tagName.getText(sf);
const attributesOf = (node: ts.JsxElement | ts.JsxSelfClosingElement) =>
    (ts.isJsxElement(node) ? node.openingElement : node).attributes.properties;

/** What a name means where it is used: the nearest enclosing declaration of it. */
function declared(name: string, from: ts.Node): ts.Node | undefined {
    for (let scope: ts.Node | undefined = from.parent; scope; scope = scope.parent) {
        if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
        for (const statement of scope.statements) {
            if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) {
                return statement;
            }
            if (!ts.isVariableStatement(statement)) continue;
            for (const declaration of statement.declarationList.declarations) {
                if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
                    return declaration.initializer;
                }
            }
        }
    }
    return undefined;
}
/** What a local name or call stands for: an element held in a variable, a function's return. */
function standsFor(expr: ts.Expression): ts.Expression[] {
    const fn = ts.isIdentifier(expr)
        ? declared(expr.text, expr)
        : ts.isCallExpression(expr)
          ? (ts.isIdentifier(expr.expression) && declared(expr.expression.text, expr)) ||
            expr.arguments[0]
          : undefined;
    if (!fn) return [];
    if (ts.isIdentifier(expr)) return ts.isExpression(fn) ? [fn] : [];
    if (!ts.isFunctionLike(fn) || !('body' in fn) || !fn.body) return [];
    if (!ts.isBlock(fn.body)) return [fn.body as ts.Expression];
    const returned: ts.Expression[] = [];
    (function visit(node: ts.Node) {
        if (ts.isReturnStatement(node) && node.expression) returned.push(node.expression);
        if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
    })(fn.body);
    return returned;
}
function jsxRoots(expr: ts.Expression | undefined, hops = 0): Jsx[] {
    if (!expr || hops > DEPTH) return [];
    if (ts.isParenthesizedExpression(expr)) return jsxRoots(expr.expression, hops);
    if (isJsx(expr)) return [expr];
    if (ts.isConditionalExpression(expr)) {
        return [...jsxRoots(expr.whenTrue, hops), ...jsxRoots(expr.whenFalse, hops)];
    }
    if (ts.isBinaryExpression(expr)) return jsxRoots(expr.right, hops);
    return standsFor(expr).flatMap(meant => jsxRoots(meant, hops + 1));
}
function alwaysDrawn(expr: ts.Expression, hops = 0): boolean {
    if (hops > DEPTH) return false;
    if (ts.isParenthesizedExpression(expr)) return alwaysDrawn(expr.expression, hops);
    if (ts.isConditionalExpression(expr)) {
        return alwaysDrawn(expr.whenTrue, hops) && alwaysDrawn(expr.whenFalse, hops);
    }
    if (isJsx(expr)) return true;
    // A list mapped from data may draw nothing at all.
    if (ts.isCallExpression(expr) && !ts.isIdentifier(expr.expression)) return false;
    const meant = standsFor(expr);
    return meant.length > 0 && meant.every(each => alwaysDrawn(each, hops + 1));
}
/** Every child that may be the first one drawn: past a component that may draw nothing. */
function firstChildren(children: readonly ts.Node[], at: Parsed): Jsx[] {
    const out: Jsx[] = [];
    for (const child of children) {
        if (ts.isJsxText(child)) continue;
        if (isJsx(child)) {
            out.push(child);
            if (ts.isJsxFragment(child) || !componentRoots(tagOf(child, at.sf), at)?.mayBeEmpty) {
                return out;
            }
            continue;
        }
        if (ts.isJsxExpression(child) && child.expression) {
            out.push(...jsxRoots(child.expression));
            if (alwaysDrawn(child.expression)) return out;
        }
    }
    return out;
}
const childrenOf = (node: ts.Node): readonly ts.Node[] =>
    ts.isJsxElement(node) || ts.isJsxFragment(node)
        ? node.children.filter(child => !(ts.isJsxText(child) && !child.getText().trim()))
        : [];

/**
 * The sheet a style is read from — `s.key`, `styles(colors).key`, `styles.key` — as the
 * declaration of its factory in this file; 'imported' for a shared helper (`textStyles`), and
 * undefined when it cannot be told, which falls back to every style of that name in the file.
 */
function sheetOf(expr: ts.Expression): ts.Node | 'imported' | undefined {
    let held: ts.Expression | undefined = expr;
    if (ts.isIdentifier(held)) {
        const initializer = declared(held.text, held);
        if (!initializer || !ts.isExpression(initializer)) return undefined;
        held = initializer;
    }
    if (ts.isCallExpression(held) && ts.isIdentifier(held.expression)) {
        if (held.expression.text === 'memoStyles') return held;
        const factory = declared(held.expression.text, held);
        return factory ?? 'imported';
    }
    if (ts.isCallExpression(held) && /StyleSheet\.create$/.test(held.expression.getText())) {
        return held;
    }
    return undefined;
}
function objectsIn(sheet: ts.Node, key: string): ts.ObjectLiteralExpression[] {
    const found: ts.ObjectLiteralExpression[] = [];
    (function visit(node: ts.Node) {
        if (
            ts.isPropertyAssignment(node) &&
            node.name.getText() === key &&
            ts.isObjectLiteralExpression(node.initializer)
        ) {
            found.push(node.initializer);
        }
        ts.forEachChild(node, visit);
    })(sheet);
    return found;
}

/** The style keys a JSX node names, and any inline style properties it sets. */
function styleProps(
    node: ts.JsxElement | ts.JsxSelfClosingElement,
    { sf, styles }: Parsed,
    names: RegExp
): { key: string; prop: string }[] {
    const found: { key: string; prop: string }[] = [];
    for (const attribute of attributesOf(node)) {
        if (!ts.isJsxAttribute(attribute) || !attribute.initializer) continue;
        if (!/^(style|contentContainerStyle)$/.test(attribute.name.getText(sf))) continue;
        const text = attribute.initializer.getText(sf);
        const named: { key: string; objects: ts.ObjectLiteralExpression[] }[] = [];
        (function visit(node: ts.Node) {
            if (ts.isPropertyAccessExpression(node)) {
                const key = node.name.text;
                const sheet = sheetOf(node.expression);
                if (sheet !== 'imported') {
                    named.push({
                        key,
                        objects: sheet ? objectsIn(sheet, key) : (styles.get(key) ?? []),
                    });
                }
            }
            ts.forEachChild(node, visit);
        })(attribute.initializer);
        for (const { key, objects } of named) {
            for (const object of objects) {
                for (const property of object.properties) {
                    const prop = property.name?.getText(sf) ?? '';
                    if (ts.isPropertyAssignment(property) && names.test(prop)) {
                        found.push({ key, prop });
                    }
                }
            }
        }
        for (const [, prop] of text.matchAll(/\b(\w+)\s*:/g)) {
            if (names.test(prop)) found.push({ key: 'inline', prop });
        }
    }
    return found;
}

/** A component imported from this app: the file it lives in and the roots it returns. */
function componentRoots(
    tag: string,
    { sf, file }: Parsed
): { at: Parsed; roots: Jsx[]; mayBeEmpty: boolean } | null {
    if (!/^[A-Z]\w*$/.test(tag)) return null;
    for (const statement of sf.statements) {
        if (!ts.isImportDeclaration(statement)) continue;
        const names = statement.importClause?.namedBindings;
        const imported =
            statement.importClause?.name?.text === tag ||
            (names !== undefined &&
                ts.isNamedImports(names) &&
                names.elements.some(element => element.name.text === tag));
        if (!imported) continue;
        const specifier = (statement.moduleSpecifier as ts.StringLiteral).text;
        const base = specifier.startsWith('@/src/')
            ? path.join(src, specifier.slice('@/src/'.length))
            : specifier.startsWith('.')
              ? path.join(src, path.dirname(file), specifier)
              : null;
        if (!base) return null;
        const target = [`${base}.tsx`, path.join(base, 'index.tsx')].find(fs.existsSync);
        if (!target) return null;
        const at = parse(target);
        let declaration: ts.Node | undefined;
        (function visit(node: ts.Node) {
            if (declaration) return;
            if (
                (ts.isFunctionDeclaration(node) && node.name?.text === tag) ||
                (ts.isVariableDeclaration(node) && node.name.getText(at.sf) === tag)
            ) {
                declaration = node;
                return;
            }
            ts.forEachChild(node, visit);
        })(at.sf);
        if (!declaration) return null;
        const roots: Jsx[] = [];
        let mayBeEmpty = false;
        (function visit(node: ts.Node) {
            if (ts.isReturnStatement(node) && node.expression) {
                roots.push(...jsxRoots(node.expression));
                if (node.expression.kind === ts.SyntaxKind.NullKeyword) mayBeEmpty = true;
            }
            if (!ts.isFunctionDeclaration(node) || node === declaration)
                ts.forEachChild(node, visit);
        })(declaration);
        return { at, roots, mayBeEmpty };
    }
    return null;
}

function inspectFirst(node: Jsx, at: Parsed, depth: number, findings: string[]) {
    if (depth > DEPTH) return;
    // A fragment or a context provider draws no box of its own.
    if (ts.isJsxFragment(node) || /^((React\.)?Fragment|\w+\.Provider)$/.test(tagOf(node, at.sf))) {
        for (const child of firstChildren(childrenOf(node), at))
            inspectFirst(child, at, depth, findings);
        return;
    }
    for (const { key, prop } of styleProps(node, at, ABOVE)) {
        findings.push(`${at.file} ${key} ${prop}`);
    }
    const tag = tagOf(node, at.sf);
    if (/^[A-Z]\w*$/.test(tag)) {
        const component = componentRoots(tag, at);
        for (const root of component?.roots ?? []) {
            if (ts.isJsxFragment(root)) continue;
            for (const { key, prop } of styleProps(root, component!.at, ABOVE)) {
                findings.push(`${component!.at.file} ${key} ${prop}`);
            }
        }
    }
    for (const child of firstChildren(childrenOf(node), at))
        inspectFirst(child, at, depth + 1, findings);
}

/** Out of the branches that choose a node: the `{…}` slot it is drawn in, or the node. */
function slotOf(node: ts.Node): ts.Node {
    let slot = node;
    while (
        ts.isParenthesizedExpression(slot.parent) ||
        ts.isConditionalExpression(slot.parent) ||
        ts.isBinaryExpression(slot.parent)
    ) {
        slot = slot.parent;
    }
    return ts.isJsxExpression(slot.parent) ? slot.parent : slot;
}
/** Where a node held in a variable is drawn: every `{name}` slot that means that variable. */
function placesOf(node: ts.Node, sf: ts.SourceFile): ts.Node[] {
    const slot = slotOf(node);
    const held = slot.parent;
    if (!ts.isVariableDeclaration(held) || !ts.isIdentifier(held.name)) return [slot];
    const name = held.name.text;
    const places: ts.Node[] = [];
    (function visit(each: ts.Node) {
        if (
            ts.isJsxExpression(each) &&
            each.expression &&
            ts.isIdentifier(each.expression) &&
            each.expression.text === name &&
            declared(name, each) === held.initializer
        ) {
            places.push(each);
        }
        ts.forEachChild(each, visit);
    })(sf);
    return places;
}

function inspectTitle(header: ts.JsxElement | ts.JsxSelfClosingElement, at: Parsed): string[] {
    const tag = tagOf(header, at.sf);
    const findings: string[] = [];
    for (const place of placesOf(header, at.sf)) {
        // The title's block: the band it sits in, or a wrapper holding only it.
        let block = place;
        const parent = block.parent;
        if (
            ts.isJsxElement(parent) &&
            (tagOf(parent, at.sf) === 'PinnedHeaderBand' ||
                (tagOf(parent, at.sf) === 'View' && childrenOf(parent).length === 1))
        ) {
            block = slotOf(parent);
            for (const { key, prop } of styleProps(parent, at, BELOW)) {
                findings.push(`${at.file} ${key} ${prop}`);
            }
            for (const { key, prop } of styleProps(parent, at, ABOVE)) {
                findings.push(`${at.file} ${key} ${prop} (above the title)`);
            }
        }
        const column = block.parent;
        if (!ts.isJsxElement(column) && !ts.isJsxFragment(column)) {
            findings.push(`${at.file} ${tag} (a title not drawn in a JSX column)`);
            continue;
        }
        const siblings = childrenOf(column);
        const after = siblings.slice(siblings.indexOf(block) + 1);
        if (ts.isJsxElement(column)) {
            if (siblings.indexOf(block) === 0) {
                for (const { key, prop } of styleProps(column, at, ABOVE)) {
                    findings.push(`${at.file} ${key} ${prop} (above the title)`);
                }
            }
            if (after.length > 0) {
                for (const { key, prop } of styleProps(column, at, STACK_GAP)) {
                    findings.push(`${at.file} ${key} ${prop} (a column holding the title)`);
                }
            }
        }
        for (const first of firstChildren(after, at)) inspectFirst(first, at, 1, findings);
    }
    return findings;
}

function titleFindings(file: string): string[] {
    const at = parse(file);
    const findings: string[] = [];
    (function visit(node: ts.Node) {
        if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
            const tag = tagOf(node, at.sf);
            if (HEADERS.has(tag)) findings.push(...inspectTitle(node, at));
            if (tag === 'BottomModal' && ts.isJsxElement(node)) {
                for (const first of firstChildren(childrenOf(node), at)) {
                    inspectFirst(first, at, 1, findings);
                }
            }
        }
        ts.forEachChild(node, visit);
    })(at.sf);
    return findings;
}

const titled = sources(src).filter(file => {
    if (/components\/(ui\/(ScreenHeader|ActionSearchHeader)|BottomModal)\.tsx$/.test(file)) {
        return false;
    }
    return /<(ScreenHeader|ActionSearchHeader|BottomModal)\b/.test(fs.readFileSync(file, 'utf8'));
});

describe('the first box under a title', () => {
    it('is read on every titled page and sheet', () => {
        expect(titled.length).toBeGreaterThan(50);
    });

    it.each(titled.map(file => path.relative(src, file)))('adds no gap of its own in %s', file => {
        const unexpected = [...new Set(titleFindings(path.join(src, file)))].filter(
            finding => !(finding in KEPT)
        );
        expect(unexpected).toEqual([]);
    });

    // The stack's inset and the screens it hosts are drawn in wallet-setup-transition.test.ts.
    it.each(WALLET_SETUP_GUTTER)('puts back only the gutter the setup stack left out: %s', kept => {
        const [file, key, prop] = kept.split(' ');
        const values = (parse(path.join(src, file)).styles.get(key) ?? []).flatMap(object =>
            object.properties.filter(
                (property): property is ts.PropertyAssignment =>
                    ts.isPropertyAssignment(property) && property.name.getText() === prop
            )
        );
        expect(values.map(value => value.initializer.getText())).toEqual(['layout.screenPadding']);
    });

    it('keeps no exception that no longer matches anything', () => {
        const seen = new Set(titled.flatMap(titleFindings));
        expect(Object.keys(KEPT).filter(kept => !seen.has(kept))).toEqual([]);
    });
});
