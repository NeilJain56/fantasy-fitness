# Spec: Skippable Setup Walkthrough + Modern App UI

**Status:** Implemented (branch `feat/mobile-modern-ux`) · **Date:** 2026-12-20
**Supersedes:** the post-sign-in "Verify Data Sync" gate page (`SyncOnboardingView`), the server
sync gate on create/join (`403 SYNC_VERIFICATION_REQUIRED`), the "Your Sync" strip on the Leagues
list, and the broadcast-style dark section bars (see [`../DESIGN.md`](../DESIGN.md) §5 and §10).

## Why

On a real iPhone the owner found the app busy and text heavy: after sign-in a dense "Verify Data
Sync" page blocked the Leagues list until a watch sync was verified; pulling past the top or bottom
showed blank or white areas; and the Leagues list carried sync data nobody needed there.

## 1. Setup walkthrough (`components/SetupWalkthrough.tsx`, `lib/walkthrough.ts`)

- **Who sees it:** signed-in users in the app (`NavMode` `"app"`: native shell, localhost
  `?platform=` preview, staging mock-watch preview) whose sync is not verified, who have no connected
  watch, and who have not dismissed it (`shouldShowWalkthrough`). Never in the read-only web viewer.
- **Screens (one idea each):** Welcome (one line) → **Which watch do you use?** (four big tiles:
  Apple Watch, Garmin, Pixel Watch, WHOOP; a radio group) → **Connect** (one primary button,
  `Connect Apple Health` on iOS / `Connect Health Connect` on Android, plus a one-line brand tip from
  `lib/watch-brands.ts`, e.g. "Turn on Apple Health sharing in Garmin Connect.") → **Done** (Go to
  Leagues).
- **Chrome:** full screen on the themed canvas with safe-area padding; a back chevron (top left,
  steps 2–3) and **Skip** (top right) on every screen; step dots and one primary button at the
  bottom. Escape also skips.
- **Skip / finish:** goes straight to the Leagues list and stores
  `localStorage["ff_setup_walkthrough_dismissed:<uid>"] = "skipped" | "completed"`, so it never
  comes back for that user on that device. Once shown, it stays up through Connect → Done (it is
  latched) until the user skips or finishes.
- **Connect logic is unchanged:** the button calls the same `handleConnectNativeWatch` (health
  permission + first ingest; the staging preview loads sample data) and the connected screen offers
  the same data pull check. Errors (permission denied, unavailable) show as one line.
- **Finish later:** Settings → **Watch and data** has the same flow: watch picker, the Connect
  button with the same tip, Sync Now / Disconnect once linked, with sync results and the
  last 7 days in the same card. The web viewer shows the active source read-only and points to the app.

## 2. No server sync gate

`POST /api/leagues` and `POST /api/leagues/join` no longer require a verified watch sync (the
`computeUserSyncVerification` checks were removed from `apps/api/src/routes/leagues.ts`). Instead,
the Matchup tab shows one line, **"Connect your watch to start scoring ›"**, while the user's sync
is unverified (app only); it opens Settings with Watch and data expanded.

## 3. No blank areas when scrolling

- `html`, `body`, and `#root` fill the viewport (`100dvh`) with `var(--bg-canvas)`, so every theme
  paints its own background, and use `overscroll-behavior: none`.
- `index.html` keeps `viewport-fit=cover`; the top bar, main column, bottom tab bar, toast, and
  walkthrough pad with `env(safe-area-inset-*)`.
- `capacitor.config.ts`: `ios.contentInset: "never"` (the web layer handles safe areas) and
  `backgroundColor` / `ios.backgroundColor` / `android.backgroundColor` = `#edeff2` (Classic canvas).
- `<meta name="theme-color">` and `THEME_META_COLORS` now use each theme's canvas color, matching the
  translucent top bar.

## 4. Leagues list

The "Your Sync" strip and the "Verify your sync before joining" gate were removed. The list is only
league cards, Join a League, and Create a League. Sync status lives in Settings → Watch and data.

## 5. Modern look (`src/modern.css`, loaded after `styles.css`)

Shared by the app, the staging preview, and the web viewer (no per-mode forks). Themes only change
tokens.

- **Top bar:** compact, translucent (blurred canvas), shield crest + large page title (`<h1>`:
  "Leagues", "Settings" / "Watch & Account", or the league name with a back chevron). No stacked
  "FANTASY FITNESS / My Leagues" block. The staging preview shows a small "Preview" chip and the web
  viewer a "Web viewer" chip. Sign out lives only in Settings → Account.
- **Cards:** 14px radius (Cute keeps 20px), soft shadow, sentence-case headings in the body font.
  The former dark module bars are light; chrome tokens are re-pointed inside them so buttons,
  stamps and focus rings stay readable in all themes.
- **Settings:** collapsible sections look like grouped rows: icon tile + label + chevron (rotates
  down when open).
- **League cards:** lighter (thin accent edge, borderless stat tiles, sentence-case labels).
- **League sub-tabs:** segmented control (`role="tablist"`, ≥ 44px).
- **Bottom tab bar:** blurred surface, 22px icons with small labels, safe-area padding, red active
  state. Desktop (≥ 768px) shows the same two tabs as a segmented control in the top bar.
- **Text:** explanatory paragraphs cut to one line or removed. "Signed in as …" banners are gone;
  success messages are toasts that dismiss after 3.5s. Errors stay as banners.
- **Wide screens:** content and top bar are capped at 960px and centered.

## Tests

- `components/SetupWalkthrough.test.ts`: steps, Skip on every step, dots, tiles, connect labels and
  tips, eligibility, dismissal key; Settings connect flow (app) and read-only status (web viewer);
  Leagues list has no sync data in app and web viewer; source contracts for the removed gate page,
  header, viewport, overscroll CSS, and Capacitor config.
- API: `leagues.test.ts` and `client-contract.test.ts` now assert unverified users can create and
  join leagues.

## Not in scope

- Scoring, API contracts other than the gate, and data are unchanged.
- The iOS status bar text color still follows the system appearance (no StatusBar plugin); with the
  Dark theme on a light-mode phone the clock may be dark on a dark bar.
