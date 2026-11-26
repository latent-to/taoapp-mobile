/**
 * The amount invariant (AGENTS.md): every operation on an amount is done in rao; what is shown
 * is UI. These pin the places that size, compare or sign an amount from a balance or a field.
 */
import * as fs from 'fs';
import * as path from 'path';
import { filterAmountInput } from '../amount-input';
import { raoToTaoString, taoStringToRao } from '../swap/amount';

const exact = (typed: string): bigint => {
    const [whole, fraction = ''] = typed.split('.');
    return BigInt(whole || '0') * 1_000_000_000n + BigInt((fraction + '000000000').slice(0, 9));
};

describe('a typed amount is read as rao, exactly', () => {
    it('signs what was typed — including amounts a float cannot hold', () => {
        // Signed wrong by one rao while Send read the field through parseFloat.
        expect(taoStringToRao('8819910.274216733')).toBe(8_819_910_274_216_733n);
        let seed = 7n;
        const next = (bound: bigint) => {
            seed = (seed * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
            return seed % bound;
        };
        for (let i = 0; i < 5000; i++) {
            const typed = `${next(21_000_000n)}.${next(1_000_000_000n).toString().padStart(9, '0')}`;
            expect(taoStringToRao(filterAmountInput(typed))).toBe(exact(typed));
        }
    });

    it('fills MAX with the balance itself, to the rao', () => {
        for (const rao of [1n, 999_999_999n, 2n ** 53n + 1n, 21_000_000n * 1_000_000_000n]) {
            expect(taoStringToRao(raoToTaoString(rao))).toBe(rao);
        }
    });
});

describe('no operation is sized from a display number', () => {
    const src = path.join(__dirname, '..', '..');
    const read = (file: string) => fs.readFileSync(path.join(src, file), 'utf8');
    const OPERATION_FILES = [
        'screens/SendScreen.tsx',
        'components/RelayAccountList.tsx',
        'hooks/useRelayFunding.ts',
        'contexts/ActionModalContext.tsx',
        'contexts/SwapController.tsx',
        'lib/swap/source-locks.ts',
        'hooks/useSourceLockAvailability.ts',
        'hooks/useLockSubmit.ts',
        'screens/LockActionScreen.tsx',
    ];

    it.each(OPERATION_FILES)('%s rebuilds no amount from a float', file => {
        const source = read(file);
        // parseFloat only for the slippage percent, which is not an amount.
        expect(source).not.toMatch(/parseFloat\((?!state\.slippage)/);
        expect(source).not.toMatch(/taoNumberToRao\(unstakedBalance|taoNumberToRao\(balance/);
        expect(source).not.toMatch(/Math\.round\([^)]*RAO_PER_TAO/);
        expect(source).not.toMatch(/Number\(MIN_RELAY_BALANCE_RAO\)/);
    });
});

/*
 * The places that size, compare or sign an amount are held to it by behaviour, each in its
 * own setup:
 * - Send signs the field read as rao and checks it against the chain's spendable figure, fee
 *   included; MAX and the shares are that, to the rao (send-screen.test.ts, "the amount Send
 *   checks and signs").
 * - The relay floor is judged on the rao the chain read (relay-account-list.test.ts); a
 *   personal relay's funding is its strict rao balance (relay-funding.test.ts).
 * - The swap controller hands the free balance on as read and values positions as the wallet
 *   does, floored to the rao (swap-controller.test.ts, "what the controller sizes a trade from");
 *   the valuation itself in holdings-valuation.test.ts.
 * - The quote asks the pool for the very rao typed and makes the limit from those rao
 *   (swap-quote.test.ts); the simulation in swap-sim-rao.test.ts, the limit's exactness in
 *   swap-limit-price.test.ts.
 * - The watch is sent the overview's rows (watch-sync-provider.test.ts), folded exactly into the
 *   currency's minor unit (watch-sync.test.ts).
 */
