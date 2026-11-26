/**
 * Every icon the app draws, named by what it means — never by its drawing or by the font it
 * replaced. A meaning has one icon; two meanings may share a drawing only where
 * `docs/ui-rules.md` (Icons) says so.
 *
 * Families are built the way SF Symbols builds its badged symbols: a base names the thing, a
 * mark in the bottom-right corner names what happens to it (create, import, waiting…). Every
 * glyph with people is made of the one person, reused and cut behind its neighbour, never
 * redrawn.
 */
import { FEATHER, TABLER, TABLER_FILLED } from './contours';
import { circle, cut, group, painted, path, rect, type IconGlyph, type IconNode } from './nodes';

const f = FEATHER;

// ---- our own drawings ----

/** The one person (Feather's user). */
const PERSON: readonly IconNode[] = [
    circle(12, 7, 4),
    path('M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2'),
];
/** The person as an area: what a person in front hides of the one behind. */
const PERSON_AREA = painted(PERSON, 'solid');
/** The person with its head filled: a selected filter. */
const PERSON_ON: readonly IconNode[] = [circle(12, 7, 4, 'filled'), PERSON[1]];

/** Air left around a shape cut out of the one behind it, in grid units. */
const GAP = 5.5;

/** Two of the person: one stands for the other. */
const pair = (back: readonly IconNode[], front: readonly IconNode[]): IconNode[] => [
    cut([group(4.2, 0.8, 0.86, back)], [group(-3, 2.6, 0.86, PERSON_AREA)], GAP),
    group(-3, 2.6, 0.86, front),
];
/** Three of the person: one account, several signers. */
const trio = (person: readonly IconNode[]): IconNode[] => [
    cut(
        [group(-1.2, 0.6, 0.6, person), group(10, 0.6, 0.6, person)],
        [group(4.4, 8.2, 0.6, PERSON_AREA)],
        GAP
    ),
    group(4.4, 8.2, 0.6, person),
];
const TWO = pair(PERSON, PERSON);
/** The pure proxy: the second person dashed — an account with no key of its own. */
const TWO_PURE = pair(painted(PERSON, 'dashed'), PERSON);
/**
 * The same two where they always stand, for a corner mark: the back person is its head alone, the
 * corner leaving nothing of its body but a crumb.
 */
const TWO_CORNERED = pair([PERSON[0]], PERSON);
const TWO_PURE_CORNERED = pair(painted([PERSON[0]], 'dashed'), PERSON);
const THREE = trio(PERSON);

/** The marks, centred on (18.5, 18.5). */
const MARK = {
    plus: [path('M18.5 14.8v7.4M14.8 18.5h7.4')],
    import: [
        path('M14.8 20.4v.9a1.5 1.5 0 0 0 1.5 1.5h4.4a1.5 1.5 0 0 0 1.5-1.5v-.9'),
        path('M18.5 14.2v5.8'),
        path('M16.2 17.8l2.3 2.3 2.3-2.3'),
    ],
    clock: [circle(18.5, 18.5, 4.6), path('M18.5 16.3v2.4l1.5 1')],
    search: [circle(17.9, 17.9, 3.1), path('M20.2 20.2l2.2 2.2')],
    check: [path('M15.4 18.6l2.1 2.1 4.2-4.4')],
} satisfies Record<string, readonly IconNode[]>;

/**
 * A base with a mark in its corner. A base stays where it stands; only one with room to spare at
 * its left edge may step up and left: past the grid's edge a line is cut off.
 */
function marked(
    base: readonly IconNode[],
    mark: readonly IconNode[],
    shift: readonly [number, number] = [0, 0]
): IconNode[] {
    return [
        cut([group(shift[0], shift[1], 1, base)], [circle(18.5, 18.5, 6.4, 'solid')], 0),
        ...mark,
    ];
}
const SHIFT_PERSON = [-1.5, -0.8] as const;

/** The key of an account of one's own: a crypto key, τ in its bow. */
const KEY: readonly IconNode[] = [
    circle(15.5, 8.5, 5.6),
    path('M13 7h5'),
    path('M15.5 7v3.3a1.3 1.3 0 0 0 2 1.1'),
    path('M11.4 12.6 3 21'),
    path('M5.6 18.4l1.9 1.9'),
    path('M8.1 15.9l1.6 1.6'),
];
/** A recovery phrase: a card of words. */
const SEED: readonly IconNode[] = [
    rect(3, 3, 17, 17, 2.5),
    path('M6.5 8h3.5M13 8h3.5M6.5 11.5h3.5M13 11.5h3.5M6.5 15h3.5M13 15h3.5'),
];
const QR: readonly IconNode[] = [
    rect(3, 3, 6, 6, 1),
    rect(15, 3, 6, 6, 1),
    rect(3, 15, 6, 6, 1),
    path('M6 6h.01M18 6h.01M6 18h.01'),
    path(
        'M12 3v2M12 9v3h-3M3 12h.01M15 12h2M21 12v.01M12 16v.01M12 21v-2M21 15h-3a2 2 0 0 0-2 2v4M21 21v.01'
    ),
];
/** Transfer from the extension: the run of QR codes it shows, the front one whole. */
const QR_RUN: IconNode[] = [
    cut([rect(7, 2, 15, 15, 2.5)], [rect(2, 7, 15, 15, 2.5, 'solid')], GAP),
    group(1.4, 6.4, 0.64, QR),
];
const LEDGER: readonly IconNode[] = [
    path(
        'M3 7V4.5C3 3.67157 3.67157 3 4.5 3H9M14 15.0001H11.5C10.6716 15.0001 10 14.3285 10 13.5001V9.00012M21 7V4.5C21 3.67157 20.3284 3 19.5 3H15M3 17V19.5C3 20.3284 3.67157 21 4.5 21H9M21 17V19.5C21 20.3284 20.3284 21 19.5 21H15'
    ),
];
/** τ in a ring of arrows. */
const SWAP_RING: readonly IconNode[] = [
    path('M2 11.46A10 10 0 0 1 20.26 6.35L20.91 7'),
    path('M20.91 2.87V7H16.78'),
    path('M22 12.54A10 10 0 0 1 3.74 17.65L3.09 17'),
    path('M3.09 21.13V17H7.22'),
];
const TAU_IN_RING: readonly IconNode[] = [
    path('M8.6 8.8h6.8'),
    path('M12 8.8v5.4a1.7 1.7 0 0 0 2.6 1.4'),
];
/** A wallet, closed so its body can take the selected fill; the pocket stays open. */
const WALLET_POCKET =
    'M20.5 11.4h-3.4a1.9 1.9 0 0 0 0 3.8h3.4a.5.5 0 0 0 .5-.5v-2.8a.5.5 0 0 0-.5-.5z';
const WALLET: readonly IconNode[] = [
    path('M4 7.5V18a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-3.8'),
    path('M20 11.4V8.5a1 1 0 0 0-1-1H6a2 2 0 0 1 0-4h11v4'),
    path(WALLET_POCKET),
];
/** Selected: the wallet as drawn, its strap filled. */
const WALLET_ON: readonly IconNode[] = [WALLET[0], WALLET[1], path(WALLET_POCKET, 'filled')];
/** Left out of the portfolio: its pie struck through, the stroke cut clear as eye-off's. */
const SLASH = path('M2 2 22 22');
const PORTFOLIO_OFF: IconNode[] = [cut(f['pie-chart'], [SLASH], 'line'), SLASH];
const PULSE = path('M22 12h-4l-3 9L9 3l-3 9H2');
const SUBNETS_LINES: readonly IconNode[] = [
    path('M18.5 18.5l2.5 2.5'),
    path('M4 6h16'),
    path('M4 12h4'),
    path('M4 18h4'),
];
const TILES = (paint?: 'filled'): IconNode[] => [
    rect(3.5, 3.5, 7, 7, 1.6, paint),
    rect(13.5, 3.5, 7, 7, 1.6, paint),
    rect(3.5, 13.5, 7, 7, 1.6, paint),
    rect(13.5, 13.5, 7, 7, 1.6, paint),
];
/** The code mark "< >", a quarter of the glyph. */
const CODE_QUARTER: readonly IconNode[] = [
    path('M16 14.6l-3.4 3.9 3.4 3.9'),
    path('M19.4 14.6l3.4 3.9-3.4 3.9'),
];
const ARROW_QUARTER: readonly IconNode[] = [path('M13 18.8h9'), path('M18.9 15.5l3.3 3.3-3.3 3.3')];

const own = {
    restore: [path('M4 12a8 8 0 1 0 2.34-5.66'), path('M9.93 6.02 6.34 6.34 6.66 2.75')],
    /** Restore's ring turned the other way: what is kept, as against what is brought back. */
    backup: [path('M20 12a8 8 0 1 1-2.34-5.66'), path('M14.07 6.02 17.66 6.34 17.34 2.75')],
    /** A torn-off receipt with its lines, and no currency sign: a record of what was signed. */
    receipt: [
        path('M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z'),
        path('M14 8H8'),
        path('M16 12H8'),
        path('M13 16H8'),
    ],
    amounts: [
        path('M2 9.5c.6-.9 1.4-1.3 2.4-1.3h5.2'),
        path('M6.2 8.2v7.2a1.9 1.9 0 0 0 2.9 1.6'),
        path('M17.5 4v16'),
        path('M20.5 7.2h-4a2.2 2.2 0 0 0 0 4.4h2a2.2 2.2 0 0 1 0 4.4H14'),
    ],
    bank: [
        path('M3 9.5 12 3.5l9 6z'),
        path('M10.4 7.2h3.2'),
        path('M12 7.2v1.3'),
        path('M5 12.5v6M9.7 12.5v6M14.3 12.5v6M19 12.5v6'),
        path('M3 21.5h18'),
    ],
    wallpaper: [
        path('M3 8V5a2 2 0 0 1 2-2h3'),
        path('M16 3h3a2 2 0 0 1 2 2v3'),
        path('M21 16v3a2 2 0 0 1-2 2h-3'),
        path('M8 21H5a2 2 0 0 1-2-2v-3'),
        path('M7 16.5l3.2-4 2.4 2.9 1.7-2 2.7 3.1z'),
        circle(15.5, 8.5, 1.5),
    ],
    relay: [
        path('M4.9 16.1C1 12.2 1 5.8 4.9 1.9'),
        path('M7.8 4.7a6.14 6.14 0 0 0-.8 7.5'),
        circle(12, 9, 2),
        path('M16.2 4.8c2 2 2.26 5.11.8 7.47'),
        path('M19.1 1.9a9.96 9.96 0 0 1 0 14.1'),
        path('M9.5 18h5'),
        path('M8 22l4-11 4 11'),
    ],
    siteUnverified: [
        path('M20.9 12.9A9 9 0 1 0 12.9 20.9'),
        path('M3 12h11'),
        path('M12 3a14 14 0 0 1 3.4 7.2'),
        path('M12 3a14 14 0 0 0 0 18'),
        circle(18.5, 18.5, 4),
        path('M18.5 20.6v.01'),
        path('M17.4 17.1a1.2 1.2 0 1 1 1.6 1.4c-.3.1-.5.4-.5.7'),
    ],
    mevShield: [path('M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'), path('m9 12 2 2 4-4')],
    /**
     * A pen and the signature it leaves (after Fluent's signature, drawn in the one line),
     * scaled and centred so its line reaches the grid's edges (1–23) across.
     */
    signer: [
        group(-1.005, 0.031, 1.036, [
            path(
                'M14.5 3.5 4.53 13.47a1.5 1.5 0 0 0-.39.66L2.9 18.6l4.47-1.22a1.5 1.5 0 0 0 .66-.39L18 7a2.47 2.47 0 0 0-3.5-3.5z'
            ),
            path('M18.4 7.8c1.15 1.4 1.1 2.89.03 3.96l-2 2'),
            path(
                'M7 19.8c2.4.3 3.9-.4 5.3-1.8.9-.9 1.5-1.5 2.45-1.5.9 0 1.3.55 1.6 1.75.3 1.1.6 1.6 1.35 1.9.7.3 1.25.2 1.95-.25.6-.4 1.4-1.05 2.55-1.35'
            ),
        ]),
    ],
    savant: [
        path(
            'M9 4.5a.75.75 0 0 1 .721.544l.813 2.846a3.75 3.75 0 0 0 2.576 2.576l2.846.813a.75.75 0 0 1 0 1.442l-2.846.813a3.75 3.75 0 0 0-2.576 2.576l-.813 2.846a.75.75 0 0 1-1.442 0l-.813-2.846a3.75 3.75 0 0 0-2.576-2.576l-2.846-.813a.75.75 0 0 1 0-1.442l2.846-.813A3.75 3.75 0 0 0 7.466 7.89l.813-2.846A.75.75 0 0 1 9 4.5ZM18 1.5a.75.75 0 0 1 .728.568l.258 1.036c.236.94.97 1.674 1.91 1.91l1.036.258a.75.75 0 0 1 0 1.456l-1.036.258c-.94.236-1.674.97-1.91 1.91l-.258 1.036a.75.75 0 0 1-1.456 0l-.258-1.036a2.625 2.625 0 0 0-1.91-1.91l-1.036-.258a.75.75 0 0 1 0-1.456l1.036-.258a2.625 2.625 0 0 0 1.91-1.91l.258-1.036A.75.75 0 0 1 18 1.5ZM16.5 15a.75.75 0 0 1 .712.513l.394 1.183c.15.447.5.799.948.948l1.183.395a.75.75 0 0 1 0 1.422l-1.183.395c-.447.15-.799.5-.948.948l-.395 1.183a.75.75 0 0 1-1.422 0l-.395-1.183a1.5 1.5 0 0 0-.948-.948l-1.183-.395a.75.75 0 0 1 0-1.422l1.183-.395c.447-.15.799-.5.948-.948l.395-1.183A.75.75 0 0 1 16.5 15Z',
            'solid'
        ),
    ],
} satisfies Record<string, readonly IconNode[]>;

const one = (nodes: readonly IconNode[], selected?: readonly IconNode[]): IconGlyph =>
    selected ? { nodes, selected } : { nodes };

// ---- the icons, by meaning ----

export const ICONS = {
    // moving around
    open: one(f['chevron-right']),
    back: one(f['chevron-left']),
    expand: one(f['chevron-down']),
    collapse: one(f['chevron-up']),
    close: one(f.x),
    next: one(f['arrow-right']),
    slide: one(f['arrow-right']),
    external: one(f['external-link']),
    more: one(f['more-vertical']),
    // actions
    add: one(f.plus),
    remove: one(f.minus),
    delete: one(f['trash-2']),
    backspace: one(f.delete),
    rename: one(f['edit-2']),
    compose: one(f.edit),
    /** Who signs: the route a call is signed by. */
    signer: one(own.signer),
    copy: one(f.copy),
    paste: one(f.clipboard),
    search: one(f.search),
    share: one(f.upload),
    import: one(f.download),
    backup: one(own.backup),
    restore: one(own.restore),
    regenerate: one(f['refresh-cw']),
    retry: one(f['refresh-cw']),
    disable: one(f.slash),
    'log-in': one(f['log-in']),
    'log-out': one(f['log-out']),
    // state
    done: one(f.check),
    checkbox: one(f.square, f['check-square']),
    success: one(f['check-circle']),
    failure: one(f['x-circle']),
    help: one(f['help-circle']),
    warning: one(f['alert-circle']),
    info: one(f.info),
    about: one(f.info),
    'account-details': one(f.info),
    locked: one(f.lock),
    // The extension's own padlock for its Locked stake door: one drawing with App Lock (2026-11-10).
    'locked-stake': one(f.lock),
    show: one(f.eye),
    hide: one(f['eye-off']),
    'hidden-account': one(PORTFOLIO_OFF),
    time: one(f.clock),
    pending: one(f.clock, TABLER_FILLED.clock),
    /**
     * The Activity page: what this phone signed and how it ended — its receipts. Not a clock
     * (Pending's), and not the pulse, which is the Metrics tab's.
     */
    activity: one(own.receipt),
    favorite: one(f.star, TABLER_FILLED.star),
    notifications: one(f.bell, TABLER_FILLED.bell),
    'alerts-off': one(f['bell-off']),
    smile: one(f.smile),
    // money
    send: one(f.send),
    receive: one(f.download),
    sent: one(f['arrow-up-right']),
    received: one(f['arrow-down-left']),
    swap: one(
        [...SWAP_RING, ...TAU_IN_RING],
        [cut([circle(12, 12, 7.2, 'solid')], TAU_IN_RING, 'line'), ...SWAP_RING]
    ),
    flip: one(f.repeat),
    wallet: one(WALLET, WALLET_ON),
    portfolio: one(f['pie-chart']),
    positions: one(f.layers),
    baskets: one(f.package),
    root: one(f.package),
    claim: one(f.gift),
    'market-cap': one(own.bank),
    volume: one(f['bar-chart-2']),
    amounts: one(own.amounts),
    fiat: one(f['dollar-sign']),
    'price-up': one(f['arrow-up']),
    'price-down': one(f['arrow-down']),
    'trend-up': one(f['trending-up']),
    'trend-down': one(f['trending-down']),
    // accounts
    'create-account': one(marked(KEY, MARK.plus)),
    'import-account': one(marked(KEY, MARK.import)),
    secret: one(SEED),
    'watch-only': one(f.eye),
    'transfer-from-extension': one(QR_RUN),
    'scan-qr': one(QR),
    ledger: one(LEDGER),
    'ledger-find': one(marked(LEDGER, MARK.search)),
    'ledger-off': one(TABLER['bluetooth-off']),
    'ledger-unlock': one(f.lock),
    // The mark of the app to open on the device (Simple Icons, CC0).
    'ledger-open-app': one([
        path(
            'M12 0c2.39 0 4.328 1.127 4.328 2.517S14.39 5.034 12 5.034S7.672 3.907 7.672 2.517S9.61 0 12 0m0 18.966c2.39 0 4.328 1.127 4.328 2.517S14.39 24 12 24s-4.328-1.127-4.328-2.517S9.61 18.966 12 18.966M1.606 6C2.8 3.93 4.747 2.816 5.952 3.511s1.212 2.937.017 5.007s-3.141 3.182-4.345 2.489S.411 8.07 1.606 6m16.427 9.483c1.2-2.07 3.139-3.184 4.343-2.489s1.211 2.936.016 5.006s-3.14 3.185-4.344 2.49s-1.211-2.937-.015-5.007m-16.409-2.49c1.205-.7 3.15.419 4.346 2.489s1.187 4.311-.018 5.007S2.8 20.07 1.607 18s-1.187-4.311.017-5.007m16.425-9.481c1.2-.695 3.149.419 4.344 2.489s1.188 4.311-.016 5.007s-3.148-.42-4.343-2.49s-1.188-4.311.015-5.006',
            'solid'
        ),
    ]),
    'ledger-verify': one(f.eye),
    'ledger-approve': one(f['edit-2']),
    person: one(PERSON),
    holders: one(PERSON),
    accounts: one([
        cut([group(-2, -1, 1, PERSON)], [circle(17.6, 17.6, 5.4, 'solid')], GAP),
        group(11.2, 11.2, 0.53, TABLER.settings),
    ]),
    validators: one(marked(PERSON, MARK.check, SHIFT_PERSON)),
    identity: one([
        rect(2, 4, 20, 16, 2),
        group(3.4, 5.6, 0.42, PERSON),
        path('M14 10h5'),
        path('M14 14h3.5'),
    ]),
    'dev-accounts': one([cut([group(-2, -1, 1, PERSON)], CODE_QUARTER, GAP), ...CODE_QUARTER]),
    // A route's step, pointing from the account that signs to the one it signs for.
    'signs-for': one(f['arrow-left']),
    proxy: one(TWO),
    'pure-proxy': one(TWO_PURE),
    'proxy-create': one(marked(TWO_CORNERED, MARK.plus)),
    'pure-proxy-create': one(marked(TWO_PURE_CORNERED, MARK.plus)),
    'proxy-import': one(marked(TWO_CORNERED, MARK.import)),
    'pure-proxy-import': one(marked(TWO_PURE_CORNERED, MARK.import)),
    announcement: one(marked(TWO_CORNERED, MARK.clock)),
    'pure-proxy-waiting': one(marked(TWO_PURE_CORNERED, MARK.clock)),
    'transfer-ownership': one([cut(TWO_PURE, ARROW_QUARTER, GAP), ...ARROW_QUARTER]),
    multisig: one(THREE, trio(PERSON_ON)),
    'multisig-create': one(marked(THREE, MARK.plus)),
    'multisig-import': one(marked(THREE, MARK.import)),
    operation: one(marked(THREE, MARK.clock)),
    // the app
    settings: one(f.settings),
    'swap-settings': one(f.settings),
    security: one(f.shield),
    'mev-shield': one(own.mevShield),
    advanced: one(f.sliders),
    'start-page': one(f.home),
    auto: one(f.zap),
    theme: one(f.sun),
    'theme-system': one(TABLER_FILLED.contrast),
    'theme-dark': one(f.moon),
    'theme-light': one(f.sun),
    effects: one(own.wallpaper),
    developers: one(TABLER.code),
    testnet: one(TABLER.code),
    node: one(f.server),
    'dev-relay': one([cut(own.relay, CODE_QUARTER, GAP), ...CODE_QUARTER]),
    'dev-icon': one(f.smartphone),
    document: one(f['file-text']),
    website: one(f.globe),
    site: one(f.globe),
    'site-unverified': one(own.siteUnverified),
    'subnet-identity': one([
        rect(2, 4, 20, 16, 2),
        path('M8.4 8.4l3.12 1.8v3.6L8.4 15.6l-3.12-1.8v-3.6z'),
        path('M14 10h5'),
        path('M14 14h3.5'),
    ]),
    columns: one(f.columns),
    pin: one(TABLER.pin),
    'face-id': one(TABLER['face-id']),
    savant: one(own.savant),
    'chat-history': one(TABLER.messages),
    feedback: one(f['message-circle']),
    planning: one(f.list),
    tool: one(f.tool),
    working: one(f.settings),
    waiting: one(f.circle),
    // lists
    'sorted-down': one(TABLER_FILLED['caret-down']),
    'sorted-up': one(TABLER_FILLED['caret-up']),
    sort: one(TABLER.selector),
    // brands, as lines
    discord: one(TABLER['brand-discord']),
    x: one(TABLER['brand-x']),
    github: one(TABLER['brand-github']),
    linkedin: one(TABLER['brand-linkedin']),
    // the tab bar: each tab fills its own part when selected
    'tab-metrics': one(
        [PULSE],
        [path('M6 12 9 3 12 12z M12 12 15 21 18 12z', 'solid'), path('M2 12h20'), PULSE]
    ),
    'tab-subnets': one(
        [circle(15, 15, 4), ...SUBNETS_LINES],
        [circle(15, 15, 4, 'filled'), ...SUBNETS_LINES]
    ),
    'tab-more': one(TILES(), TILES('filled')),
    // the More page's two views, the one shown drawn in its header
    'view-tiles': one([
        rect(4.5, 3, 5, 5, 1.3),
        path('M4.5 10.5h5'),
        rect(14.5, 3, 5, 5, 1.3),
        path('M14.5 10.5h5'),
        rect(4.5, 13, 5, 5, 1.3),
        path('M4.5 20.5h5'),
        rect(14.5, 13, 5, 5, 1.3),
        path('M14.5 20.5h5'),
    ]),
    'view-list': one([
        rect(3, 3, 4, 4, 1.2),
        path('M10 5h11'),
        rect(3, 10, 4, 4, 1.2),
        path('M10 12h11'),
        rect(3, 17, 4, 4, 1.2),
        path('M10 19h11'),
    ]),
} satisfies Record<string, IconGlyph>;

export type IconName = keyof typeof ICONS;
