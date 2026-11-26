/**
 * No style value is written down where it is used (AGENTS.md): a size, a gap, a corner, a
 * colour, a weight or a face comes from `@/src/theme`, under its name.
 *
 * Checked file by file, for the files the dev accounts and flat account list work touches —
 * every one of them is clean, so a value typed back in fails here. A literal that is not a
 * style value (a duration, a count, a storage key) or is structure rather than design
 * (zero, a circle, centring) is allowed by name below, each with its reason.
 */
import * as fs from 'fs';
import * as path from 'path';

const repositoryRoot = path.join(__dirname, '..', '..', '..');

/** `src/theme/index.tsx` is not among them: it is where the values are named. */
const files = [
    'App.tsx',
    'src/backendless/availability.ts',
    'src/components/AccountActionsSheet.tsx',
    'src/components/AccountSheet.tsx',
    'src/components/BottomModal.tsx',
    'src/components/DeveloperNetworkStatus.tsx',
    'src/components/RelayAccountList.tsx',
    'src/screens/SendScreen.tsx',
    'src/components/SettingsDevAccounts.tsx',
    'src/components/SettingsLedgerDevices.tsx',
    'src/components/SettingsRow.tsx',
    'src/components/dapp/DappMessageSheet.tsx',
    'src/components/dapp/DappProposalSheet.tsx',
    'src/components/dapp/DappRequestHost.tsx',
    'src/components/dapp/DappSiteSheet.tsx',
    'src/components/dapp/DappTransactionSheet.tsx',
    'src/components/swap/SwapAdvancedPanel.tsx',
    'src/components/swap/SwapForm.tsx',
    'src/components/swap/SwapPositionPicker.tsx',
    'src/components/swap/SwapSidePicker.tsx',
    'src/components/ui/AccountBadge.tsx',
    'src/components/ui/AccountListDivider.tsx',
    'src/components/ui/AccountListMark.tsx',
    'src/components/ui/AccountListRow.tsx',
    'src/components/ui/ActionSearchHeader.tsx',
    'src/components/ui/FilterChips.tsx',
    'src/components/ui/FoldingSearch.tsx',
    'src/components/ui/HeroBalance.tsx',
    'src/components/ui/ScreenHeader.tsx',
    'src/components/ui/SearchField.tsx',
    'src/contexts/WalletContext.tsx',
    'src/hooks/useDevAccounts.ts',
    'src/lib/account-actions.ts',
    'src/lib/address-format.ts',
    'src/lib/backup-export.ts',
    'src/lib/backup-import.ts',
    'src/lib/dev-accounts.ts',
    'src/lib/help-topics.ts',
    'src/lib/in-app-wallet.ts',
    'src/lib/portfolio-dust.ts',
    'src/lib/scroll-edge.ts',
    'src/screens/AccountsScreen.tsx',
    'src/screens/BackupExportScreen.tsx',
    'src/screens/DeveloperScreen.tsx',
    'src/screens/PortfolioScreen.tsx',
    'src/screens/SettingsPageScreen.tsx',
    'src/screens/onboarding/ImportAccountScreen.tsx',
    'src/screens/onboarding/RestoreBackupScreen.tsx',
    'src/screens/wallet/ConnectLedgerScreen.tsx',
    'src/settings/SettingsPageSections.tsx',
    'src/settings/schema.ts',
    'src/settings/tree.tsx',
    'src/types/wallet.ts',
];

/** Literals that are not style values, or are structure, by file — each with its reason. */
const allowed: Record<string, Record<string, string>> = {
    'App.tsx': {
        'const RESET_STARTUP_RETRY_MS': 'a retry delay',
        'const RESET_STARTUP_MAX_AUTO_ATTEMPTS': 'a retry count',
    },
    'src/components/BottomModal.tsx': {
        'const CLOSE_ANIMATION_DURATION': 'a duration',
        'const BACK_SWIPE_DISTANCE': 'a gesture threshold, not a drawn size',
        'const BACK_SWIPE_VELOCITY': 'a gesture threshold',
    },
    'src/components/DeveloperNetworkStatus.tsx': {
        'const BLOCK_REFRESH_MS': 'a refresh interval',
        'rawRadius borderRadius: borderRadius.full': 'a circle, not a corner (AGENTS.md)',
    },
    'src/components/dapp/DappTransactionSheet.tsx': {
        'const BLOCK_SECONDS': 'a block time',
        'const MIN_SECONDS_LEFT': 'a time limit',
        'const MS_PER_SECOND': 'a unit conversion',
    },
    'src/components/swap/SwapForm.tsx': {
        'const QUIET_RECOMPUTE_MS': 'a recompute delay',
    },
    'src/components/swap/SwapSidePicker.tsx': {
        'const LOW_LIQUIDITY_ALPHA_IN_THRESHOLD': 'an amount of alpha in a pool',
    },
    'src/components/ui/DeferredTail.tsx': {
        'const FIRST_SCREEN_ROWS': 'a row count',
    },
    'src/components/ui/ScreenHeader.tsx': {
        "percent '50%'": 'centring the actions on the title row',
        "percent '-50%'": 'centring the actions on the title row',
    },
    'src/contexts/WalletContext.tsx': {
        'const LEAVE_RETRY_MS': 'a retry delay',
    },
    'src/lib/address-format.ts': {
        'const SS58_ADDRESS_SOURCE': 'the address format',
        'const SS58_ADDRESS_LENGTH': 'the address format',
        'const BITTENSOR_SS58_PREFIX': 'the address format',
        'const KNOWN_KEYS_CAP': 'a memo size',
    },
    'src/lib/dev-accounts.ts': {
        'const STORAGE_KEY': 'a storage key',
        'const CREATED_AT': 'a fixed timestamp',
    },
    'src/lib/in-app-wallet.ts': {
        'const MNEMONIC_WORD_COUNT': 'a word count',
        'const SEED_INDEX_SECURE_KEY': 'a storage key',
        'const SEED_INDEX_FALLBACK_KEY': 'a storage key',
    },
    'src/lib/scroll-edge.ts': {
        'const SCROLLED_FROM_TOP_MIN': 'a scroll threshold, not a drawn size',
    },
};

const STYLE_KEYS = [
    'width',
    'height',
    'minWidth',
    'minHeight',
    'maxWidth',
    'maxHeight',
    'size',
    'fontSize',
    'lineHeight',
    'padding\\w*',
    'margin\\w*',
    'gap',
    'rowGap',
    'columnGap',
    'top',
    'bottom',
    'left',
    'right',
    'start',
    'end',
    'border\\w*Radius',
    'border\\w*Width',
    'opacity',
    'activeOpacity',
    'minimumFontScale',
    'scrollEventThrottle',
    'letterSpacing',
    'elevation',
    'shadowRadius',
    'shadowOpacity',
    'strokeWidth',
    'hitSlop',
    'translateX',
    'translateY',
].join('|');
const TOKENS = 'spacing|componentSizes|typography|layout|borderRadius|listRowHeight';

type Check = { kind: string; pattern: RegExp; key?: (match: RegExpExecArray) => string };
const checks: Check[] = [
    // `gap: 2`, `size={16}`, `hitSlop={{ top: 10 }}`.
    {
        kind: 'number',
        pattern: new RegExp(`\\b(?:${STYLE_KEYS})\\s*(?::|=\\{)\\s*-?\\d*\\.?\\d+`, 'g'),
    },
    // `componentSizes.touchTarget * 1.7`, `spacing.xs / 2`.
    {
        kind: 'arithmetic',
        pattern: new RegExp(
            `\\b(?:${TOKENS})(?:\\.[\\w.]+)?\\s*[*/+-]\\s*\\d*\\.?\\d+|\\d*\\.?\\d+\\s*[*/+-]\\s*(?:${TOKENS})\\.`,
            'g'
        ),
    },
    { kind: 'color', pattern: /['"`]#[0-9a-fA-F]{3,8}['"`]|\brgba?\(|['"](?:white|black)['"]/g },
    { kind: 'fontWeight', pattern: /\bfontWeight\b/g },
    { kind: 'fontFamily', pattern: /\bfontFamily\s*:\s*['"`]/g },
    { kind: 'rawRadius', pattern: /\bborderRadius\s*:\s*borderRadius\.\w+/g },
    { kind: 'percent', pattern: /['"`]-?\d+(?:\.\d+)?%['"`]/g },
    { kind: 'flex', pattern: /\b(?:flex|flexGrow|flexShrink|aspectRatio)\s*:\s*(?![01]\b)-?\d/g },
    { kind: 'scale', pattern: /\bscale\s*:\s*-?\d*\.?\d+/g },
    // A number parked in a constant is still a number: `const IDENTICON_SIZE = 24`.
    {
        kind: 'const',
        pattern: /\bconst\s+([A-Z][A-Z0-9_]*)\s*=\s*[^;\n]*\d/g,
        key: match => match[1],
    },
];

/** Comments out, line numbers kept: a value named in prose is not a value in use. */
function stripComments(source: string): string {
    const blank = (text: string) => text.replace(/[^\n]/g, ' ');
    return source
        .replace(/\/\*[\s\S]*?\*\//g, blank)
        .replace(
            /(^|[^:'"`])\/\/.*$/gm,
            (text, before: string) => before + blank(text.slice(before.length))
        );
}

/** A literal zero is structure — no inset, no width, not shown — never a design value. */
const isZero = (text: string) => /[:={]\s*-?0(?:\.0+)?$/.test(text);

function styleLiterals(source: string): { line: number; key: string; text: string }[] {
    return stripComments(source)
        .split('\n')
        .flatMap((line, index) =>
            checks.flatMap(({ kind, pattern, key }) =>
                [...line.matchAll(new RegExp(pattern.source, pattern.flags))]
                    .filter(match => !(kind === 'number' && isZero(match[0])))
                    .map(match => ({
                        line: index + 1,
                        key: `${kind} ${key ? key(match as RegExpExecArray) : match[0].trim()}`,
                        text: line.trim(),
                    }))
            )
        );
}

describe('style values in the touched files', () => {
    it.each(files)('come from the theme in %s', file => {
        const source = fs.readFileSync(path.join(repositoryRoot, file), 'utf8');
        const unexplained = styleLiterals(source)
            .filter(hit => allowed[file]?.[hit.key] === undefined)
            .map(hit => `${file}:${hit.line} [${hit.key}] ${hit.text}`);
        expect(unexplained).toEqual([]);
    });

    it('allows nothing that is not there to allow', () => {
        // A stale entry would quietly allow the same literal back somewhere else in the file.
        const stale = Object.entries(allowed).flatMap(([file, entries]) => {
            const found = new Set(
                styleLiterals(fs.readFileSync(path.join(repositoryRoot, file), 'utf8')).map(
                    hit => hit.key
                )
            );
            return Object.keys(entries)
                .filter(key => !found.has(key))
                .map(key => `${file}: ${key}`);
        });
        expect(stale).toEqual([]);
    });

    it.each([
        '<Feather name="search" size={16} />',
        'hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}',
        'row: { minHeight: componentSizes.touchTarget * 1.7 },',
        'badge: { paddingVertical: spacing.xs / 2 },',
        "backdrop: { backgroundColor: 'rgba(0, 0, 0, 0.5)' },",
        "accent: { color: '#a78bfa' },",
        "title: { fontWeight: '600' },",
        "title: { fontFamily: 'IBMPlexMono_400Regular' },",
        'card: { borderRadius: borderRadius.md },',
        "value: { maxWidth: '60%' },",
        '<TouchableOpacity activeOpacity={0.7} />',
        '<Text minimumFontScale={0.8} />',
        '<ScrollView scrollEventThrottle={16} />',
        'const IDENTICON_SIZE = 24;',
        'figures: { gap: 2 },',
    ])('catches %s', source => {
        expect(styleLiterals(source).length).toBeGreaterThan(0);
    });

    it('unrolls a folded search for the time the theme names', () => {
        const source = fs.readFileSync(
            path.join(repositoryRoot, 'src/components/ui/FoldingSearch.tsx'),
            'utf8'
        );
        // The time itself, and none under reduced motion, is drawn in folding-search-layout.
        expect(stripComments(source)).not.toMatch(/\b\d{3}\b/);
    });

    it.each([
        'inset: { padding: 0, borderTopWidth: 0 },',
        'veiled: { opacity: 0 },',
        'fill: { flex: 1 },',
        'divider: { height: StyleSheet.hairlineWidth },',
        'row: { gap: spacing.md, minHeight: listRowHeight },',
        '// size={16} in a comment',
    ])('lets structure through: %s', source => {
        expect(styleLiterals(source)).toEqual([]);
    });
});
