/**
 * What differs off Finney is decided in `src/backendless` and nowhere else.
 *
 * Every source file is read: a capability flag, a relay presence check, an "Unavailable
 * on …" sentence or a comparison of network ids outside the module fails here, so a new
 * fallback cannot be written into a screen without the test naming the file.
 */
import * as fs from 'fs';
import * as path from 'path';

const SRC = path.join(__dirname, '..', '..');

function sources(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
        return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
    });
}

const relative = (file: string) => path.relative(SRC, file).split(path.sep).join('/');
const FILES = sources(SRC).map(file => ({
    file: relative(file),
    text: fs.readFileSync(file, 'utf8'),
}));
const outsideModule = FILES.filter(({ file }) => !file.startsWith('backendless/'));

/** Where a flag is defined, built from a probe, or enforced at the transport. */
const FLAG_OWNERS = new Set([
    'config/tao-network.ts',
    'lib/custom-rpc.ts',
    'lib/network-boundaries.ts',
]);

const FLAG_NAMES =
    'api|mcp|dappConnect|push|taoUsd|backendAnalytics|backendTransactions|directChainTransactions|directSend|directStake|directTrade|directShield|directProxyFilters';

/**
 * A flag read in any spelling: `capabilities.x`, `networkCapabilities?.x`,
 * `profile.capabilities!.x`, `capabilities[...]` / `?.[...]`, the flag destructured out of
 * it (assigned, as a typed parameter, or nested in `{ capabilities: { x } }`), or the
 * capabilities bound to a name that hides what they are (`const caps = …capabilities`).
 */
/** A member chain leading up to a name: `profile.`, `useNetwork().`, `state?.profile!.`. */
const CHAIN = '(?:[\\w$]+(?:\\(\\))?\\s*[?!]?\\s*\\.\\s*)*';

const FLAG = new RegExp(
    [
        `[cC]apabilities\\s*[?!]?\\s*\\.\\s*(?:${FLAG_NAMES})\\b`,
        `[cC]apabilities\\s*[?!]?\\s*\\.?\\s*\\[`,
        `\\{[^{}]*\\b(?:${FLAG_NAMES})\\b[^{}]*\\}\\s*(?::\\s*[\\w.<>]*Capabilities\\b|=\\s*${CHAIN}[cC]apabilities\\b)`,
        `[cC]apabilities\\s*:\\s*\\{[^{}]*\\b(?:${FLAG_NAMES})\\b(?!\\s*:\\s*(?:boolean|true|false)\\b)`,
        `[cC]apabilities\\s*:\\s*(?![\\w$]*[cC]apabilities\\b)(?:boolean|string|number|null|undefined|[A-Z])?[a-z_$][\\w$]*\\s*[,}]`,
        `\\b(?:const|let|var)\\s+(?![\\w$]*[cC]apabilities\\b)[\\w$]+\\s*=\\s*${CHAIN}[cC]apabilities\\s*(?:;|$)`,
        // A parameter or binding typed as the capabilities under a name that hides them.
        `(?<![\\w$.])(?![\\w$]*[cC]apabilities\\b)[a-z_$][\\w$]*\\s*\\??\\s*:\\s*(?:Readonly<\\s*|Pick<\\s*|Partial<\\s*)?TaoNetworkCapabilities\\b`,
    ].join('|')
);

/** Member chains and destructuring blocks joined onto one line, so a split read is still read. */
const joined = (text: string) =>
    withoutComments(text)
        .replace(/\s*\n\s*(\??\.)/g, '$1')
        .replace(/\{[^{}]*\}\s*(?:=|:)\s*[\w.()?!<>]*[cC]apabilities\b/g, block =>
            block.replace(/\s*\n\s*/g, ' ')
        );

/**
 * How many network-id comparisons each file may hold, and why it holds them: what the
 * network is (identity, badge, persistence), the developer tools that pick it, or a settings
 * item's own `kind`. A new comparison changes the count. Whether the dev relay section shows,
 * which networks take a typed relay (`takesTypedRelay`), and whether Finney's legacy metadata
 * is read are `own-node.ts`'s: a node proven Finney is Finney there too.
 */
const NETWORK_ID_READERS: Readonly<Record<string, number>> = {
    'components/DeveloperNetworkSection.tsx': 10,
    'components/DeveloperNetworkStatus.tsx': 1,
    // The developer's test-notification row, shown on a developer network.
    'components/SettingsNotificationsSection.tsx': 1,
    'config/tao-network.ts': 2,
    'lib/custom-rpc.ts': 1,
    'lib/developer-mode.ts': 2,
    'lib/network-name.ts': 3,
    'lib/network-selection.ts': 2,
    'lib/network-ux.ts': 3,
    'lib/subtensor-client-owner.ts': 2,
    'screens/DeveloperScreen.tsx': 1,
    'settings/SettingsPageSections.tsx': 1,
    // A settings item's own `kind` ('custom'), not a network.
    'settings/page-context.ts': 1,
};

const NETWORK_ID = new RegExp(
    [
        `[!=]==?\\s*['"](?:finney|testnet|custom)['"]`,
        `['"](?:finney|testnet|custom)['"]\\s*[!=]==?`,
        `\\bkind\\s*[!=]==?\\s*['"]known['"]`,
        `['"]known['"]\\s*[!=]==?\\s*[\\w.?]*kind\\b`,
        `\\bcase\\s+['"](?:finney|testnet|custom)['"]`,
        `[!=]==?\\s*TAO_NETWORK_PROFILES\\.\\w+\\.id`,
        `TAO_NETWORK_PROFILES\\.\\w+\\.id\\s*[!=]==?`,
        `\\[\\s*['"](?:finney|testnet|custom)['"][^\\]]*\\]\\s*\\.\\s*includes\\b`,
    ].join('|'),
    'g'
);

/**
 * How many relay presence checks each file may hold: the relay terms carried into a
 * signed snapshot or fee key, the executor's refusal to send without one, the relay
 * client refreshing the profile's own terms, and the gear's `relay` control (a switch,
 * not the network's relay). A new check changes the count; anything else asks
 * `hasTaoAppRelay`.
 */
const RELAY_READERS: Readonly<Record<string, number>> = {
    // The gear's relay switch, shown and honoured — not the network's relay.
    'components/swap/SwapAdvancedPanel.tsx': 1,
    'components/swap/SwapForm.tsx': 1,
    // The relay's live terms written back onto the profile it came from.
    'lib/relay-client.ts': 1,
    // The executor refuses an external send with no relay to send it.
    'lib/staking-executor.ts': 1,
    // The relay terms copied into the snapshot that is signed.
    'lib/swap/snapshot.ts': 1,
    'screens/BasketBuyScreen.tsx': 1,
    // A developer's Testnet relay laid onto the profile, kept when it is the same one.
    'lib/testnet-relay.ts': 1,
};

const RELAY_CHECK = new RegExp(
    [
        `[\\w$.)\\]]+\\.relay\\s*(?:[!=]==?|\\?(?![.?])|&&|\\|\\|)`,
        `!\\s*[\\w$.]*\\.relay\\b(?![.\\w$])`,
        `Boolean\\(\\s*[\\w$.]+\\.relay\\b`,
        `\\.relay\\s*\\?\\?`,
        // Truthiness as a condition: \`if (profile.relay)\`, \`while (x.relay)\`.
        `\\b(?:if|while)\\s*\\(\\s*[\\w$.]*\\.relay\\s*\\)`,
        // The relay taken out of a profile, where it would be checked under its own name.
        `\\{[^{}]*\\brelay\\b[^{}]*\\}\\s*=\\s*${CHAIN}[pP]rofile\\b`,
    ].join('|'),
    'g'
);

/**
 * A sentence about something the network lacks, in a string or in JSX text spread over
 * lines; comments do not count.
 */
const ABSENCE =
    /unavailable on\s*(?:['"`<]|\$\{|$|this network|testnet|finney|custom)|not available on this network|not on this network|on this network|on the current network|on the active network|off on (?:testnet|finney)/i;

/**
 * The code without its comments, strings kept whole — a `//` inside a string is not a
 * comment — and every line where it was, so a finding names the right line.
 */
const withoutComments = (text: string) =>
    text.replace(
        /('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
        (match, literal: string | undefined) => literal ?? match.replace(/[^\n]/g, '')
    );

/** String literals and JSX text runs, joined across their lines. */
function phrases(text: string): string[] {
    const code = withoutComments(text);
    const strings = code.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g) ?? [];
    // JSX text between tags: `{' '}` spacers read as the space they are, any other
    // expression as a template hole, so "unavailable on {name}" reads like its string twin.
    const jsx = (code.match(/>[^<>]*</g) ?? [])
        .map(run => {
            let text = run.replace(/\{\s*(['"`])\s*\1\s*\}/g, ' ');
            // Innermost braces first, until an expression of any depth is one hole; the
            // marker has no braces of its own, so the loop ends.
            for (let previous = ''; previous !== text;) {
                previous = text;
                text = text.replace(/\{[^{}]*\}/g, '\u0001');
            }
            return text.replace(/\u0001/g, '${}');
        })
        .filter(run => /[A-Za-z]/.test(run));
    return [...strings, ...jsx].map(phrase => phrase.replace(/\s+/g, ' '));
}

const lines = (text: string, pattern: RegExp) =>
    text
        .split('\n')
        .map((line, index) => ({ line, number: index + 1 }))
        .filter(({ line }) => !/^\s*(?:\/\/|\*)/.test(line) && pattern.test(line))
        .map(({ line, number }) => `${number}: ${line.trim()}`);

const offenders = (files: typeof FILES, find: (text: string) => string[]) =>
    Object.fromEntries(
        files
            .map(({ file, text }) => [file, find(text)] as const)
            .filter(([, found]) => found.length > 0)
    );

const read = (file: string) => FILES.find(entry => entry.file === file)!.text;

describe('the backendless boundary', () => {
    it('reads no capability flag outside the module and the flags’ own owners', () => {
        expect(
            offenders(
                outsideModule.filter(({ file }) => !FLAG_OWNERS.has(file)),
                text => lines(joined(text), FLAG)
            )
        ).toEqual({});
    });

    it('asks the module whether the network runs a relay', () => {
        const counts = Object.fromEntries(
            outsideModule
                .map(
                    ({ file, text }) =>
                        [file, joined(text).match(RELAY_CHECK)?.length ?? 0] as const
                )
                .filter(([, count]) => count > 0)
        );
        expect(counts).toEqual(RELAY_READERS);
    });

    it('says a network lacks something only in the module’s words', () => {
        // Help topics are the app's one home for explanatory copy (AGENTS.md), and the
        // transport's own error is a developer's message.
        const exempt = new Set(['lib/help-topics.ts', 'lib/network-boundaries.ts']);
        expect(
            offenders(
                FILES.filter(({ file }) => !exempt.has(file) && file !== 'backendless/wording.ts'),
                text => phrases(text).filter(phrase => ABSENCE.test(phrase))
            )
        ).toEqual({});
    });

    it('compares network ids only where the network itself is the subject', () => {
        const counts = Object.fromEntries(
            outsideModule
                .map(
                    ({ file, text }) =>
                        [file, withoutComments(text).match(NETWORK_ID)?.length ?? 0] as const
                )
                .filter(([, count]) => count > 0)
        );
        expect(counts).toEqual(NETWORK_ID_READERS);
    });

    it('leaves no retired helper behind', () => {
        expect(
            offenders(FILES, text =>
                lines(
                    text,
                    /\b(canUseNetworkCapability|getNetworkAvailabilityLabel|getVisibleWalletsForNetwork|NetworkUxCapability)\b/
                )
            )
        ).toEqual({});
    });
});

describe('what the module decides, where it is used', () => {
    // Where the decisions are used is drawn on each page: a subnet's backend tabs off Finney
    // (subnet-detail-stale-answers.test.ts), the alerts sheet (alerts-modal.test.ts),
    // a validator's subnets and the valuation inputs from this network's own list
    // (validator-detail-screen.test.ts, valuation-inputs.test.ts), the Savant glyph rule
    // (ask-savant-bar.test.ts, swap-form.test.ts) and wallet history
    // (wallet-screen-gates.test.ts, "the Wallet page’s history, by its feature").

    it('keeps the decisions free of React and the chain client', () => {
        // What these load at runtime: each other and the network's name, nothing else.
        const runtime = new Set([
            '@/src/backendless/features',
            '@/src/backendless/wording',
            '@/src/lib/network-name',
        ]);
        for (const file of [
            'backendless/features.ts',
            'backendless/wording.ts',
            'backendless/network-switch.ts',
            'backendless/subnet-source.ts',
            'lib/network-name.ts',
        ]) {
            const loaded = [
                ...read(file).matchAll(/^(?:import|export)(?!\s+type\b)[^;]*?from '([^']+)'/gm),
            ].map(match => match[1]);
            expect({ file, loaded: loaded.filter(spec => !runtime.has(spec)) }).toEqual({
                file,
                loaded: [],
            });
        }
    });
});
