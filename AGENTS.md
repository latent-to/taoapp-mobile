# Contributor and agent guide

This document defines code conventions for TAOApp Mobile. For setup and checks, see
[docs/development.md](docs/development.md); for contributions, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Core Principle

**Never hardcode style values.** Always use theme tokens from `@/src/theme`.

```tsx
// BAD
fontSize: 14,
fontFamily: 'Onest_400Regular',
color: '#a78bfa',
padding: 16,

// GOOD
fontSize: typography.fontSize.sm,
fontFamily: typography.fontFamily.body,
color: colors.accent.primary,
padding: spacing.base,
```

---

## Theme Imports

```tsx
import {
    useTheme, // Hook to get current colors
    spacing, // Spacing tokens
    typography, // Font sizes and families
    textStyles, // Pre-built text style combinations
    borderRadius, // Border radius tokens
    shadows, // Shadow presets
    alpha, // Semantic hex alpha levels for transparent accent colors
    amountFigures, // The face and tabular digits of a figure
    iconSizes, // Icon sizes by role
    ColorPalette, // Type for colors
    ModeLayout, // Type for the app layout (radii, gutters)
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache'; // Style factory cache
import { useModeLayout } from '@/src/hooks/useModeLayout'; // Radii, screen padding, section gap
```

---

## Typography

### Font Sizes (SF Pro Guidelines)

| Token                      | Size | Usage                           |
| -------------------------- | ---- | ------------------------------- |
| `typography.fontSize.xs`   | 13px | Labels, smallest text           |
| `typography.fontSize.sm`   | 14px | Captions, secondary text        |
| `typography.fontSize.base` | 15px | Body text, default              |
| `typography.fontSize.md`   | 17px | Emphasized body text            |
| `typography.fontSize.lg`   | 19px | Section headers                 |
| `typography.fontSize.xl`   | 21px | Headings inside a page (h3)     |
| `typography.fontSize.xxl`  | 24px | Screen and sheet titles (h2)    |
| `typography.fontSize.xxxl` | 32px | Hero numbers, prices            |
| `typography.fontSize.hero` | 48px | The balance a wallet leads with |

### Font Families

The interface is set in Onest; JetBrains Mono is kept for what is read character by character
and for the Greek Onest lacks. Each weight is a separate font file — **never use `fontWeight` to
change weight**. Pick the role's `fontFamily` token. Font file names live only in
`src/theme/index.tsx` (`font-source.test.ts` fails on one anywhere else).

| Token                            | Font                   | Usage                                                                  |
| -------------------------------- | ---------------------- | ---------------------------------------------------------------------- |
| `typography.fontFamily.display`  | Onest Light            | Large display text, headings                                           |
| `typography.fontFamily.body`     | Onest Regular          | Body text, descriptions                                                |
| `typography.fontFamily.medium`   | Onest Medium           | Labels, captions, small emphasis                                       |
| `typography.fontFamily.semiBold` | Onest SemiBold         | Buttons, strong emphasis                                               |
| `typography.fontFamily.address`  | JetBrains Mono Regular | ss58 addresses, seed words, hashes                                     |
| `typography.fontFamily.amount`   | Onest Medium           | Figures: balances, prices, fees — via `amountFigures` and `AmountText` |
| `typography.fontFamily.symbol`   | JetBrains Mono Medium  | τ, α and subnet token signs                                            |

### Pre-built Text Styles

Use `textStyles(colors)` for common text patterns. Font weight is encoded in the fontFamily — **do not add fontWeight overrides**.

```tsx
const { colors } = useTheme();

// Available styles:
textStyles(colors).h1; // 32px, Light 300, primary color
textStyles(colors).h2; // 24px, Light 300, primary color
textStyles(colors).h3; // 21px, Light 300, primary color
textStyles(colors).body; // 15px, Regular 400, primary color
textStyles(colors).bodyLarge; // 17px, Regular 400, primary color
textStyles(colors).rowTitle; // 15px, Medium 500, primary color — the name a list row leads with
textStyles(colors).caption; // 14px, Medium 500, secondary color
textStyles(colors).label; // 13px, Medium 500, tertiary color
textStyles(colors).overline; // 14px, SemiBold 600, uppercase, primary color — section micro-titles
textStyles(colors).address; // 14px, JetBrains Mono Regular, primary color — ss58, seeds, hashes
```

### Usage Examples

```tsx
// For body text
text: {
    ...textStyles(colors).body,
    color: colors.text.primary,
},

// For small labels (minimum 13px via xs token)
label: {
    ...textStyles(colors).label,
    color: colors.text.tertiary,
},

// For emphasis — override the family, not fontWeight
value: {
    ...textStyles(colors).label,
    fontFamily: typography.fontFamily.semiBold,
    color: colors.text.primary,
},

// For a figure (drawn with <AmountText>, so a τ or α keeps the face that has it)
price: {
    ...amountFigures,
    fontSize: typography.fontSize.xxxl,
    color: colors.text.primary,
},
```

---

## Spacing

| Token          | Size | Usage                                      |
| -------------- | ---- | ------------------------------------------ |
| `spacing.xxs`  | 2px  | Between lines of one block, inside a badge |
| `spacing.xs`   | 4px  | Tight gaps, icon padding                   |
| `spacing.sm`   | 8px  | Small gaps between elements                |
| `spacing.md`   | 12px | Medium gaps                                |
| `spacing.base` | 16px | Default padding, card gaps                 |
| `spacing.lg`   | 20px | Large section spacing                      |
| `spacing.xl`   | 24px | Large gaps                                 |
| `spacing.xxl`  | 32px | Major section breaks                       |
| `spacing.xxxl` | 48px | Hero spacing                               |

```tsx
// Usage
container: {
    padding: spacing.md,
    gap: spacing.sm,
    marginBottom: spacing.lg,
},
```

The screen gutter is `layout.screenPadding` (12) and the step between sections `layout.sectionGap`
(20), both from `useModeLayout()` — never a spacing token picked per screen.

---

## Colors

Always access colors through the `useTheme()` hook:

```tsx
const { colors } = useTheme();
```

### Color Categories

```tsx
// Text colors
colors.text.primary; // Main text
colors.text.secondary; // Supporting text
colors.text.tertiary; // Muted text, placeholders

// Background colors
colors.background.primary; // Screen background
colors.background.secondary; // Card backgrounds
colors.background.tertiary; // Nested elements, inputs

// Accent colors
colors.accent.primary; // All accent usage: fills, buttons, borders, text, icons
colors.accent.secondary; // Chart/data accent — lavender, matches frontend chart color
colors.accent.subtle; // The accent as text on an accent tint (4.87:1 dark, 6.5:1 light)
colors.accent.on; // Text on a solid accent fill

// Status colors
colors.status.success; // Green - positive values, success states
colors.status.error; // Red - negative values, errors
colors.status.warning; // Yellow - warnings

// Border colors
colors.border.light; // Subtle borders
colors.border.medium; // More visible borders
```

### Transparency

Use the `alpha` constants for semantic, consistent opacity levels. Never use raw hex alpha strings.

| Token           | Value | Opacity | Usage                                           |
| --------------- | ----- | ------- | ----------------------------------------------- |
| `alpha.none`    | `00`  | 0%      | The clear end of a fade (a chart fill)          |
| `alpha.whisper` | `0d`  | 5%      | The faintest ground (unchosen tabs)             |
| `alpha.tint`    | `1a`  | 10%     | Subtle background tint (selected row, badge bg) |
| `alpha.soft`    | `33`  | 20%     | Soft fill (card accent background)              |
| `alpha.strong`  | `4d`  | 30%     | Strong fill (the page's primary command tiles)  |
| `alpha.border`  | `4d`  | 30%     | Accent border color                             |
| `alpha.overlay` | `66`  | 40%     | Stronger overlay / loading states               |

```tsx
// BAD — magic strings
backgroundColor: colors.accent.primary + '20',
borderColor: colors.accent.primary + '4d',

// GOOD — semantic alpha tokens
backgroundColor: colors.accent.primary + alpha.soft,
borderColor: colors.accent.primary + alpha.border,
```

---

## Border Radius

The raw tokens. A component drawing a corner takes it from the app radii below instead.

| Token               | Size   | Usage                           |
| ------------------- | ------ | ------------------------------- |
| `borderRadius.sm`   | 4px    | Small buttons, badges           |
| `borderRadius.base` | 8px    | Default cards, inputs           |
| `borderRadius.md`   | 12px   | Larger cards, modals            |
| `borderRadius.lg`   | 16px   | Bottom sheets, major containers |
| `borderRadius.xl`   | 20px   | Not used in `src` today         |
| `borderRadius.full` | 9999px | Pills, circular elements        |

### App radii (one rounded language)

The app rounds its corners, everywhere. Any component drawing a corner reads it
from the app layout instead of the raw tokens above, so a shape never depends on
which screen happens to host it and the whole system moves together.

Single source of truth: `appLayout` in `src/theme/index.tsx`. Reach it via
`useModeLayout()` (or `getModeLayout()` where no hook is available) — never
hardcode a number.

| Slot                    | Value  | Use for                                    |
| ----------------------- | ------ | ------------------------------------------ |
| `layout.radius.card`    | 24px   | Cards, panels, large containers            |
| `layout.radius.sheet`   | 28px   | Bottom sheets / modal surfaces             |
| `layout.radius.control` | 16px   | Buttons, rows, inputs, chips-as-rectangles |
| `layout.radius.pill`    | 9999px | Pills, avatars, circular icon buttons      |

```tsx
// BAD — a shape that stops following the system the moment the system moves
borderRadius: borderRadius.md,
borderRadius: 16,

// GOOD
const layout = useModeLayout();
const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({ row: { borderRadius: layout.radius.control } })
);
```

`layout.screenPadding` and `layout.sectionGap` come from the same source and
follow the same rule.

Raw `borderRadius.*` is only for shapes that are not corners at all — a circle,
a capsule, a grab bar.

---

## Component Style Pattern

Styles are a factory wrapped in `memoStyles`, called with the palette from `useTheme()` and,
where corners or gutters are drawn, the layout from `useModeLayout()`. `styles-cache-premise.test.ts`
fails a bare factory and a palette or layout built at the call site.

```tsx
import { StyleSheet, Text, View } from 'react-native';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function MyComponent() {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);

    return (
        <View style={s.container}>
            <Text style={s.title}>Hello</Text>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            borderRadius: layout.radius.control,
            padding: spacing.md,
        },
        title: {
            ...textStyles(colors).h3,
        },
        value: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
    })
);
```

A component that draws no corner takes `styles(colors)` alone.

---

## Common Patterns

Use the shared component, never a hand-rolled copy of it:

- **Surfaces are flat** (2026-10-22): no cards with a fill. Details rows sit on the page
  (`DetailsGroup` / `DetailsRow`); only code-like blocks (raw bytes, a message to sign) and tiles
  keep a card.
- **Buttons:** `AppButton` (`accent`, `neutral`, `buy`, `sell`, `danger`, and `plain` — no fill,
  primary ink, only a sheet's Cancel beside its primary) — it owns fills, ink and
  the disabled look.
- **Inputs:** `AppTextInput` (a raw `TextInput` is refused by a guardrail test); field captions
  `FieldLabel`.
- **Filters by kind over a list:** `FilterChips` (Manage accounts): `All` and a chip per kind the
  list holds, with counts, several on at once; the segment's dress from `segment-look.ts`, in one
  line swiped sideways past the gutter.
- **Badges:** `StatusBadge` for a state; an account's kind is `AccountBadge` (see below).
- **Notices:** `InlineNotice` (`info`, `warning`, `error`), never bare coloured text.
- **A page's figures kept while a refresh failed:** `StaleNotice` (the warning line with a 44pt
  Retry), never a hand-rolled copy.
- **A page with nothing but words:** `PageMessage`, in the middle of what is left of the page, as
  `LoadingState` reads (2026-11-05); a line in a corner is the thing it prevents.
- **Status text:** `colors.status.success` / `colors.status.error` on a text style, never a raw
  colour.

---

## Checkboxes

Multi-selection uses the square `CheckboxMark` from `src/components/ui/CheckboxMark.tsx`.
It owns the glyph, size and enabled/disabled colors. Do not draw screen-specific checkbox
icons or shapes. The enclosing row or button owns the touch target (at least 44pt),
`accessibilityRole="checkbox"`, its label and `accessibilityState={{ checked, disabled }}`;
the mark itself is decorative. Single-choice fields use `ChoiceField`, and on/off settings
use `AppSwitch` or `ToggleRow`. A filter over a list is `FilterChips`, not rows with the mark: each chip
is a checkbox to VoiceOver all the same.

## Explaining things to the user

Screens do not carry paragraphs. Anything longer than a single line of guidance is a **help
topic**, and the screen shows it as a `(?)` (a question the user might have) or a `(!)` (something
they can lose money over) beside whatever it explains.

- Write the text in `src/lib/help-topics.ts` — one entry with `tone`, `title` and `body`
  paragraphs. That file is the single source of explanatory copy; a paragraph written straight
  into a screen is the thing it exists to prevent.
- Render `<HelpHint topic="your-topic" />` next to the label, the control or the value it belongs
  to. `ChoiceField` takes a `help` prop and places one for you.
- The panel is hosted by `HelpProvider` — mounted at the app root and inside `BottomModal`, so
  a hint in a sheet opens its panel in the sheet's layer. It is never a native `<Modal>`.
- What stays inline: one-line state or validation feedback that changes as the user types, error
  messages, and empty-state sentences. Those are about _this_ moment, not about the concept. At a
  signing slider an error is the slider's own word (docs/ui-rules.md, "The signing foot").

The rules for icons, details sheets and when a (?) or (!) earns its place: [`docs/ui-rules.md`](docs/ui-rules.md).

## Sites (WalletConnect)

What a site sends and gets back is one contract: `docs/dapp-integration.md`. Read it before
changing anything a site sees (methods, events, session properties, error codes, refusal texts,
routed accounts), and update it with the implementation.

- Every answer a site can get is in that document's Errors section. A new code, a new `data`
  field, a changed message or a changed meaning adds or corrects its row and its "what to do"
  there in the same commit, with a test of the error object TAOApp answers with (code, message
  and `data`).
- A JSON-RPC error means one of three things only: refused (nothing signed or sent), session
  ended, or started in TAOApp (`4002`, with the hash and blocks of what the phone sent). An
  outcome that fits none of them needs a documented contract and corresponding tests before
  being exposed to sites.

## Settings

Settings is one declared tree, not a set of screens: `src/settings/tree.tsx` lists every page,
section and item in the order they are shown. The pages are drawn from it
(`SettingsPageSections`, `SettingsPageScreen`).

- Add, move, rename or hide a setting in the tree — never in a screen.
- An item names its behaviour by a hook in `src/settings/items.ts`; a row that carries a
  flow of its own (a permission, a sheet) is a `custom` item.
- On a window with room for two panes the map stands beside its chosen page (`SettingsScreen`,
  `TwoPane`): a door of the map chooses its page (`SettingsPaneChoiceContext`; beside it the row
  wears the selection fill, on one pane the page opens over the map and a fold keeps it) and the
  page on the right keeps a stack of its own for the doors on it.
- Settings has no search: it is a short map, and a setting is found by its name and the
  page it sits on. Only a long list on one page (the currencies) filters itself.

## Addresses and account names

An ss58 address is 48 characters and wraps onto a second line almost anywhere it is shown.

- Shorten it with `truncateAddress` from `src/lib/address-format.ts` — `short` for rows and
  captions, `long` for a card whose subject is the address. Never slice an address by hand.
- A block whose subject is an address uses `AddressCard`: one line, plus a copy button inside the
  block. `ReceiveModal` is the deliberate exception — an address someone is about to be given is
  shown in full.
- A call read out (`DecodedCallView`) follows the same rule (2026-10-22): an account it
  names stands right of its role as an `AccountInline` — identicon, its name, else its short
  address; the call's bytes and hashes are shortened (`truncateHash`).
- Where a view only shows accounts and hashes (the Pending item and its Details sheet, a call read
  out, a signing route), tapping the row copies the whole value — toast, success haptic, VoiceOver
  announcement (`useCopyValue`) — and a quiet `CopyGlyph` at the row's end says so; the row is the
  one control and at least 44pt tall — a fact row under an item's head (Account details, Pending
  item) is 36pt (`componentSizes.factRow`; 2026-11-01). Where a path sits inside a control
  of its own (the route choice), it does not copy (`CallPath` `copyable`). `AddressCard` keeps its
  own copy button.
- Every account wears its identicon in front: an `AccountListRow` as a subject, `AccountInline`
  (a small mark and the name) in a summary line.
- An account's kind is one `AccountBadge` (a kept record's: `KeptBadge`), colored by kind as the extension (Ledger, Multisig,
  Pure, Watch, Dev — `colors.badge.kind`), with a Proxy mark beside it where the account is the
  real of relations the chain holds (`useProxyMarks`); a proxy and a pure share the proxy accent
  (`colors.badge.kind.proxy`, `.pure`). Beside an address — an account row's
  caption, the account header — it is drawn as icons; everywhere else in words; it is always said
  in words. A Ledger's state is drawn in its pill only on a screen where that Ledger signs
  (`signing` on `AccountHeaderRow` and `AccountChoiceField`).
- An account this phone keeps but does not sign for (a backup's Ledger, QR signer, multisig, pure
  proxy, a kept record) says why in one sentence, `whyNotSignedHere` (`src/lib/unsignable-account.ts`),
  on the restore list and on Remove kept records alike. It can be added as watch-only
  (`watchKeptAccount`, the one watch path) only where the package keeps its definition and that
  definition is the file's own (`watchKeepsKind`): the next backup then writes what it is, not
  "watch". Removing the watched account forgets the record with it (2026-11-12).
- A transfer row wears the counterparty's identicon in a circle with the `DirectionBadge` a trade
  wears on its subnet's logo (2026-11-12).
- An account the user did not name is named by `resolveAccountLabel` in `WalletContext`, which
  counts the accounts already on the device. Created, imported, connected and watched accounts
  all go through it, so no flow invents its own "Imported Wallet".

## What differs off Finney — `src/backendless`

Finney is the one network the TAO.app backend serves. Everything the app does differently on
Testnet or a custom node is decided in `src/backendless`, and nowhere else.

- Before writing any logic for a network that is not Finney, read `src/backendless` first:
  if a feature, fallback, data source or sentence for the case is already there, use it or
  extend it — never write a second one. New off-Finney logic goes into the module, not
  beside the screen that needs it.

- Whether a network offers something: `offers(capabilities, feature)` from `features.ts`
  (`NETWORK_FEATURES` maps each feature the user sees to the capability flag behind it). A
  screen, context or hook never reads a capability flag itself; only `src/config`,
  `src/lib/custom-rpc.ts` (the runtime probe) and `src/lib/network-boundaries.ts` (transport
  enforcement) do.
- Where data comes from: `servesBackend` — the backend's figures on Finney, the chain's own
  elsewhere (validators, identities, the subnet list through `useSubnetList`). A figure the
  chain cannot give cheaply is shown as missing with its `(?)`, not rebuilt from history.
- How an absence is said: `wording.ts` ("Unavailable on Testnet" and the rest); a whole page
  or tab is `NetworkUnavailable`.
- Is this Finney's chain: `isFinneyGenesis` in `src/config/tao-network.ts` — the one genesis
  comparison in the app; `knownNetworkOfGenesis` beside it names Finney or Testnet by genesis. The
  swap's recommended validator (`recommendedValidatorFor`) follows the chain, so a node of one's
  own on Finney's chain recommends TAO.app like Finney. A node of one's own works as Finney or
  Testnet only once it is proven on that chain at connect (`src/backendless/own-node.ts`); any other
  is kept in memory until you leave.
- `src/backendless/__tests__/boundary.test.ts` reads all of `src` and fails on a capability
  flag, a relay presence check, an absence sentence or a network-id comparison outside the
  module. The few that legitimately live elsewhere are counted there per file, each with its
  reason; change a count only together with that reason.

## Window sizes (foldables, iPads)

The window changes size while the app runs: foldables open and close, split-screen windows
resize, and large screens can change orientation. Size classes follow the window, never
the device.

- **Read the window in one place.** `useWindowLayout()` (`src/hooks/useWindowLayout.ts`) gives the
  window's layout; `useFontScale()` gives the font scale. A `Dimensions.get` or
  `useWindowDimensions` anywhere else fails `window-reads.test.ts`, except the few full-screen
  drawings listed there with their reason. Never read a size once (at import, in a `useState`
  seed): a fold leaves it behind.
- **One decision.** `windowLayoutFor` (`src/theme/window-layout.ts`) is pure and tested.
    - `phone` (compact width or compact height) keeps today's layout, untouched.
    - Otherwise a page stands in a centred column of 600 (+ gutters), clear of a side rail.
    - A sheet is 600 wide and centred.
    - `twoPane` is true where two 360 panes fit beside the seam; each pane is a window of its
      width (`WindowPane`), so the 360 list is drawn as a small phone.
    - A phone's page stays clear of a side inset (a Duo's rail, a notch on its side).
- **Sides come from the module.** A frame spreads `pageSides`, a band `bandSides`, the tab bar
  `columnSides`, a drawing across the window `clearOfSideInsets`. No screen adds a column inset
  of its own: the frames that take them are listed in `window-reads.test.ts` (`SIDE_TAKERS`).
- **A pane is a window.** Inside `WindowPane` `useWindowLayout()` answers for the pane; what is
  drawn over the whole app (sheets, toasts, the help panel) reads `useAppWindowLayout()`.
- **Two panes are one frame and one hook.** A list beside its detail is drawn by `TwoPane` and
  follows a fold with `useListDetail` (push the chosen page when the second pane folds away, take
  back only that page, or the one the list itself opened on one pane, with whatever was opened over
  it, when it returns; the handed-over page is keyed by its token, so nothing takes it over). No screen builds its own split or continuity. The pane a
  phone shows keeps its place in the tree (`kept`: the list, or Wallet's assets), so a fold never
  remounts it; whether two panes are drawn is held once for the app (`TwoPaneProvider`).
    - Nothing is chosen by index: the pane shows the last item chosen this session, else a
      `PageMessage`. Settings shows its first page instead and
      hands over on a fold only a page the user chose (`paneChoice`).
    - A page is pushed only while the list is in front, as a stack push (`pushPaneRoute`); a fold
      made on another tab opens the chosen page on return (2026-11-12).
    - A detail beside its list stands in the list's title band (`PinnedHeaderBand`): the detail
      adjusts to the band, never the list (2026-11-12).
    - Where two panes are drawn (2026-11-12): Subnets, Settings (the right pane keeps a stack of
      its own), Manage accounts, Wallet in two columns, Swap and Send beside their own kind of
      Activity for the account in view.
- **Orientation has one owner.** `useOrientationPolicy` at the root of `App`: portrait while the
  window's smallest side is under 600. A screen that may turn asks with `useWantsRotation`; it
  never locks or unlocks itself.

## Where the rules live

One subject, one document. Change the document in the same commit as the behaviour it states.

| Document                   | What it holds                                             |
| -------------------------- | --------------------------------------------------------- |
| `AGENTS.md`                | Theme, shared components, and implementation invariants   |
| `CONTRIBUTING.md`          | Contribution workflow and validation                      |
| `docs/development.md`      | Setup, optional services, native builds, and distribution |
| `docs/ui-rules.md`         | Icons, rows, sheets, signing controls, and help marks     |
| `docs/dapp-integration.md` | WalletConnect contract for sites                          |
| `docs/qr-transfer.md`      | QR transfer frames and interoperability fixtures          |
| `docs/relay.md`            | Local Testnet relay development                           |

## Checklist Before Submitting

- [ ] No hardcoded `fontSize` values (use `typography.fontSize.*` or `textStyles`)
- [ ] No hardcoded `fontFamily` values (use `typography.fontFamily.*`)
- [ ] No `fontWeight` overrides — use the correct `fontFamily` token instead (e.g. `semiBold` not `fontWeight: '600'`)
- [ ] No hardcoded colors (use `colors.*` from `useTheme()`)
- [ ] No hardcoded spacing (use `spacing.*`)
- [ ] No hardcoded border radius: corners from `useModeLayout()` (`layout.radius.*`); raw `borderRadius.*` only for a shape that is not a corner (circle, capsule, grab bar)
- [ ] Minimum font size is 13px (`typography.fontSize.xs`)
- [ ] A changed contract, code or behaviour is stated in its document ("Where the rules live"), in the same commit
- [ ] Styles via `memoStyles` (`styles(colors[, layout])`)
- [ ] Imports only what's needed from `@/src/theme`
- [ ] No explanatory paragraph in a screen — the text is a topic in `help-topics.ts` behind a `HelpHint`
- [ ] Selected state recolors or overpaints the ever-present border (e.g. the accent ring) — an edge must never appear or vanish with selection (nothing may move by a pixel); small closed questions use `ChoiceField`
- [ ] Addresses shortened with `truncateAddress`; a card showing one carries a copy button
- [ ] No window size read outside `useWindowLayout` / `useFontScale`; no column inset added by a screen (`pageSides` / `bandSides` from `src/theme/window-layout.ts`)
- [ ] Nothing decides "off Finney" outside `src/backendless` (`offers`, `servesBackend`, `wording.ts`, `isFinneyGenesis`), and nothing there is written twice — checked the module before adding to it

---

## Light Mode Considerations

The theme automatically handles light/dark mode. Colors are defined for both modes in the theme file. Key differences:

- Light mode uses darker text colors for better contrast
- Background colors invert (dark becomes light)
- Each mode has its own accent (`#aabef7` dark, `#597196` light), so accent ink is always `colors.accent.*`

---

## Architecture conventions

- Sheets are drawn in the app's own window by one `SheetHost` (after the navigator in `App.tsx`), never as a native `<Modal>`: a `BottomModal` stays declared in its screen, keeps that screen's navigation and closes when that screen loses the focus; one that refuses to close is hidden with its screen, never drawn over the page the app moved to, and is back as it was when the screen is (a tab is not paused while it holds a sheet). The app shows one sheet at a time — a second step inside a sheet switches its content inline (or `overlayPane`), and the next sheet opens from `onCloseComplete`. Only App Lock and the fresh authentication are native windows, above everything.
- Domain-agnostic UI primitives (e.g. skeleton loaders, generic buttons) belong under `src/components/ui/`; root `src/components/` is for feature-heavy screens and flows.
- Every call is built from runtime metadata (`subtensor-call-encoder.ts`, through `buildTransactionPayload` or `encodeCallAsHex`), never by hand.
- A verdict closes a journal entry through `settlePendingTransaction` (never bare removal), which
  leaves a capped, genesis-keyed record in `settled-transactions.ts` — what the Activity page
  lists. The verdict is computed once, in the monitor or the staking executor, and carried to the
  settle call; a take-back of something never published (`removePendingTransaction`) records
  nothing. Claim and Identity sign through `signDirect` like everything else. Activity's words
  come from `transaction-copy.ts` (`activityTitle`, `activityBadge`, one-word uppercase badges in
  StatusBadge's four tones); removing an account purges its journal entries and records.
- A new account's phrase is checked by asking back 3 of its words, each from 4 choices (`src/lib/seed-quiz.ts`; 2026-11-06).
- A backup carries what this app cannot use (`carriedForExport` in `wallet-backup.ts`); the writer never drops a field the extension wrote.
- Hermes has no WebAssembly: a polkadot primitive that reaches the WASM bundle runs about two orders of magnitude slower on a device than in Node (BIP39 goes through OpenSSL in `mnemonic-seed.ts` for that reason). Measure such code on a device, not in a test. The polkadot crypto bridge is pinned to its empty build in `metro.config.js`, so every `@polkadot/util-crypto` call runs its pure-JS `@noble`/`@scure` path — never re-add the `initOnlyAsm` import. The same config cuts util-crypto's import-time auto-init (`bundleInit`): waking the empty bridge only prints its FATAL line on launch.

## Loading and refresh

Page data uses last-good caches scoped by the Network Cache Invariant. With cached data, a
page opens immediately and refreshes; without it, show `LoadingState` until required sources
settle. A failure provides a message and Retry. Trade-sensitive figures remain live-only.
Skeletons are for secondary work within an already visible page.

## Amount Invariant — rao under the hood, everything shown is UI

Every operation on an amount — what is quoted, compared, checked, filled, cached as a balance or
signed — is done strictly in rao (`bigint`), with prices applied as exact rationals. τ, α and $
strings, rounding, "≈" lines and balances on screen are presentation only.

- Never size, compare or sign an amount from a display number: no `parseFloat`, `Number(rao) / 1e9`,
  `toFixed` or a float rebuilt into rao (`taoNumberToRao`) on anything that feeds an operation.
- A figure on screen never flows back into the amount. Toggling τ/$, a keystroke that leaves the
  field as it read, or a tap on a shown figure leaves the rao exactly as its rule defines it (a
  tapped minimum is exactly the minimum).
- Balances travel as rao from the chain read to the operation, caches included (store rao as a
  decimal string, bump the schema when adding it).
- Shown limits round down (a balance never reads more than is held), shown thresholds round up (a
  minimum typed back clears it), estimates round to nearest.
- A holding's worth in another unit (τ or $) is a balance, not an estimate: it rounds down like the
  amount it values. Estimates are figures of something not held — a quote, the equivalent of a
  typed amount — and round to nearest.
- Pin every conversion that feeds an operation with exact tests against a BigInt oracle.
- A figure that is only read groups its thousands with `groupThousands` (`src/lib/group-thousands.ts`):
  US style (`242,076.43`) on every phone, integer part only. Field values and any string read
  back as a number stay ungrouped — the amount fields take a comma as a decimal point. A figure
  too wide for its slot shrinks with `figureFitProps`; it is never cut.

## One Source of Truth

One answer is computed and kept in one place; screens, lists and counters only read it. Two
similar expressions or two copies of one state are already a violation, even while they agree.
When two screens disagree, find where the decision is made twice and fold it into one function
both call — never patch the symptom, and never infer an account's kind from a side signal (a
nonce, a balance) instead of the model.

## Signing Route Invariant

Signing route computation is centralized in `route-resolver.ts`,
`routed-signing.ts`, `route-snapshot.ts`, `useAccountSigning` / `planRoute` / `proveRoutes`. A
UI rule (an account state, a refusal, what is shown) belongs in the layer that offers accounts
and actions. Changes to route computation require focused tests and updated integration
documentation; do not add presentation concerns to that layer.

## Network Cache Invariant

Every chain- or backend-derived persistent cache, in-memory cache, and pending-promise map must be keyed by verified genesis hash, plus backend identity, account, and schema where applicable. A known profile's expected genesis may select and label its own read-only offline cache, but it never authorizes signing or live publication. Unknown custom-genesis caches are ephemeral and are cleared or overwritten when the endpoint changes. Wallet secrets, accounts, and user preferences are not network-scoped. The exception is a node kept on this phone until you leave: rows made there (a pure created, an account acted for) and descriptors a stored row gains there live only in that session's memory (`wallet-store.ts` sessions) and end with it.
