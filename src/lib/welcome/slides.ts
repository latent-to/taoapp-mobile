/**
 * The welcome slides: every word the welcome pager shows, in one table, and which slides a
 * phone gets.
 *
 * The copy lives here and nowhere in the screen, so translation wraps one table instead
 * of hunting through components. Figures inside the copy are placeholders filled at
 * render time (`{amount}`), never sentences glued together around a number. The figures
 * the slides draw are illustrations of the feature, not the user's data — the one live
 * figure, TAO's price, comes from the price context and is left out when it is unknown.
 *
 * Names stay untranslated: TAO, α, τ, MEV Shield, Savant, Face ID, Ledger.
 */
import type { WelcomeSceneId } from './network-scenes';

export interface WelcomeSlide {
    id: WelcomeSceneId;
    title: string;
    body: string;
}

export const WELCOME_SLIDES: readonly WelcomeSlide[] = [
    {
        id: 'network',
        title: 'All of Bittensor, live',
        body: 'Every subnet in one place. Prices, emissions and validators as they move.',
    },
    {
        id: 'stake',
        title: 'Stake that earns on its own',
        body: 'Pick a subnet and a validator. Emissions add to your stake every tempo.',
    },
    {
        id: 'swap',
        title: "Swaps bots can't see",
        body: 'MEV Shield encrypts your swap until it lands in a block.',
    },
    {
        id: 'savant',
        title: 'Ask Savant',
        body: 'An AI that reads the chain. Ask a question, get an answer with numbers.',
    },
    {
        id: 'keys',
        title: 'Your keys stay yours',
        body: 'Face ID, Ledger and encrypted backups. Nothing signs without you.',
    },
    {
        id: 'watch',
        title: 'Your portfolio on your wrist',
        body: 'Portfolio and TAO price on your watch, right on the watch face.',
    },
    {
        id: 'alerts',
        title: 'Alerts that find you',
        body: 'Set a price once. A push arrives the moment it is crossed.',
    },
];

/** The name beside the lettermark above every slide's title. */
export const WELCOME_BRAND = 'TAOApp';

/** The words drawn inside the slides' illustrations. */
export const WELCOME_ILLUSTRATION_COPY = {
    stakeLabel: 'Your stake',
    stakeAmount: '{amount}',
    swapPlain: 'swap 25 τ → α',
    swapCaptionPlain: 'your swap',
    swapCaptionSealed: 'encrypted until it lands in a block',
    shieldPill: 'MEV Shield on',
    savantQuestion: 'How much did my stake earn this week?',
    savantAnswer: '+{amount} τ in 7 days. That is {percent}% more than the week before.',
    chipFaceId: 'Face ID',
    chipLedger: 'Ledger',
    chipBackup: 'Backup',
    watchLabel: 'Portfolio',
    alertTarget: 'Your target',
    alertTitle: 'Price alert',
    alertWhen: 'now',
    alertBody: 'α is above your target of τ {amount}',
    priceSymbol: 'TAO',
} as const;

/**
 * The line under Welcome's buttons. `{terms}` and `{privacy}` are where the two links go,
 * so a translation can place them wherever its sentence needs them.
 */
export const WELCOME_LEGAL_COPY = {
    sentence: 'By using TAOApp, you agree to our {terms} and {privacy}.',
    // Non-breaking spaces: a link's name never splits across lines.
    terms: 'Terms\u00A0of\u00A0Service',
    privacy: 'Privacy\u00A0Policy',
} as const;

/** A sentence split around its `{name}` placeholders: text runs and the names between them. */
export function splitCopy(template: string): Array<{ text: string } | { slot: string }> {
    const parts: Array<{ text: string } | { slot: string }> = [];
    const pattern = /\{(\w+)\}/g;
    let last = 0;
    for (let match = pattern.exec(template); match; match = pattern.exec(template)) {
        if (match.index > last) parts.push({ text: template.slice(last, match.index) });
        parts.push({ slot: match[1] });
        last = match.index + match[0].length;
    }
    if (last < template.length) parts.push({ text: template.slice(last) });
    return parts;
}

/** The illustrations' sample figures, as the numbers they are. */
export const WELCOME_SAMPLE_FIGURES = {
    stakeAlpha: 1204.0412,
    stakeStepAlpha: 0.0007,
    savantTao: 44.82,
    savantPercent: 5.27,
    watchUsd: 529671,
    watchTao: 1284.52,
    watchChangePercent: 3.12,
    alertTargetTao: 0.05,
} as const;

/** Fills `{name}` placeholders. */
export function fillCopy(template: string, values: Record<string, string>): string {
    return template.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);
}

export interface WelcomeSlideContext {
    /** Whether this phone has a watch app to show: the iPhone's Apple Watch app today. */
    hasWatchApp: boolean;
}

/**
 * The slides this phone gets. Welcome is what a first launch opens on, and a first launch
 * is on Finney: the slides tell what TAO.app does, whatever network a developer has since
 * pointed this install at. Only the watch waits for a watch app on this platform.
 */
export function visibleWelcomeSlides(context: WelcomeSlideContext): WelcomeSlide[] {
    return WELCOME_SLIDES.filter(slide => slide.id !== 'watch' || context.hasWatchApp);
}
