/**
 * One horizontal page inset, applied once. Surface interiors and spacing between
 * columns/controls are separate from the distance to the screen edge.
 *
 * The AST audit covers screens AND shared components (including backendless views).
 * An unclassified horizontal declaration fails even if it uses spacing.md or a new
 * alias instead of the removed titleInset. Do not add page styles to the interior
 * inventory: it records existing surface padding, control geometry and inner gaps.
 * What each of those surfaces keeps inside it is drawn in that component's own tests.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { appLayout, spacing } from '@/src/theme';
import interiors from './screen-layout-interiors.json';

const repositoryRoot = path.join(__dirname, '..', '..', '..');
const screensRoot = path.join(repositoryRoot, 'src', 'screens');
const read = (relativePath: string) =>
    fs.readFileSync(path.join(repositoryRoot, relativePath), 'utf8');
const screenFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : screenFiles(full);
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
const files = ['screens', 'components', 'backendless', 'settings'].flatMap(dir =>
    screenFiles(path.join(repositoryRoot, 'src', dir))
);

// Owners of a full-width frame, not children of an already padded ScreenWrapper.
// Onboarding screens draw their own frame under WalletSetupNavigator. Standalone
// native overlays, the help portal, keyboard accessory and sheet overlay do likewise.
const pageFrames: Record<string, readonly string[]> = {
    'components/ScreenWrapper.tsx': ['inline'],
    'components/BottomModal.tsx': ['titleSection', 'contentContainer', 'header', 'footer'],
    'components/AppLockBoundary.tsx': ['surface'],
    // The Ask Savant dock spans the screen over the tab bar, outside every page.
    'components/DockedField.tsx': ['wrapper'],
    'components/FreshAuthOverlay.tsx': ['surface'],
    'components/NetworkSwitchOverlay.tsx': ['overlay'],
    'components/ui/HelpPanel.tsx': ['centre'],
    'components/ui/KeyboardDoneBar.tsx': ['bar'],
    'screens/WelcomeScreen.tsx': ['header', 'pageText', 'footer', 'alertTarget'],
    'screens/onboarding/CreateAccountScreen.tsx': ['content'],
    'screens/onboarding/ImportAccountScreen.tsx': ['content'],
    'screens/onboarding/RestoreBackupScreen.tsx': ['content'],
    'screens/onboarding/WatchAccountScreen.tsx': ['content', 'footer'],
    'screens/onboarding/WalletSuccessScreen.tsx': ['container'],
    'screens/onboarding/WalletSetupPinScreen.tsx': ['container'],
    'screens/wallet/ConnectLedgerScreen.tsx': ['container', 'pinnedHeader'],
    // The pinned footer of a screen that draws its own frame (`framed`).
    'components/ui/ScreenFooter.tsx': ['framed'],
};

// The entire full-bleed allow-list. Each exact slot must cancel/restore this token;
// merely mentioning a negative margin elsewhere in the file is not permission.
const fullBleed: Record<string, { cancel: string[]; restore: string[]; reason: string }> = {
    // PinnedHeaderBand's run to both edges is `bandSides` in theme/window-layout.ts now: the
    // gutter plus the column's inset, cancelled and repaid in one place.
    'components/SubnetDetailPage.tsx': {
        cancel: ['stickyButtonsContainer'],
        restore: ['stickyButtonsContainer'],
        reason: 'Sticky action ground spans the screen; buttons keep the gutter.',
    },
    'screens/SettingsScreen.tsx': {
        cancel: ['scroll'],
        restore: ['content'],
        reason: 'The map scrolls to the frame edges so a chosen door shows its whole selection fill.',
    },
    'components/ui/SwipeRow.tsx': {
        cancel: ['bleed'],
        restore: ['bleedContent'],
        reason: 'Swipe fill reaches both screen edges; the row content restores the gutter.',
    },
    'components/savant/AskSavantSuggestions.tsx': {
        cancel: ['row'],
        restore: ['content'],
        reason: 'Suggestions scroll past the viewport edge; the first chip begins at the gutter.',
    },
    'components/ui/FilterChips.tsx': {
        cancel: ['row'],
        restore: ['content'],
        reason: 'Filter chips scroll past the viewport edge; the first chip begins at the gutter.',
    },
    'screens/SubnetsScreen/index.tsx': {
        cancel: ['scrollBleed'],
        restore: ['contentContainer'],
        reason: 'Full-width scrolling/sticky ground; list content restores the gutter.',
    },
    'screens/WalletScreen.tsx': {
        cancel: ['list', 'balanceCard'],
        restore: ['container', 'balanceCard'],
        reason: 'Full-width scrolling ground and hero band; both restore the same content edge.',
    },
};

interface HorizontalDeclaration {
    slot: string;
    property: string;
    value: string;
}
const horizontalProperty =
    /^(?:padding|margin)(?:Horizontal|Left|Right|Start|End|Inline(?:Start|End)?)?$/;
function horizontalDeclarations(source: string): HorizontalDeclaration[] {
    const ast = ts.createSourceFile(
        'view.tsx',
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
    );
    const found: HorizontalDeclaration[] = [];
    function visit(node: ts.Node) {
        if (ts.isPropertyAssignment(node) && horizontalProperty.test(node.name.getText(ast))) {
            const owner = node.parent.parent;
            found.push({
                slot: ts.isPropertyAssignment(owner) ? owner.name.getText(ast) : 'inline',
                property: node.name.getText(ast),
                value: node.initializer.getText(ast),
            });
        }
        ts.forEachChild(node, visit);
    }
    visit(ast);
    return found;
}
function isAllowed(file: string, declaration: HorizontalDeclaration): boolean {
    const { slot, property, value } = declaration;
    if (value === '0' || value === "'auto'") return true;
    if (value.includes('screenPadding')) {
        const positive = /^(?:layout|appLayout)\.screenPadding$/.test(value);
        const negative = /^-(?:layout|appLayout)\.screenPadding$/.test(value);
        return (
            ((positive &&
                property.startsWith('padding') &&
                (pageFrames[file]?.includes(slot) || fullBleed[file]?.restore.includes(slot))) ||
                (negative &&
                    property === 'marginHorizontal' &&
                    fullBleed[file]?.cancel.includes(slot))) === true
        );
    }
    // Selection fills extend around the content without moving its inset line.
    const selectionRows: Record<string, string> = {
        'components/swap/SwapSidePicker.tsx': 'row',
        'components/swap/SwapValidatorPicker.tsx': 'row',
        'components/ui/AccountListRow.tsx': 'row',
        'components/SettingsRow.tsx': 'selectable',
    };
    if (
        selectionRows[file] === slot &&
        ((property === 'paddingHorizontal' && value === 'spacing.md') ||
            (property === 'marginHorizontal' && value === '-spacing.md'))
    )
        return true;
    return (interiors as Record<string, string[]>)[file]?.includes(slot) === true;
}

describe('screen gutter', () => {
    it('is exactly 12pt and is the only page inset token, declared once', () => {
        const theme = read('src/theme/index.tsx');
        expect(appLayout.screenPadding).toBe(spacing.md);
        expect(appLayout.screenPadding).toBe(12);
        expect([...theme.matchAll(/screenPadding:\s*([^,\n]+)/g)].map(match => match[1])).toEqual([
            'spacing.md',
        ]);
        // The title gap is vertical, between a title and the block under it, not an inset.
        expect(Object.keys(appLayout).sort()).toEqual([
            'radius',
            'screenPadding',
            'sectionGap',
            'titleGap',
        ]);
    });

    it('removes every superseded inset, including references in shared components', () => {
        const offenders = screenFiles(path.join(repositoryRoot, 'src'))
            .filter(file =>
                /\b(?:titleInset|settingsInset|accountListFlatInset|textInset|headerInset)\b/.test(
                    fs.readFileSync(file, 'utf8')
                )
            )
            .map(file => path.relative(repositoryRoot, file));
        expect(offenders).toEqual([]);
    });

    // IdentityHeader and SheetTitle start on the shared back target, drawn in
    // screen-header-help.test.ts; no other file draws a back chevron of its own.
    it('leaves the back chevron to the shared header everywhere', () => {
        const customChevrons = files
            .filter(
                file =>
                    !file.endsWith('/ui/ScreenHeader.tsx') &&
                    /['"](?:chevron-left|arrow-left)['"]/.test(fs.readFileSync(file, 'utf8'))
            )
            .map(file => path.relative(repositoryRoot, file));
        expect(customChevrons).toEqual([]);
    });

    it('is not re-added by a screen or shared component, even through a new alias', () => {
        const offenders: string[] = [];
        for (const file of files) {
            const source = fs.readFileSync(file, 'utf8');
            const relative = path.relative(path.join(repositoryRoot, 'src'), file);
            for (const declaration of horizontalDeclarations(source)) {
                if (!isAllowed(relative, declaration)) {
                    offenders.push(
                        `${relative}:${declaration.slot} ${declaration.property}: ${declaration.value}`
                    );
                }
            }
            if (/(?:padding|margin)(?:Horizontal|Left|Right|Start|End)=\{/.test(source)) {
                offenders.push(`${relative}: horizontal inset prop`);
            }
        }
        expect(offenders).toEqual([]);
    });

    it.each([
        'spacing.base',
        'layout.screenPadding',
        'layout.screenPadding + spacing.md',
        'bodyInset',
        '12',
    ])('rejects a second body or title inset expressed as %s', value => {
        for (const slot of ['body', 'titleStep', 'textInset', 'headerInset']) {
            for (const property of [
                'padding',
                'paddingHorizontal',
                'paddingStart',
                'marginHorizontal',
            ]) {
                const [declaration] = horizontalDeclarations(
                    `const styles = { ${slot}: { ${property}: ${value} } };`
                );
                expect(isAllowed('components/SettingsRow.tsx', declaration)).toBe(false);
            }
        }
    });

    // Screens whose style sheet reads no palette or layout take the gutter from `appLayout`.
    const STATIC_SHEETS = new Set([
        'screens/SubnetsScreen/index.tsx',
        'screens/SettingsScreen.tsx',
    ]);
    it('keeps every full-bleed cancellation paired with the same content inset', () => {
        for (const [file, { cancel, restore, reason }] of Object.entries(fullBleed)) {
            expect(reason.length).toBeGreaterThan(0);
            const declarations = horizontalDeclarations(read(`src/${file}`));
            for (const slot of cancel)
                expect(declarations).toContainEqual({
                    slot,
                    property: 'marginHorizontal',
                    value: STATIC_SHEETS.has(file)
                        ? '-appLayout.screenPadding'
                        : '-layout.screenPadding',
                });
            for (const slot of restore)
                expect(declarations).toContainEqual({
                    slot,
                    property: 'paddingHorizontal',
                    value: STATIC_SHEETS.has(file)
                        ? 'appLayout.screenPadding'
                        : 'layout.screenPadding',
                });
        }
    });
});

describe('screen tail', () => {
    it('ends every scrolling screen in one inset, not a stack', () => {
        // A container padding, a spacer view and a last section's margin stack into a tall
        // empty tail. One value, spacing.xl, owned by the scroll container.
        const offenders: string[] = [];
        for (const file of screenFiles(screensRoot)) {
            const source = fs.readFileSync(file, 'utf8');
            if (
                /bottomPadding|paddingBottom: (?:layout|liteLayout)\.sectionGap \* 2/.test(source)
            ) {
                offenders.push(path.relative(repositoryRoot, file));
            }
        }
        expect(offenders).toEqual([]);
    });
});
