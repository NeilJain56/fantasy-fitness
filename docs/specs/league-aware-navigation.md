# Feature Spec: League-Aware Navigation (0 / 1 / Many Leagues)

> **Update (2026-12-20):** The public demo (demo host, demo leagues, client demo engine) was removed in favor of staging; see [`remove-demo.md`](./remove-demo.md). Demo references below are historical.

- **Slug:** `league-aware-navigation`
- **Status:** `Implemented`
- **Milestone:** `Milestone 11 — Seamless League-Aware Navigation`
- **PR Strategy:** `Single PR` (`feat/league-aware-navigation`)
- **Owner / PR(s):** `feat/league-aware-navigation`

> **Superseded (`feat/league-page-two-tabs`):** every mode now shows only **Leagues · Settings**;
> Matchup / Standings / Ally are sub-tabs of a league page, and app open always lands on the Leagues
> list. See [`league-page-two-tabs.md`](./league-page-two-tabs.md).

> **Update (`feat/league-settings-simplify`):** the header league toggle (`LeagueSwitcher`,
> `shouldShowLeagueSwitcher`) has been removed. The bottom-bar **Leagues** tab is now the only place to
> switch leagues. See [`simplified-league-and-settings.md`](./simplified-league-and-settings.md).
> Switcher sections below are kept for history.

## 1. Problem & Goal

The production app (native Capacitor shell + staging mobile preview + web viewer) always shows
league-scoped tabs (Matchup, Standings, Roster/Ally) via a static `PROD_TABS` list. That list ignores
how many leagues the user is in. A zero-league user taps into "No League Selected Yet" dead ends. A
multi-league user gets a small desktop-style `<select>` ("Active League"). On every launch the app
silently opens `leagues[0]`, and it never remembers which league you were last in.

**Goal:** navigation always matches the user's real league membership:
- **0 leagues:** a clear Leagues home (join with code / create, plus your own sync status) and Settings.
  No league tabs.
- **1 league:** go straight into it. The league is always named, and you can always get back to Leagues
  to join or create another.
- **2+ leagues:** the current league is always obvious, one tap switches leagues, and the last-opened
  league is remembered per user.

Settings is reachable in every state. The app should feel native and mobile-first, and it should never
show demo or empty data pretending to be real.

(Synthesized from the Think Tank: thinker-product, thinker-architect, thinker-devil.)

## 2. Scope & Non-Goals

- **In Scope:**
  - New pure helper `apps/web/src/lib/navigation.ts`. It owns the tab definitions and computes:
    - visible tabs
    - tab coercion
    - landing tab
    - whether to show the league switcher
  - New pure helper `apps/web/src/lib/last-league.ts`:
    - per-uid remembered league in localStorage (`ff_last_league:<uid>`)
    - `pickLeagueId(leagues, target, remembered)`
  - `App.tsx`:
    - consumes the helpers
    - runs a coercion effect so hidden tabs can never stay active (deep links, leaving the last league,
      account switch)
    - leave/delete the active league lands on the next league or on the Leagues home
    - `refreshLiveWorkspace` picks target → remembered → first
  - New `components/LeagueSwitcher.tsx`. It replaces the `<select>` bar with a league context bar:
    - a tappable league chip (shield + league name, plus "▾" and a count when there are 2+ leagues)
    - the chip opens an accessible bottom sheet (`useAccessibleModal`) with:
      - the league list, with a check on the active league and 44px rows
      - "Join or create a league", which goes to the Leagues tab
    - shown on league-scoped tabs and the Leagues tab when signed in with ≥1 league (prod/native and
      web viewer)
    - hidden on Settings
  - Prod bottom-nav order when in a league: **Matchup · Standings · Ally/Roster · Leagues · Settings**.
    Leagues home is the way back.
  - Zero-league Leagues home (prod, signed in) shows a compact "Your Sync" status strip:
    - verified or not
    - last sync
    - a button to Settings
  - Docs: `docs/DESIGN.md` (league context bar + sheet pattern), `docs/MILESTONES.md`, this spec.
- **Out of Scope (deferred):**
  - Splitting `LeaguesView` into a league list vs. a commissioner admin view.
  - A dedicated "Home" tab id (we reuse `leagues`, so `?tab=`, deep links and focus logic stay stable).
  - Android hardware back-button handling.
  - Any API/backend changes.

## 3. Behavior, Interfaces & Edge Cases

`NavMode = "demo-host" | "web-viewer" | "app"`. `app` means the native shell, the localhost
`?platform=` preview, and the staging mock-watch preview.

| Mode | Signed in | League count (settled) | Bottom/desktop tabs |
| :--- | :--- | :--- | :--- |
| app | yes | 0 | Leagues · Settings |
| app | yes | ≥1 | Matchup · Standings · Ally · Leagues · Settings |
| web-viewer | yes | 0 | Leagues · Account |
| web-viewer | yes | ≥1 | Matchup · Standings · Ledger · Leagues · Account |
| demo-host | any | any | unchanged (DEMO_TABS / DEMO_MOBILE_TABS) |

- **Loading:**
  - While `workspaceLoading && leagueCount === 0`, keep the full set. This avoids a 2→5 tab flash and
    keeps a `?tab=matchup` deep link from being wiped before leagues load.
  - Coercion only runs once loading has settled.
- **Coercion:** `coerceTab(tab, input)` returns `tab` if it is visible, else `leagues`. It is idempotent.
  - Demo web + `settings` still maps to `ally-sync` (existing behavior).
- **Landing:** `landingTab(urlTab, input)` is `urlTab` if it is valid, else `matchup` when there is ≥1
  league, else `leagues`.
  - The existing `shouldAutoEnterLeague` still handles bare-root entry.
- **Remembered league:**
  - `pickLeagueId` returns `target` if the user is a member, else `remembered` if the user is still a
    member, else `leagues[0]`, else `undefined`.
  - The remembered league is written only after league detail loads successfully. `lg_demo` is never
    written.
  - Reading and writing never throw (Safari private mode / SSR).
  - Keys are per uid, so an account switch never leaks another user's league.
- **Leave/delete active league:**
  - Clear the remembered league, then refresh.
  - If any leagues remain → open the next league on Matchup.
  - If none remain → Leagues home.
- **Join/create:** the new league becomes active and remembered, and the app lands on Matchup (existing).
- **Switcher:** `shouldShowLeagueSwitcher` is true when mode ≠ demo-host, the user is signed in, and
  leagueCount ≥ 1.
  - The chip shows a "▾" and the sheet list when leagueCount ≥ 2.
  - With exactly 1 league, the chip still opens the sheet, which offers "Join or create another league".
  - The chip is disabled while busy or loading.
- **Detail load failure:** keep the league tab set. The existing "Could Not Load Active League" retry
  panel remains the safety net.

## 4. PR Stack Breakdown

N/A — Single PR. The change is cohesive and UI-only (one new component, two pure helpers, App wiring).

## 5. Fail-if-Broken Test Plan & Acceptance Criteria

- [ ] 0 leagues (app, settled) shows exactly `[leagues, settings]`, with none of matchup/standings/ally-sync
  → `lib/navigation.test.ts`
- [ ] 1 and 3 leagues show all five tabs, Matchup first; Settings is present in every non-demo-web state
  → `lib/navigation.test.ts`
- [ ] Web viewer with 0 leagues shows `[leagues, settings]` with the "Account" label preserved
  → `lib/navigation.test.ts`
- [ ] 0 leagues while loading leaves the tabs unchanged → `lib/navigation.test.ts`
- [ ] Demo host output deep-equals the legacy DEMO tab arrays → `lib/navigation.test.ts`
- [ ] `coerceTab` and `landingTab` behave correctly → `lib/navigation.test.ts`
  - `coerceTab("standings")` at 0 leagues returns `leagues`
  - `coerceTab` is idempotent
  - `landingTab(null)` returns `matchup` at ≥1 league and `leagues` at 0
  - `landingTab("settings")` at 0 leagues returns `settings`
- [ ] Switcher visibility is false at 0 leagues, true at 1 and 3, false on demo host
  → `lib/navigation.test.ts`
- [ ] Remembered-league rules hold → `lib/last-league.test.ts`
  - remembered + member is picked
  - remembered but left falls back to the first league
  - a member target beats remembered
  - a non-member target falls back
  - an empty list returns undefined
  - keys are isolated per uid
  - a throwing storage returns null
  - `lg_demo` is never written
- [ ] `LeagueSwitcher` SSR → `components/LeagueSwitcher.test.ts`
  - with 3 leagues: the chip names the active league and shows the count/caret
  - with 1 league: no caret, and the "Join or create" affordance is present
- [ ] Native GitHub CI (`Checks`: lint, typecheck, tests, build) passes cleanly.

## 6. Assumptions (Autonomous Defaults)

- Reuse the `leagues` tab as the Leagues home (labels "Leagues" / "My Leagues") instead of adding a
  `home` tab.
- With exactly 1 league, the Leagues tab stays in the nav as the route to create/join another league.
- Watch sync for zero-league users lives in Settings (already true in prod). The Leagues home links
  there.
