/**
 * The signing slider's face, from one rule for every host (docs/ui-rules.md, "The signing
 * foot"): what it says, in which ink, whether it can be slid, what a tap on it cures, and what
 * is said aloud. A host gives its state; it never picks the colour, the disabling or the press.
 *
 * Everything said at a slider is an error — the slider's own word in red, or, where its cure is
 * elsewhere, the fault strip standing in the slider's slot — or information, which belongs to
 * "Transaction details" (one line above the slider where a host has no such sheet). Waits and
 * to-dos are the plain word.
 */
import type { HelpTopicId } from './help-topics';

/** The slider's word while the account's last transaction is still being checked on chain. */
export const CHECKING_ON_CHAIN = 'Checking on chain…';

/** What a signing slider says of an account with no key here: one word on every screen. */
export const WATCH_ONLY_WORD = 'Watch-only account';

/**
 * What a line is: something blocking the slide, a failed attempt, an attempt whose outcome is
 * not known (it may still land), a wait that passes by itself, or what is still to be done.
 */
export type SliderCause = 'blocker' | 'failed' | 'unconfirmed' | 'wait' | 'todo';

export interface SliderLine {
    readonly word: string;
    readonly cause: SliderCause;
    /** A route's error: said on the slider, whose signer button picks another route. */
    readonly route?: true;
    /** The full sentence, where the word alone does not say it. */
    readonly sentence?: string;
    readonly helpTopic?: HelpTopicId;
}

/** A cure that is one tap: reading again, switching the account, opening the settings. */
export interface SliderRemedy {
    readonly press: () => void;
    readonly hint: string;
}

/** The form's first unmet condition. Only it carries a cure: a tap acts on a shut slider. */
export interface IssueLine extends SliderLine {
    readonly remedy?: SliderRemedy;
}

export interface SigningSliderInput {
    /** A transaction of this form in the air, started here or elsewhere. */
    readonly flight: { readonly word: string } | null;
    /** The account's last transaction still being checked on chain. */
    readonly chainWait: { readonly sentence: string } | null;
    /**
     * Shut without a word of its own — the screen not focused, the account's busy check not
     * answered, a route or a refill settling: the ready words on a shut slider.
     */
    readonly gate: boolean;
    /** The form's first unmet condition, in the form's own order. */
    readonly issue: IssueLine | null;
    /** What the last attempt said; the host clears it when what it was about changes. */
    readonly attempt: SliderLine | null;
    readonly ready: { readonly slide: string; readonly release: string };
    /** A recompute too short to announce: the ready words held, gesture and all. */
    readonly quietHold?: boolean;
    /** The host has the fault strip in the slider's slot (the amount forms). */
    readonly strip: boolean;
}

export interface SliderSentence {
    readonly text: string;
    readonly helpTopic?: HelpTopicId;
    readonly tone: 'error' | 'warning' | 'info';
}

export interface SigningSliderFace {
    readonly slideLabel: string;
    readonly releaseLabel: string;
    readonly labelTone: 'error' | undefined;
    readonly disabled: boolean;
    readonly held: boolean;
    readonly onBlockedPress: (() => void) | undefined;
    readonly accessibilityHint: string | undefined;
    /** The blocker the fault strip says in the slider's place, with its cure; null: the slider. */
    readonly stripLine: IssueLine | null;
    /**
     * The one sentence that stands with the slider, first in "Transaction details", with its
     * tone: red for an error, a warning for an outcome not known yet (which wins over all),
     * information otherwise.
     */
    readonly sentence: SliderSentence | null;
    /**
     * The one line above the slider where a host has no "Transaction details": the sentence
     * when it is information — an error there is the slider's word alone.
     */
    readonly note: SliderSentence | null;
    /** What is said aloud when it changes; null for a wait, a to-do or the ready words. */
    readonly announcement: string | null;
}

const RED: ReadonlySet<SliderCause> = new Set(['blocker', 'failed']);

/** The face, by one precedence: what is in the air, then what blocks, then what failed, then waits. */
export function signingSlider(input: SigningSliderInput): SigningSliderFace {
    const { issue, attempt } = input;
    const unconfirmed = attempt?.cause === 'unconfirmed' ? attempt : null;
    const failed = attempt?.cause === 'failed' ? attempt : null;
    const quiet = input.quietHold === true && (issue === null || issue.cause === 'wait');

    // The line the slider says, and whether it is the issue (whose cure it carries).
    let shown: SliderLine | null;
    let important = false;
    if (input.flight) {
        shown = { word: input.flight.word, cause: 'wait' };
        important = true;
    } else if (input.chainWait) {
        shown = { word: CHECKING_ON_CHAIN, cause: 'wait', sentence: input.chainWait.sentence };
        important = true;
    } else if (unconfirmed) {
        shown = unconfirmed;
    } else if (issue && (issue.cause === 'blocker' || issue.cause === 'todo')) {
        shown = issue;
    } else if (failed) {
        shown = failed;
    } else if (issue && !quiet) {
        shown = issue;
    } else {
        shown = null;
    }
    const shownIssue = shown !== null && shown === issue ? issue : null;

    const disabled =
        input.flight !== null ||
        input.chainWait !== null ||
        unconfirmed !== null ||
        input.gate ||
        (issue !== null && !quiet);
    const stripLine =
        input.strip && shownIssue?.cause === 'blocker' && !shownIssue.route ? shownIssue : null;

    const sentenceLine = unconfirmed?.sentence ? unconfirmed : shown?.sentence ? shown : null;
    const sentence: SliderSentence | null = sentenceLine?.sentence
        ? {
              text: sentenceLine.sentence,
              ...(sentenceLine.helpTopic ? { helpTopic: sentenceLine.helpTopic } : {}),
              tone:
                  sentenceLine === unconfirmed
                      ? 'warning'
                      : RED.has(sentenceLine.cause)
                        ? 'error'
                        : 'info',
          }
        : null;
    const spoken =
        shown && (important || shown.sentence !== undefined || shown.cause !== 'wait')
            ? shown.cause === 'todo' && shown.sentence === undefined
                ? null
                : (shown.sentence ?? shown.word)
            : null;

    return {
        slideLabel: shown?.word ?? input.ready.slide,
        releaseLabel: input.ready.release,
        labelTone: shown && RED.has(shown.cause) ? 'error' : undefined,
        disabled,
        held: quiet && !disabled,
        onBlockedPress: shownIssue?.remedy?.press,
        accessibilityHint: shownIssue?.remedy?.hint,
        stripLine,
        sentence,
        note: sentence && sentence.tone !== 'error' ? sentence : null,
        announcement: unconfirmed?.sentence ?? spoken,
    };
}
