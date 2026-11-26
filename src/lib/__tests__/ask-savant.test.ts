import {
    ASK_SAVANT_PLACEHOLDERS,
    DEFAULT_ASK_SAVANT_BAR,
    DEFAULT_ASK_SAVANT_STYLE,
    askSavantPlaceholder,
    askSavantSubnet,
    askSavantSuggestionQuestion,
    askSavantSuggestions,
    consumePendingSavantVisit,
    parseAskSavantBar,
    parseAskSavantStyle,
    setPendingSavantVisit,
    swapAskSavantNetuid,
    walletAskSavantSubnet,
    type AskSavantOrigin,
    type AskSavantScreen,
} from '@/src/lib/ask-savant';
import type { HoldingSubnet } from '@/src/lib/holdings-valuation';

describe('ask savant bar preference', () => {
    it('is on by default', () => {
        expect(DEFAULT_ASK_SAVANT_BAR.enabled).toBe(true);
    });

    it('parses only a boolean enabled flag', () => {
        expect(parseAskSavantBar({ enabled: true })).toEqual({ enabled: true });
        expect(parseAskSavantBar({ enabled: false })).toEqual({ enabled: false });
        expect(parseAskSavantBar({ enabled: 'yes' })).toBeNull();
        expect(parseAskSavantBar('enabled')).toBeNull();
        expect(parseAskSavantBar(null)).toBeNull();
        expect(parseAskSavantBar(undefined)).toBeNull();
        expect(parseAskSavantBar({})).toBeNull();
    });

    it('keeps a stored opt-out and rejects malformed values to the store fallback path', () => {
        expect(parseAskSavantBar({ enabled: false })).toEqual({ enabled: false });
        // Malformed parses to null; the preference store turns null into its fallback.
        expect(parseAskSavantBar({ enabled: 1 })).toBeNull();
    });
});

describe('ask savant style preference', () => {
    it('rests as the icon by default', () => {
        expect(DEFAULT_ASK_SAVANT_STYLE).toBe('icon');
    });

    it('parses only the two known styles', () => {
        expect(parseAskSavantStyle({ style: 'icon' })).toBe('icon');
        expect(parseAskSavantStyle({ style: 'field' })).toBe('field');
        expect(parseAskSavantStyle({ style: 'bar' })).toBeNull();
        expect(parseAskSavantStyle('field')).toBeNull();
        expect(parseAskSavantStyle(null)).toBeNull();
        expect(parseAskSavantStyle({})).toBeNull();
    });
});

describe('ask savant placeholders', () => {
    const screens: AskSavantScreen[] = ['metrics', 'subnets', 'wallet', 'swap', 'bittensor'];

    it('covers every hosting screen', () => {
        expect(Object.keys(ASK_SAVANT_PLACEHOLDERS).sort()).toEqual([...screens].sort());
    });

    it.each(screens)('leads with the agent name on %s, so truncation keeps it', screen => {
        expect(askSavantPlaceholder(screen)).toMatch(/^Ask Savant /);
    });
});

describe('pending savant visit mailbox', () => {
    const origin: AskSavantOrigin = { screen: 'swap', subnet: { netuid: 14, name: 'Taoshi' } };

    it('delivers a visit exactly once', () => {
        setPendingSavantVisit({ query: 'What is a subnet?', origin }, 3);
        expect(consumePendingSavantVisit(3)).toEqual({ query: 'What is a subnet?', origin });
        expect(consumePendingSavantVisit(3)).toBeNull();
    });

    it('carries where Savant was opened from even without a question', () => {
        setPendingSavantVisit({ query: null, origin }, 3);
        expect(consumePendingSavantVisit(3)).toEqual({ query: null, origin });
    });

    it('returns null when nothing is pending', () => {
        expect(consumePendingSavantVisit(0)).toBeNull();
    });

    it('discards a visit started on another network generation', () => {
        setPendingSavantVisit({ query: 'What is my balance?', origin }, 1);
        expect(consumePendingSavantVisit(2)).toBeNull();
        // Discarded, not deferred: the original generation cannot claim it later either.
        expect(consumePendingSavantVisit(1)).toBeNull();
    });

    it('keeps only the latest visit', () => {
        setPendingSavantVisit({ query: 'first', origin }, 5);
        setPendingSavantVisit({ query: 'second', origin: { screen: 'metrics', subnet: null } }, 5);
        expect(consumePendingSavantVisit(5)).toEqual({
            query: 'second',
            origin: { screen: 'metrics', subnet: null },
        });
    });
});

const holding = (netuid: number, taoValueRao: bigint | null): HoldingSubnet => ({
    netuid,
    alphaRao: 1n,
    taoValueRao,
    share: null,
    positions: [],
});

describe('the subnet a screen asks about', () => {
    it('is never Root, and has no name rather than a blank one', () => {
        expect(askSavantSubnet(0, 'Root')).toBeNull();
        expect(askSavantSubnet(null, 'x')).toBeNull();
        expect(askSavantSubnet(14, '  ')).toEqual({ netuid: 14, name: null });
        expect(askSavantSubnet(14, ' Taoshi ')).toEqual({ netuid: 14, name: 'Taoshi' });
        // The app's own stand-in for a nameless subnet is not a name either.
        expect(askSavantSubnet(14, 'Subnet 14')).toEqual({ netuid: 14, name: null });
        expect(askSavantSubnet(14, 'SN14')).toEqual({ netuid: 14, name: null });
    });

    it("is the wallet's largest position by its TAO worth in rao, skipping Root and the unpriced", () => {
        const names = new Map([
            [3, { subnetName: 'Templar' }],
            [64, { subnetName: 'Chutes' }],
        ]);
        expect(
            walletAskSavantSubnet(
                [
                    holding(0, 9_000_000_000_000n),
                    holding(3, 2_000_000_000n),
                    holding(9, null),
                    holding(64, 2_000_000_001n),
                ],
                names
            )
        ).toEqual({ netuid: 64, name: 'Chutes' });
    });

    it('settles a tie by netuid, so the question does not flicker between two', () => {
        const names = new Map<number, { subnetName: string }>();
        expect(walletAskSavantSubnet([holding(9, 5n), holding(4, 5n)], names)).toEqual({
            netuid: 4,
            name: null,
        });
    });

    it('is none for a wallet with only Root or unpriced positions', () => {
        expect(walletAskSavantSubnet([holding(0, 5n), holding(7, null)], new Map())).toBeNull();
        expect(walletAskSavantSubnet([], new Map())).toBeNull();
    });

    it("is the swap's bought subnet, else the sold one, never Root", () => {
        expect(swapAskSavantNetuid(14, 3)).toBe(14);
        expect(swapAskSavantNetuid(0, 3)).toBe(3);
        expect(swapAskSavantNetuid(null, 3)).toBe(3);
        expect(swapAskSavantNetuid(0, null)).toBeNull();
        expect(swapAskSavantNetuid(null, 0)).toBeNull();
    });
});

describe('ask savant suggestions', () => {
    const screens: AskSavantScreen[] = ['metrics', 'subnets', 'wallet', 'swap', 'bittensor'];
    const taoshi = { netuid: 14, name: 'Taoshi' };
    const unnamed = { netuid: 77, name: null };

    it('offers three ready questions on every screen, with a subnet or without', () => {
        for (const screen of screens) {
            expect(askSavantSuggestions(screen, null)).toHaveLength(3);
            expect(askSavantSuggestions(screen, taoshi)).toHaveLength(3);
        }
    });

    it('asks about the wallet and its subnet by number', () => {
        expect(askSavantSuggestions('wallet', taoshi).map(item => item.label)).toEqual([
            'Summarize my wallet',
            'How is Taoshi (SN 14) doing?',
            "Who's buying SN 14?",
        ]);
    });

    it("asks about the swap's subnet by number", () => {
        expect(askSavantSuggestions('swap', taoshi).map(item => item.label)).toEqual([
            "What's moving SN 14 today?",
            "Who's buying SN 14?",
            'What is slippage?',
        ]);
    });

    it('calls a subnet without a name by its number alone', () => {
        expect(askSavantSuggestions('wallet', unnamed)[1].label).toBe('How is SN 77 doing?');
    });

    it('words one question the same wherever it is offered', () => {
        const wallet = askSavantSuggestions('wallet', taoshi).map(item => item.label);
        const swap = askSavantSuggestions('swap', taoshi).map(item => item.label);
        expect(wallet.filter(label => swap.includes(label))).toEqual(["Who's buying SN 14?"]);
    });

    it('ignores a subnet on screens that are not about one', () => {
        for (const screen of ['metrics', 'subnets', 'bittensor'] as const) {
            expect(askSavantSuggestions(screen, taoshi)).toEqual(
                askSavantSuggestions(screen, null)
            );
        }
    });

    it('never leaves a placeholder other than the account in a question', () => {
        for (const screen of screens) {
            for (const subnet of [null, taoshi, unnamed]) {
                for (const suggestion of askSavantSuggestions(screen, subnet)) {
                    const question = askSavantSuggestionQuestion(suggestion, '5Dbt');
                    expect(question).not.toBeNull();
                    expect(question).not.toMatch(/[{}]/);
                    expect(suggestion.label).not.toMatch(/[{}]/);
                }
            }
        }
    });

    it('sends the label itself unless a question is given', () => {
        expect(askSavantSuggestionQuestion({ label: 'What is slippage?' }, null)).toBe(
            'What is slippage?'
        );
    });

    it('names the account in a question about "my wallet", and drops it with none', () => {
        const [summary] = askSavantSuggestions('wallet', null);
        expect(askSavantSuggestionQuestion(summary, '5Dbt')).toBe(
            'Summarize wallet 5Dbt: its balance, stake positions and latest transactions'
        );
        expect(askSavantSuggestionQuestion(summary, null)).toBeNull();
    });
});
