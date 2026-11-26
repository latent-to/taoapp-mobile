import { buildSeedQuiz, isSeedQuizPassed } from '@/src/lib/seed-quiz';

const MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
/** Deterministic stand-in for Math.random, so the quiz is the same every run. */
const sequence = (values: number[]) => {
    let index = 0;
    return () => values[index++ % values.length];
};

describe('building the seed quiz', () => {
    it('asks about three different words, in the order they appear', () => {
        const questions = buildSeedQuiz(MNEMONIC, sequence([0.1, 0.5, 0.9, 0.3]));

        expect(questions).toHaveLength(3);
        expect(new Set(questions.map(question => question.wordIndex)).size).toBe(3);
        expect([...questions].sort((a, b) => a.wordIndex - b.wordIndex)).toEqual(questions);
    });

    it('offers four choices, one of them right, none repeated', () => {
        for (const question of buildSeedQuiz(MNEMONIC, sequence([0.2, 0.6, 0.8, 0.4]))) {
            expect(question.options).toHaveLength(4);
            expect(question.options).toContain(question.correctWord);
            expect(new Set(question.options).size).toBe(4);
            expect(question.correctWord).toBe(MNEMONIC.split(' ')[question.wordIndex]);
        }
    });

    it('still builds a quiz from a phrase too short to fill it', () => {
        const questions = buildSeedQuiz('alpha beta', sequence([0.1, 0.9]));

        expect(questions.length).toBeGreaterThan(0);
        expect(questions.length).toBeLessThanOrEqual(2);
        for (const question of questions) {
            expect(question.options).toContain(question.correctWord);
        }
    });

    it('has nothing to ask about an empty phrase', () => {
        expect(buildSeedQuiz('')).toEqual([]);
    });
});

describe('grading it', () => {
    const questions = buildSeedQuiz(MNEMONIC, sequence([0.1, 0.5, 0.9, 0.3]));

    it('passes only when every answer is right', () => {
        const right = questions.map(question => question.correctWord);

        expect(isSeedQuizPassed(questions, right)).toBe(true);
        expect(isSeedQuizPassed(questions, [right[0], right[1], null])).toBe(false);
        expect(isSeedQuizPassed(questions, [right[0], 'wrong', right[2]])).toBe(false);
    });

    it('never passes an empty quiz', () => {
        expect(isSeedQuizPassed([], [])).toBe(false);
    });
});
