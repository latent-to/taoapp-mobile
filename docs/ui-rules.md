# UI rules

The living rules for icons, rows and pill rows, details sheets, the signing foot and help marks. The theme rules (tokens, type, radii,
`memoStyles`) are in [`AGENTS.md`](../AGENTS.md); this file does not repeat them.

## Icons

- **One set.** Every icon is `<Icon name role? tone? selected? />` from `@/src/components/icons`;
  the drawings are plain data in `src/icons` (no React Native in it, so the extension can draw
  the same set). No icon font, no glyph component of its own, no SVG icon drawn elsewhere.
  `one-icon-set.test.ts` fails on an `@expo/vector-icons` import, a retired glyph component, an
  `<Icon size=…>` and a literal name missing from `ICONS`.
- **Named by meaning**, never by the drawing or a font's name (`receive`, `watch-only`, `proxy`).
  One meaning, one icon. Two meanings share a drawing only where `ICONS` already does: `next` /
  `slide`, `import` / `receive`, `regenerate` / `retry`, `info` / `about` / `account-details`,
  `show` / `watch-only` / `ledger-verify`, `locked` / `ledger-unlock` / `locked-stake` (the
  extension's padlock, 2026-11-10), `rename` /
  `ledger-approve`, `baskets` / `root`, `person` / `holders`, `settings` / `swap-settings` /
  `working`, `theme` / `theme-light`, `developers` / `testnet`, `website` / `site`, `time` /
  `pending` (its clock unselected). Document new shared meanings with their tests; `glyphs.test.ts` fails on
  one not listed here, whatever notation its paths are written in.
- **Size is a role**, from `iconSizes` (`src/theme/index.tsx`), never points:

    | Role      | Size | Where                                                                              |
    | --------- | ---- | ---------------------------------------------------------------------------------- |
    | `badge`   | 10   | inside the 18 pt `DirectionBadge` on a logo or identicon (trade, transfer)         |
    | `inline`  | 16   | beside small text: (?) and (!), notices, badges, the copy mark                     |
    | `control` | 20   | default: buttons, header buttons, a one-line row's leading or trailing icon        |
    | `tab`     | 28   | the tab bar                                                                        |
    | `fold`    | 24   | the folded Savant glyph over the tab bar, in its 40 pt disc (44 pt to tap)         |
    | `hub`     | 36   | the More hub's doors as tiles; as rows, `control`                                  |
    | `mark`    | 44   | a two-line row's leading mark; the icon over a state (empty, failed, locked, done) |

- **One line weight**, 1.67 pt at every size (`ICON_LINE_POINTS`, `iconStrokeUnits`); not a
  parameter.
- **Colour is a tone** (`quiet` default, `secondary`, `primary`, `accent`, `onAccent`, `success`,
  `warning`, `danger`), or `color` with a theme colour the host has worked out — never a literal.
  A state flips the tone, not the colour. Hosts (header button, notice, badge, button, settings
  row) set role and tone; a screen hands over the name.
- **Selected state** (tab bar, header toggles) is the icon's own filled drawing (`selected`), in
  `accent`. A header switch between two views (More: tiles or rows) is not a toggle: it draws the
  view on screen, as τ/$ shows its currency, in `secondary`, with no selected drawing.
- **Families**: a base names the thing, a mark in the bottom-right corner names what happens to it
  (create, import, waiting). Corner marks only at `hub` and `mark`; at 20 they blur — except More
  as rows, whose doors keep the icons their tiles wear. Every glyph with people is built from the
  one person, reused and cut, never redrawn.
- **No plates.** No icon wears a plate, ring or tile of its own; a control, badge or notice keeps
  its shape and the icon inside it is bare (the Savant send disc and the trade corner badge are
  controls, not plates). A site of ours shows its picture (`SiteMark`), any other the `site` or
  `site-unverified` mark.
- **Empty lists** use `ListEmptyState` (`ui/PaginatedListShell.tsx`): a quiet `mark` over one line
  in body 15, secondary.
- **Not icons:** subnet logos, `TaoLettermark`, identicons, spinners, `Divider`, charts, the Ledger
  device art.
- A drawing whose selected state changes is rebuilt, never patched (`drawingKey`): react-native-svg
  paints a shape whose fill is taken away black. Tests draw `react-native-svg` as named stubs
  (`src/lib/__mocks__/react-native-svg.ts`).

## Rows, search and pill rows

- **Marks stand right.** In any row the text comes first and a (!) or (?) last, at the right
  edge; never a status glyph left of the words (`InlineNotice` draws its mark after the text).
- **A toast that opens something says so** (2026-11-12). A transaction's toast — Confirming, its
  verdict, "could not check" — whose Activity row exists wears the open chevron at its end, as a
  row that opens a page does, is at least 44pt tall and dims while pressed; a tap hides it and
  opens Activity on that row's details sheet (`openActivity`), a swipe only hides it, and to
  VoiceOver and TalkBack it is a button ("Opens Activity"). A toast with nothing to open wears no
  chevron. The transaction's lock-screen notification opens the same sheet, on every network.
- **More as rows** (2026-11-12). The header switch draws the More hub's groups as tiles or as
  rows, remembered on the phone. A row is the app's list row (`dataListRow`) at one line's height
  (`touchTarget` + `spacing.sm`), set in `spacing.sm` from the group titles: the door's icon at
  `control` in the accent and its name, with no chevron and no line between rows; the groups keep
  their titles and dotted lines. Pending keeps its two lines and chevron, its icon in the rows'
  column.
- **Search is a loupe in the header.** On a screen, `ActionSearchHeader`; in a sheet,
  `BottomModal`'s `titleSearch` (the loupe left of ✕, the field opening over the title). No search
  field of its own under a title.
- **Account rows without a selection fill sit flush.** A list of accounts picked with checkmarks
  (sites, backup, restore, dev accounts, signatories, Connect Ledger) uses `AccountListRow`
  `flush`, so the identicon lines up with the group title above; the inset exists only for a fill.
- **Three kinds of pill rows**, each from one source:
    - a choice (tabs, preferences, sort switches) is `SegmentedControl` or `InlineSegmented`; the
      filled form's chosen segment is the accent with the page's ink (`segment-look.ts`);
    - a table header is `SortHeaderLabel`: quiet titles, the sorted one in full ink with its caret
      — no accent and no fill, which would break the alignment over the columns;
    - a row of commands (25% · 50% · 75% · MAX) is tint capsules (`CommandCapsule`,
      `commandDress`); a command row never holds a filled member.

## Switching tabs

- **A switch moves toward the tab chosen**, by tap or from code (Buy, Sell, the wallet's Swap
  tile) alike: one movement however far the jump, timed in `tab-motion.ts` and read by the scenes
  and the marker together. No swipe between tabs.
- **The tab further right is on top and is the one that fades.** Chosen to the right, it slides
  in from the right as it fades in over the tab left behind; leaving to the right, it fades out
  as it slides away and uncovers the tab chosen. The fade takes only the first quarter of the
  movement (`fadeSpan`), so the two pages are seen together for an instant, not through the
  switch. The tab underneath stays opaque and drifts half as far. A tab that is slow to draw (a first visit, a wake from its pause) therefore leaves a
  whole screen in view and at worst lands at once — never an empty frame.
- **The marker** is the extension's rule under the active tab (`TabMarker`, accent, 24 × 2,
  under the label), travelling from the old tab to the new on the UI thread; the icon and label
  keep their accent.
- **Reduce Motion** (followed live): the scenes only fade, the marker fades out and back under
  the new tab instead of travelling.
- **What a leave resets is reset as the movement ends**, not on the tap: the swap's trade, a tab
  page's search, an open swipe row (`afterTabLeave`, `tab-switch.ts`). The page going away is
  seen as it was left; a page pushed over the tabs moves no tab, and resets at once. Which of the
  two a leave is, the tabs' own state says, not whether a movement was told of yet. The pause of
  a left tab (`TabActivity`) counts its half second from the tabs coming to rest, whichever of
  the leave and the movement's start it hears of first. That is sooner
  than a swipe row sent home settles, and the pause stops a movement where it stands: a row still
  moving as its tab is paused stands at once where it was going (`SwipeRow`), so the tab comes
  back with no row left a few points open.
- **On a window with room** (an unfolded foldable, an iPad) the bar's ground runs edge to edge
  and its items share the centred column, titles below the icons as on a phone (never beside
  them); the marker travels in the same column. The Ask Savant field stands in the column too;
  its seam still runs edge to edge.
- **Ask Savant rides on the tab bar** (`SavantDock`), not on a page: one dock over every tab, More
  included, outside the pages, so it stays put while they switch. A page only says what it asks
  about (`useSavantSubject`: the wallet without an account, the subnet a wallet or a swap is about);
  a tab whose page says nothing asks as the tab does. What a page said stays said through the
  pause of its tab, so the tab comes back asking what it asked, and is taken back only as the tabs
  go. Open or folded, Savant floats over the pages:
  their content runs on behind it, covered only by the field or the glyph's disc and the seam at
  their waist, and every page ends a gutter above it — one `useSavantFootClearance` under a list's
  last row and under the swap's keys alike. Focused, the row takes the page's ground for its ready
  questions, and the touches on that ground with it. The dock goes out of sight with the bar when the bar steps aside (the sideways subnet
  table), keeping a half-typed question, and its seam is the bar's edge, from edge to edge.

## Details sheets

On a window with room every sheet is 600 wide, centred, still rising from the bottom; its
content is the phone's (`useAppWindowLayout().sheetWidth`).

Measured against Swap's "Transaction details".

- **Blocks:** every details sheet lays out its body with `ui/SheetBlocks` — an optional head, then
  blocks with a dotted `Divider` between them (and under the head), `spacing.base` (16) apart.
  Hosts today: Swap and Send details, Account details, Pending Details, the four site sheets, the
  Lock sheet, a kept record's Record details.
- **Transaction details** (Swap, Send): one `TransactionDetailsRow` under the form — no figure on
  the row, its name quiet until the transaction is priced, then full ink and a chevron, Retry when
  the estimate failed; it opens whenever the slider's sentence stands, priced or not. Neither page
  carries a fee line of its own. Send's sheet: Transfer (From, To, Amount in τ only — every figure
  in τ, as Swap's), Sign with through a route (`CallPath` and `RouteOutcomeLine`: "Signs now" or
  what it waits for), then Costs (`routeCostRows` with who pays each, or "Network fee") and a
  Total last, unless another account pays every fee (it would repeat the amount).
- **Head:** a sheet names its subject in a head (a site sheet: `DappSiteHeader`). It goes without
  one only where the page behind already names it — Account details, Pending Details and the Lock
  sheet (the tapped row names the lock).
- **Groups and rows:** `DetailsGroup` (caption `GroupTitle`, overline 14, tertiary) and
  `DetailsRow` (label caption 14 tertiary, value body 15 + `amountFigures`, primary). Rows are flat,
  no card; only code-like blocks (`RawBytes`, a message to sign) and tiles keep one. A solid line
  only over a Total row. Where some rows copy, `DetailsGroup touchTarget` makes every row 44 tall;
  the group passes it by context, never by element identity.
- **Accounts:** a list of accounts is `AccountListRow` (44 mark) on every row, an unnamed one-line
  row included. An account as the value of a details row is `AccountInline` (identicon one body
  line tall, 21), with `CopyGlyph` when the row copies; cost rows draw "Paid from" this way
  (`CostRowLine`).
- **Marks:** (?) and (!) are `HelpHint` at its one size, `inline` 16 (44 touch from its slop); no
  size override anywhere.
- **Folds** `DetailsDisclosure`, notices `InlineNotice`, buttons `AppButton`, copy `useCopyValue`
  (toast, haptic, VoiceOver).
- Judge a sheet by its kind — details, list, form, content — against the app's pattern for that
  kind: form labels at body 15 and dotted lines between list rows are right there.

## The signing foot

Everything said at a signing slider is one of two groups (2026-10-31):

- **Error, blocker or failed attempt** — in red, never a banner, **where its cure is**. Cured on
  the slider — a route's error (the signer button picks another route), a failed attempt (slide
  again) — the slider's own word. Cured elsewhere — the amount, the account, the settings,
  reading again — the fault strip that stands in the slider's slot instead of the slider and the
  25–MAX shares, its tap the cure (Swap, Send, Basket). A host without that slot says every error
  on the slider. A shortfall on the account itself is the amount's; one on a route's signer is
  the route's ("Not enough TAO on Testnet").
- **Information** — how the route signs, an account held, an outcome not known yet ("Not
  confirmed yet"), a consequence ("Sent without MEV Shield on this route") — in "Transaction
  details"; where a host has no such sheet, one line above the slider (the face's `note`). Nothing
  is ever added above the "Transaction details" row.
- Waits ("Checking on chain…", "Updating…") and to-dos ("Enter an amount") are the slider's
  plain word.
- Between the "Transaction details" row and the control stand only the repeat command ("Open a
  second one") and the "Choose signer" / "Routes unavailable" button (`signing-foot.test.ts`).
  The sheet says the slider's one sentence first, then why the signer must be chosen.

One source: `useSigningSlider` (`src/hooks/useSigningSlider.ts`, over `src/lib/signing-slider.ts`) turns a host's state into the
slider's word, ink, disabling, press, held look, its one sentence with its tone and what is said
aloud, by one precedence — a flight, the chain's wait, an outcome not known yet (shut until its
review goes: another route or network keeps it), a blocker or to-do, a failed attempt (over a
self-driven recompute, not over a blocker), a wait, the ready words. A host never decides a
tone. The hook is the slider's one voice on both platforms (the track has no live region): a
line is said once, not again after a passing wait. A word's cause is decided where the word is made (`cta.ts`,
`send-transfer.ts`, …), never in a host. `signing-foot.test.ts` holds every slider to it.

## Words

The wording canon is the extension's en locale. An operation's verbs are its words — Approve,
Execute & Sign, Cancel operation, Withdraw announcement, Reject announcement, "No call data —
approve now, or provide call data to execute." (`PendingItemScreen.tsx`) — and new copy is read
against that canon before it ships.

## Help marks: (?) and (!)

How to write and place a topic: AGENTS.md, "Explaining things to the user". Whether a mark earns
its place:

- **Keep** — it explains a term or rule the label cannot and it changes a decision; or a (!) where
  money, access or control can be lost.
- **Remove** — the label already says it; the same mark is already on the screen; it explains UI
  mechanics; it sits on every row instead of once on the header; the section's mark covers it.
- **Retone** — (!) where nothing is at risk → (?) or none; (?) on a real risk → (!).
- **Merge** — several marks on one screen about one idea → one.
- Topic bodies explain the concept, not the controls ("tap one…", "load five more").
- Delete a topic only after `grep -rn "'<id>'" src e2e` finds no other use.

Mechanics:

- `DetailsRow help=` always draws a quiet (?), whatever the topic's tone; a (!) on a row needs
  `warning=`. A row that copies carries neither (no button inside a button). `help` may be live
  `HelpContent` built from the row's own figures (`LiveHelpHint`).
- `SettingsRow` draws its mark `quiet`: a warning topic shows a grey (!).
- A row that is one element (`SettingsRow`, `ToggleRow`, Account details' Default signer) keeps
  its (?) as an "Explain" accessibility action on that element; the mark itself is hidden from
  VoiceOver.
- `InlineNotice` with `helpTopic` makes the whole notice the door; its glyph follows the notice's
  tone, not the topic's. No `HelpHint` inside a notice.
- A (?), (!) or (i) opens something (2026-11-05). With nothing to open, no mark: the words say
  it, a notice without `helpTopic` included. Only the panel's own title and a toast keep a glyph.
- `HelpHint glyph="question"` draws (?) for a warning topic inside a container that already wears
  the warning.

Keep these help topics and their behavior consistent when changing the related controls:

- Claim Root: the "Too many for one claim" (?) and the `root-claim-too-heavy` wording.
- `swap-mev-shield`'s paragraph "the relay is set in More → Developers".
- Off Finney, APY and dividends read "—" with a (?); check before merging the two
  `validator-backend-figures` marks on Validator detail.
- Kept on purpose: `kill-holds-balance`, `swap-relay-charge`, the site route's three marks
  (`route-choices`, `site-route-limits`, `site-route-nonce`), the Transaction details (!) shown
  only on a price not live (`swap-price-not-live`), `dapp-danger-cancel-operation` as a warning.
