/**
 * The check that someone actually wrote the seed phrase down.
 *
 * Three words are asked for, each with four choices. The wrong choices come from the phrase
 * itself where possible, so the answer cannot be spotted by shape alone, and from a small
 * fallback list when the phrase repeats words.
 */

export interface SeedQuizQuestion {
    /** Zero-based position in the phrase; screens show it as `wordIndex + 1`. */
    wordIndex: number;
    correctWord: string;
    options: string[];
}

const FALLBACK_WORDS = ['abandon', 'cabbage', 'damage', 'earth', 'gallery'];
const QUESTION_COUNT = 3;
const OPTION_COUNT = 4;

/** `random` is injectable so tests get a fixed quiz instead of a lucky one. */
export function buildSeedQuiz(
    mnemonic: string,
    random: () => number = Math.random
): SeedQuizQuestion[] {
    const words = mnemonic.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];

    const positions = new Set<number>();
    // A short phrase cannot yield three distinct positions; ask for what it has.
    const wanted = Math.min(QUESTION_COUNT, words.length);
    let guard = 0;
    while (positions.size < wanted && guard++ < 1000) {
        positions.add(Math.floor(random() * words.length));
    }

    return [...positions]
        .sort((a, b) => a - b)
        .map(wordIndex => {
            const correctWord = words[wordIndex];
            const pool = [...new Set([...words, ...FALLBACK_WORDS])].filter(
                word => word !== correctWord
            );
            for (let i = pool.length - 1; i > 0; i--) {
                const j = Math.floor(random() * (i + 1));
                [pool[i], pool[j]] = [pool[j], pool[i]];
            }
            const options = [correctWord, ...pool.slice(0, OPTION_COUNT - 1)];
            for (let i = options.length - 1; i > 0; i--) {
                const j = Math.floor(random() * (i + 1));
                [options[i], options[j]] = [options[j], options[i]];
            }
            return { wordIndex, correctWord, options };
        });
}

export function isSeedQuizPassed(
    questions: readonly SeedQuizQuestion[],
    answers: readonly (string | null)[]
): boolean {
    return (
        questions.length > 0 &&
        questions.every((question, index) => answers[index] === question.correctWord)
    );
}
