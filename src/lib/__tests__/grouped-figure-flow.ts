/**
 * Where a grouped figure ("242,076.43") flows into something that reads it back: an amount
 * field's value, a value parsed as a number, an amount written into the form, a field's
 * draft. The grouped-thousands guardrail in `group-thousands.test.ts` runs this over `src`.
 *
 * A local source-flow guard, not a whole-program proof. It parses each file on its own and:
 * - finds every function that returns a grouped figure: `groupThousands` itself, and, to a
 *   fixpoint, anything returning what one of those returns — across imports (aliases and
 *   re-exports included), hooks returning objects (per property), memo callbacks, templates,
 *   ternaries, and a grouped figure passed through any call;
 * - follows lexical bindings, destructuring and property reads from those calls;
 * - and reports a grouped value reaching a sink: the `value` of a field (`AppTextInput`,
 *   `TextInput`, and every component that hands a prop of its own to one), an argument a
 *   function reads back as a number (`taoStringToRao`, `parseFloat`, … and every function
 *   that passes its parameter to one), the `value` of a form action, a draft's fields, or an
 *   amount setter's argument.
 */
import * as fs from 'fs';
import * as path from 'path';
import ts from 'typescript';

export interface SourceText {
    /** Repository-relative, e.g. `src/hooks/useUsdAmountEntry.ts`. */
    readonly path: string;
    readonly text: string;
}

export interface GroupedFlow {
    readonly file: string;
    readonly line: number;
    /** Which kind of sink took the grouped value, and its name. */
    readonly sink: string;
    readonly code: string;
}

interface Taint {
    /** The value is, or carries, a grouped figure. */
    grouped: boolean;
    /** An object's properties that hold one. */
    props: ReadonlySet<string>;
    /** What a function value returns. */
    returns: Taint | null;
}

const CLEAN: Taint = { grouped: false, props: new Set(), returns: null };
const GROUPED: Taint = { grouped: true, props: new Set(), returns: null };

function union(a: Taint, b: Taint): Taint {
    if (a === CLEAN) return b;
    if (b === CLEAN) return a;
    return {
        grouped: a.grouped || b.grouped,
        props: new Set([...a.props, ...b.props]),
        returns: a.returns && b.returns ? union(a.returns, b.returns) : (a.returns ?? b.returns),
    };
}

function sameTaint(a: Taint | null, b: Taint | null): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return (
        a.grouped === b.grouped &&
        a.props.size === b.props.size &&
        [...a.props].every(prop => b.props.has(prop)) &&
        sameTaint(a.returns, b.returns)
    );
}

/** The seed: the one function that groups. */
const GROUPING_SEED = { file: 'src/lib/group-thousands.ts', name: 'groupThousands' };

/** Elements whose `value` is what a field holds; components that pass a prop on are added. */
const FIELD_SEED: Record<string, readonly string[]> = {
    AppTextInput: ['value', 'defaultValue'],
    TextInput: ['value', 'defaultValue'],
};

/** Functions that read a string argument back as a number; their pass-throughs are added. */
const READER_SEED: Record<string, readonly number[]> = {
    Number: [0],
    BigInt: [0],
    parseFloat: [0],
    parseInt: [0],
    taoStringToRao: [0],
    usdStringToTokenString: [0],
    resolveUsdEntry: [0, 1],
    filterAmountInput: [0],
    capInputDecimals: [0],
    leadZeroBeforePoint: [0],
    nextAmountText: [0, 1],
    applyAmountKey: [0],
    amountMaxLength: [0],
};

/** A draft's fields and the form's amount strings: whatever is written there is read back. */
const DRAFT_KEYS = new Set(['usdValue', 'usdFigure', 'tokenValue', 'amountInput', 'outputInput']);

/** Calls that write an amount or a draft: their arguments are field text. */
const AMOUNT_SETTER =
    /^(?:fill|change|onChangeValue|onChangeText|(?:set|fill|change|type|apply)\w*(?:Amount|TokenValue|Draft|Entry|Input|Key))$/;

const isFunctionLike = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node);

const calleeName = (callee: ts.Expression): string | null =>
    ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : null;

const jsxTagName = (tag: ts.JsxTagNameExpression): string =>
    ts.isPropertyAccessExpression(tag) ? tag.name.text : tag.getText();

/** One bound name: what a lookup lands on. */
type Binding =
    | { kind: 'local'; node: ts.Node; pattern?: { prop: string | null } }
    | { kind: 'import'; file: string | null; name: string }
    | { kind: 'namespace'; file: string | null }
    | { kind: 'param' };

interface FileModel {
    readonly path: string;
    readonly tree: ts.SourceFile;
    /** Scope node → names declared directly in it. */
    readonly scopes: Map<ts.Node, Map<string, Binding>>;
    /** Exported name → the local name it stands for, or a re-export. */
    readonly exports: Map<string, { local: string } | { file: string | null; name: string }>;
}

function resolveModule(from: string, specifier: string, known: ReadonlySet<string>): string | null {
    let base: string;
    if (specifier.startsWith('@/')) base = specifier.slice(2);
    else if (specifier.startsWith('.')) base = path.posix.join(path.posix.dirname(from), specifier);
    else return null;
    for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}/index.ts`,
        `${base}/index.tsx`,
    ]) {
        if (known.has(candidate)) return candidate;
    }
    return null;
}

function scopeOf(node: ts.Node): ts.Node {
    let current = node.parent;
    while (current && !isFunctionLike(current) && !ts.isSourceFile(current)) {
        current = current.parent;
    }
    return current;
}

function modelFile(source: SourceText, known: ReadonlySet<string>): FileModel {
    const kind = source.path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const tree = ts.createSourceFile(source.path, source.text, ts.ScriptTarget.Latest, true, kind);
    const scopes = new Map<ts.Node, Map<string, Binding>>();
    const exports: FileModel['exports'] = new Map();
    const declare = (scope: ts.Node, name: string, binding: Binding) => {
        let names = scopes.get(scope);
        if (!names) scopes.set(scope, (names = new Map()));
        if (!names.has(name)) names.set(name, binding);
    };
    const bindPattern = (pattern: ts.BindingName, scope: ts.Node, owner: ts.Node) => {
        if (ts.isIdentifier(pattern)) {
            declare(scope, pattern.text, { kind: 'local', node: owner });
            return;
        }
        for (const element of pattern.elements) {
            if (ts.isOmittedExpression(element)) continue;
            if (!ts.isIdentifier(element.name)) continue;
            const prop = ts.isObjectBindingPattern(pattern)
                ? element.propertyName && ts.isIdentifier(element.propertyName)
                    ? element.propertyName.text
                    : element.name.text
                : null;
            declare(scope, element.name.text, { kind: 'local', node: owner, pattern: { prop } });
        }
    };
    const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
            const file = resolveModule(source.path, node.moduleSpecifier.text, known);
            const clause = node.importClause;
            if (clause?.name)
                declare(tree, clause.name.text, { kind: 'import', file, name: 'default' });
            const bindings = clause?.namedBindings;
            if (bindings && ts.isNamespaceImport(bindings)) {
                declare(tree, bindings.name.text, { kind: 'namespace', file });
            } else if (bindings) {
                for (const element of bindings.elements) {
                    declare(tree, element.name.text, {
                        kind: 'import',
                        file,
                        name: (element.propertyName ?? element.name).text,
                    });
                }
            }
        } else if (
            ts.isExportDeclaration(node) &&
            node.exportClause &&
            ts.isNamedExports(node.exportClause)
        ) {
            const file =
                node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
                    ? resolveModule(source.path, node.moduleSpecifier.text, known)
                    : undefined;
            for (const element of node.exportClause.elements) {
                const local = (element.propertyName ?? element.name).text;
                exports.set(
                    element.name.text,
                    file === undefined ? { local } : { file, name: local }
                );
            }
        } else if (ts.isFunctionDeclaration(node) && node.name) {
            declare(scopeOf(node), node.name.text, { kind: 'local', node });
            if (node.modifiers?.some(mod => mod.kind === ts.SyntaxKind.ExportKeyword)) {
                exports.set(node.name.text, { local: node.name.text });
            }
        } else if (ts.isVariableDeclaration(node)) {
            bindPattern(node.name, scopeOf(node), node);
            const statement = node.parent?.parent;
            if (
                ts.isIdentifier(node.name) &&
                statement &&
                ts.isVariableStatement(statement) &&
                statement.modifiers?.some(mod => mod.kind === ts.SyntaxKind.ExportKeyword)
            ) {
                exports.set(node.name.text, { local: node.name.text });
            }
        } else if (ts.isParameter(node)) {
            const fn = node.parent;
            const names: string[] = [];
            const collect = (name: ts.BindingName) => {
                if (ts.isIdentifier(name)) names.push(name.text);
                else
                    for (const element of name.elements)
                        if (!ts.isOmittedExpression(element)) collect(element.name);
            };
            collect(node.name);
            for (const name of names) declare(fn, name, { kind: 'param' });
        }
        ts.forEachChild(node, visit);
    };
    visit(tree);
    return { path: source.path, tree, scopes, exports };
}

export interface GroupedFigureScan {
    readonly flows: GroupedFlow[];
    /** `file#name` of every function found to return a grouped figure. */
    readonly formatters: string[];
}

export function scanGroupedFigures(sources: readonly SourceText[]): GroupedFigureScan {
    const known = new Set(sources.map(source => source.path));
    const models = new Map(sources.map(source => [source.path, modelFile(source, known)]));
    const taints = new Map<ts.Node, Taint>();

    const lookup = (model: FileModel, at: ts.Node, name: string): Binding | null => {
        let scope: ts.Node | undefined = at;
        while (scope) {
            if (isFunctionLike(scope) || ts.isSourceFile(scope)) {
                const found = model.scopes.get(scope)?.get(name);
                if (found) return found;
            }
            scope = scope.parent;
        }
        return null;
    };

    /** The declaration an exported name stands for, re-exports followed. */
    const exported = (file: string | null, name: string, depth = 0): ts.Node | null => {
        if (file === null || depth > 8) return null;
        const model = models.get(file);
        const entry = model?.exports.get(name);
        if (!model || !entry) return null;
        if ('local' in entry) {
            const binding = model.scopes.get(model.tree)?.get(entry.local);
            if (!binding) return null;
            if (binding.kind === 'local') return binding.node;
            if (binding.kind === 'import') return exported(binding.file, binding.name, depth + 1);
            return null;
        }
        return exported(entry.file, entry.name, depth + 1);
    };

    const isSeed = (model: FileModel, node: ts.Node) =>
        model.path === GROUPING_SEED.file &&
        ts.isFunctionDeclaration(node) &&
        node.name?.text === GROUPING_SEED.name;

    const bindingTaint = (binding: Binding | null): Taint => {
        if (!binding || binding.kind === 'param' || binding.kind === 'namespace') return CLEAN;
        const node = binding.kind === 'local' ? binding.node : exported(binding.file, binding.name);
        if (!node) return CLEAN;
        const own = taints.get(node) ?? CLEAN;
        if (binding.kind !== 'local' || !binding.pattern) return own;
        const { prop } = binding.pattern;
        return own.grouped || (prop !== null && own.props.has(prop)) ? GROUPED : CLEAN;
    };

    const fileOf = (node: ts.Node) => models.get(node.getSourceFile().fileName)!;

    const returnsOf = (fn: ts.FunctionLikeDeclaration): Taint => {
        const model = fileOf(fn);
        if (isSeed(model, fn)) return GROUPED;
        if (!fn.body) return CLEAN;
        if (!ts.isBlock(fn.body)) return evaluate(fn.body);
        let result = CLEAN;
        const walk = (node: ts.Node) => {
            if (node !== fn && isFunctionLike(node)) return;
            if (ts.isReturnStatement(node) && node.expression) {
                result = union(result, evaluate(node.expression));
            }
            ts.forEachChild(node, walk);
        };
        walk(fn.body);
        return result;
    };

    const isNumberFormat = (expr: ts.Expression): boolean => {
        if (ts.isNewExpression(expr)) return expr.expression.getText() === 'Intl.NumberFormat';
        if (!ts.isIdentifier(expr)) return false;
        const binding = lookup(fileOf(expr), expr, expr.text);
        return (
            binding?.kind === 'local' &&
            ts.isVariableDeclaration(binding.node) &&
            binding.node.initializer !== undefined &&
            isNumberFormat(binding.node.initializer)
        );
    };

    const evaluate = (expr: ts.Expression): Taint => {
        if (ts.isIdentifier(expr)) return bindingTaint(lookup(fileOf(expr), expr, expr.text));
        if (
            ts.isParenthesizedExpression(expr) ||
            ts.isAsExpression(expr) ||
            ts.isNonNullExpression(expr) ||
            ts.isSatisfiesExpression(expr) ||
            ts.isTypeAssertionExpression(expr) ||
            ts.isAwaitExpression(expr) ||
            ts.isSpreadElement(expr)
        ) {
            return evaluate(expr.expression);
        }
        if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
            return { grouped: false, props: new Set(), returns: returnsOf(expr) };
        }
        if (ts.isConditionalExpression(expr)) {
            return union(evaluate(expr.whenTrue), evaluate(expr.whenFalse));
        }
        if (ts.isBinaryExpression(expr)) {
            const op = expr.operatorToken.kind;
            if (op === ts.SyntaxKind.PlusToken) {
                const both = union(evaluate(expr.left), evaluate(expr.right));
                return both.grouped ? GROUPED : CLEAN;
            }
            if (
                op === ts.SyntaxKind.QuestionQuestionToken ||
                op === ts.SyntaxKind.BarBarToken ||
                op === ts.SyntaxKind.AmpersandAmpersandToken
            ) {
                return union(evaluate(expr.left), evaluate(expr.right));
            }
            return CLEAN;
        }
        if (ts.isTemplateExpression(expr)) {
            return expr.templateSpans.some(span => evaluate(span.expression).grouped)
                ? GROUPED
                : CLEAN;
        }
        if (ts.isPropertyAccessExpression(expr)) {
            if (ts.isIdentifier(expr.expression)) {
                const binding = lookup(fileOf(expr), expr, expr.expression.text);
                if (binding?.kind === 'namespace') {
                    const node = exported(binding.file, expr.name.text);
                    return node ? (taints.get(node) ?? CLEAN) : CLEAN;
                }
            }
            const owner = evaluate(expr.expression);
            return owner.grouped || owner.props.has(expr.name.text) ? GROUPED : CLEAN;
        }
        if (ts.isElementAccessExpression(expr)) {
            return evaluate(expr.expression).grouped ? GROUPED : CLEAN;
        }
        if (ts.isObjectLiteralExpression(expr)) {
            const props = new Set<string>();
            let grouped = false;
            for (const property of expr.properties) {
                if (ts.isSpreadAssignment(property)) {
                    const spread = evaluate(property.expression);
                    spread.props.forEach(prop => props.add(prop));
                    grouped ||= spread.grouped;
                    continue;
                }
                const name =
                    property.name &&
                    (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
                        ? property.name.text
                        : null;
                const value = ts.isPropertyAssignment(property)
                    ? evaluate(property.initializer)
                    : ts.isShorthandPropertyAssignment(property)
                      ? evaluate(property.name)
                      : CLEAN;
                if (name !== null && (value.grouped || value.props.size > 0)) props.add(name);
            }
            return { grouped, props, returns: null };
        }
        if (ts.isArrayLiteralExpression(expr)) {
            return expr.elements.some(element => evaluate(element).grouped) ? GROUPED : CLEAN;
        }
        if (ts.isCallExpression(expr)) {
            const name = calleeName(expr.expression);
            // The platform's own grouping: a number's `toLocaleString`, `Intl.NumberFormat`.
            if (name === 'toLocaleString') return GROUPED;
            if (
                name === 'format' &&
                ts.isPropertyAccessExpression(expr.expression) &&
                isNumberFormat(expr.expression.expression)
            ) {
                return GROUPED;
            }
            const [first] = expr.arguments;
            if (name === 'useCallback' && first) return evaluate(first);
            const callee = evaluate(expr.expression);
            let result = callee.returns ?? CLEAN;
            // A grouped value's own method (`.trim()`, `.replace(…)`) is still that figure.
            if (ts.isPropertyAccessExpression(expr.expression)) {
                if (evaluate(expr.expression.expression).grouped) result = union(result, GROUPED);
            }
            // A grouped figure handed to any call comes back in what it returns: a template
            // helper, a currency wrapper, a `map`. A memo returns its callback's value.
            for (const argument of expr.arguments) {
                const taint = evaluate(argument);
                if (taint.grouped || taint.returns?.grouped) result = union(result, GROUPED);
                if (name === 'useMemo' && taint.returns) result = union(result, taint.returns);
            }
            return result;
        }
        return CLEAN;
    };

    // Every declaration's taint, to a fixpoint: a formatter wrapping a formatter is found
    // whichever order the files come in.
    const declarations: ts.Node[] = [];
    for (const model of models.values()) {
        const walk = (node: ts.Node) => {
            if (ts.isVariableDeclaration(node) && node.initializer) declarations.push(node);
            if (ts.isFunctionDeclaration(node)) declarations.push(node);
            ts.forEachChild(node, walk);
        };
        walk(model.tree);
    }
    for (let round = 0; round < 25; round += 1) {
        let changed = false;
        for (const node of declarations) {
            const next = ts.isFunctionDeclaration(node)
                ? { grouped: false, props: new Set<string>(), returns: returnsOf(node) }
                : evaluate((node as ts.VariableDeclaration).initializer!);
            if (!sameTaint(taints.get(node) ?? CLEAN, next)) {
                taints.set(node, next);
                changed = true;
            }
        }
        if (!changed) break;
        if (round === 24) throw new Error('grouped-figure flow did not settle');
    }

    // The sinks: the field elements and the readers, each widened to a fixpoint by the
    // components and functions that hand their own parameter on to one.
    const fieldProps = new Map(
        Object.entries(FIELD_SEED).map(([tag, props]) => [tag, new Set(props)])
    );
    const readers = new Map(Object.entries(READER_SEED).map(([fn, args]) => [fn, new Set(args)]));
    const functionName = (fn: ts.FunctionLikeDeclaration): string | null => {
        if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
        let parent: ts.Node = fn.parent;
        // `const f = (…) => …`, also through `useCallback(…)` / `memo(…)`.
        if (ts.isCallExpression(parent)) parent = parent.parent;
        return ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
            ? parent.name.text
            : null;
    };
    const paramIndex = (fn: ts.FunctionLikeDeclaration, name: string): number =>
        fn.parameters.findIndex(param => ts.isIdentifier(param.name) && param.name.text === name);
    const propOf = (fn: ts.FunctionLikeDeclaration, local: string): string | null => {
        const [props] = fn.parameters;
        if (!props) return null;
        if (ts.isObjectBindingPattern(props.name)) {
            for (const element of props.name.elements) {
                if (ts.isIdentifier(element.name) && element.name.text === local) {
                    return element.propertyName && ts.isIdentifier(element.propertyName)
                        ? element.propertyName.text
                        : local;
                }
            }
        }
        return null;
    };
    for (let round = 0; round < 10; round += 1) {
        let changed = false;
        for (const model of models.values()) {
            const walk = (node: ts.Node) => {
                if (
                    ts.isJsxAttribute(node) &&
                    node.initializer &&
                    ts.isJsxExpression(node.initializer)
                ) {
                    const element = node.parent.parent;
                    const tag = jsxTagName(element.tagName);
                    const value = node.initializer.expression;
                    if (fieldProps.get(tag)?.has(node.name.getText()) && value) {
                        const owner = ts.isIdentifier(value) ? enclosingFunction(node) : null;
                        const name =
                            owner && /^[A-Z]/.test(functionName(owner) ?? '')
                                ? functionName(owner)
                                : null;
                        const prop =
                            owner && ts.isIdentifier(value) ? propOf(owner, value.text) : null;
                        if (name && prop) {
                            const set = fieldProps.get(name) ?? new Set<string>();
                            if (!set.has(prop)) {
                                set.add(prop);
                                fieldProps.set(name, set);
                                changed = true;
                            }
                        }
                    }
                }
                if (ts.isCallExpression(node)) {
                    const name = calleeName(node.expression);
                    const positions = name ? readers.get(name) : undefined;
                    const owner = enclosingFunction(node);
                    const ownerName = owner ? functionName(owner) : null;
                    if (positions && owner && ownerName) {
                        node.arguments.forEach((argument, index) => {
                            if (!positions.has(index) || !ts.isIdentifier(argument)) return;
                            const at = paramIndex(owner, argument.text);
                            if (at < 0) return;
                            const set = readers.get(ownerName) ?? new Set<number>();
                            if (!set.has(at)) {
                                set.add(at);
                                readers.set(ownerName, set);
                                changed = true;
                            }
                        });
                    }
                }
                ts.forEachChild(node, walk);
            };
            walk(model.tree);
        }
        if (!changed) break;
    }

    const flows: GroupedFlow[] = [];
    const report = (node: ts.Node, sink: string) => {
        const file = node.getSourceFile();
        flows.push({
            file: file.fileName,
            line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1,
            sink,
            code: node.getText().replace(/\s+/g, ' ').slice(0, 160),
        });
    };
    for (const model of models.values()) {
        const walk = (node: ts.Node) => {
            if (
                ts.isJsxAttribute(node) &&
                node.initializer &&
                ts.isJsxExpression(node.initializer)
            ) {
                const tag = jsxTagName(node.parent.parent.tagName);
                const prop = node.name.getText();
                const value = node.initializer.expression;
                if (fieldProps.get(tag)?.has(prop) && value && evaluate(value).grouped) {
                    report(node, `field <${tag} ${prop}>`);
                }
            }
            if (ts.isCallExpression(node)) {
                const name = calleeName(node.expression);
                const positions = name ? readers.get(name) : undefined;
                node.arguments.forEach((argument, index) => {
                    if (positions?.has(index) && evaluate(argument).grouped) {
                        report(node, `read as a number by ${name}()`);
                    } else if (name && AMOUNT_SETTER.test(name) && evaluate(argument).grouped) {
                        report(node, `written into the amount by ${name}()`);
                    }
                });
            }
            if (ts.isObjectLiteralExpression(node)) {
                const isAction = node.properties.some(
                    property =>
                        ts.isPropertyAssignment(property) &&
                        property.name.getText() === 'type' &&
                        ts.isStringLiteral(property.initializer)
                );
                for (const property of node.properties) {
                    const key = property.name?.getText();
                    if (!key) continue;
                    const value = ts.isPropertyAssignment(property)
                        ? property.initializer
                        : ts.isShorthandPropertyAssignment(property)
                          ? property.name
                          : null;
                    if (!value) continue;
                    const sink = DRAFT_KEYS.has(key)
                        ? `draft field ${key}`
                        : isAction && key === 'value'
                          ? 'form action value'
                          : null;
                    if (sink && evaluate(value).grouped) report(property, sink);
                }
            }
            ts.forEachChild(node, walk);
        };
        walk(model.tree);
    }
    const formatters: string[] = [];
    for (const node of declarations) {
        const taint = taints.get(node);
        const name = ts.isFunctionDeclaration(node)
            ? node.name?.text
            : ts.isIdentifier((node as ts.VariableDeclaration).name)
              ? ((node as ts.VariableDeclaration).name as ts.Identifier).text
              : undefined;
        if (taint?.returns?.grouped && name) {
            formatters.push(`${node.getSourceFile().fileName}#${name}`);
        }
    }
    return { flows, formatters };
}

function enclosingFunction(node: ts.Node): ts.FunctionLikeDeclaration | null {
    let current = node.parent;
    while (current && !isFunctionLike(current)) current = current.parent;
    return current ?? null;
}

/** Every app source under `src`, tests and mocks left out. */
export function appSources(root: string): SourceText[] {
    const out: SourceText[] = [];
    const walk = (directory: string) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const full = path.join(directory, entry.name);
            if (entry.isDirectory()) {
                if (!['__tests__', '__mocks__'].includes(entry.name)) walk(full);
            } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
                out.push({
                    path: path.relative(root, full).split(path.sep).join('/'),
                    text: fs.readFileSync(full, 'utf8'),
                });
            }
        }
    };
    walk(path.join(root, 'src'));
    return out;
}
