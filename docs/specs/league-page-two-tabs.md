# Feature Spec: Two Tabs + League Page

> **Update (2026-12-22):** Before launch, the league chat API, muted managers and the Notifications settings section (with the profile `notifications` field) were removed entirely (PR #66). Settings now has five sections: Profile · Watch and data · Appearance · Help and support · Account. References to them below are historical.

- **Slug:** `league-page-two-tabs`
- **Status:** `Implemented`
- **Branch:** `feat/league-page-two-tabs`
- **Supersedes:** the five-tab bar from [`league-aware-navigation.md`](./league-aware-navigation.md),
  the active-league Manage/Details module on the League tab from
  [`simplified-league-and-settings.md`](./simplified-league-and-settings.md), the top week ticker,
  the season schedule strip, and league chat in the UI.

## 1. Problem

Matchup, Standings, and Ally were top-level tabs that silently followed whichever league was
"active". The top week ticker (`‹ WK 1 › Schedule pending…`) and season schedule strip added noise.
People wanted to pick a league and then see everything about that one league.

## 2. Behavior (native app and web viewer)

> The public demo host was removed on 2026-12-20 (see [`remove-demo.md`](./remove-demo.md)).

- **Two primary tabs:** Leagues · Settings (web viewer keeps the "Account" label). Applies to the
  bottom bar and the desktop nav. `lib/navigation.ts` returns the same two tabs in every mode and
  league count.
- **Landing:** app open always shows the Leagues list, even with exactly one league.
  Old `?tab=matchup|standings|ally-sync` links coerce to Leagues. `?tab=settings` still works.
  `?join=` invite links work as before. After creating or joining a league, its page opens.
- **Leagues list** (`LeaguesView`): Your Leagues (card = shield, name, `N/12 managers`, role stamp;
  tap opens the league page), Join a League, Create a League. No league tools on the list.
- **League page** (`LeagueDetailView`, still under the Leagues tab): the app header shows the league
  name as the page title with a back chevron (tapping the Leagues tab again or swiping right from the
  left edge also returns), then an accessible segmented tablist (≥ 44px, arrow-key navigation):
  **Matchup · Standings · Ally · Metrics**, plus **Manage** last for the commissioner only. The role is announced to
  screen readers. (Updated by [`mobile-walkthrough-and-modern-ui.md`](./mobile-walkthrough-and-modern-ui.md).)
  Tapping the Leagues tab again while on a league page returns to the list.
  - **Matchup:** this week only. Your matchup comes first; swipe (or use the ‹ › arrows) to page
    through the league's other matchups this week. Each shows both teams with record, ally name and
    score, the win probability bar, and the head-to-head breakdown table (the highlight). Scoring
    rules, Ally pick, IR pass and Share are small buttons at the bottom. Earlier weeks live in
    Metrics. Before kickoff it is an empty state for everyone: "Season starts {date}" and how many
    managers have joined (the commissioner also gets an Invite friends button that opens Manage).
  - **Metrics:** your own numbers. This week first (steps per day, sleep average, Zone 2 and active
    minutes, a daily chart you can switch between steps, sleep, Zone 2, active and points, and a
    collapsed daily box score), then a season chart of your points against your opponent's each
    week, then every earlier week as a collapsed row ("W 112.4–98.1 vs Alex") that opens to the same
    stats and chart. Days with no synced data are left out of averages.
  - **Standings:** the standings tables and brackets, counting final results only (no live-scores
    toggle). Non-commissioners (and the web viewer) also
    get a collapsed **League Info** module at the bottom with the read-only roster, scoring rules,
    and Leave League (signed-in managers of real leagues).
  - **Ally:** only the weekly Ally Flex pick, for the next week that hasn't locked. It states that
    week, its dates and the lock countdown, shows the drawn ally, and lists the four pickable
    metrics (Steps, Sleep, Zone 2, Active + workouts). Tapping one saves it; tap another to switch
    until the lock. No week dropdown, Save button or summary line. The web viewer shows the
    choices disabled and points to the mobile app.
  - **Manage** (`LeagueManagePanel variant="manage"`): Invites, League settings (including Lock
    Season Schedule), Scoring rules, League Roster (Drop), and Delete league, each collapsed.
- **Removed:** `ScoreboardTicker`, the Season Schedule strip, "Week X / N · Rules vN" labels, the
  lobby's Lock Week 1 Schedule (it is in Manage now), and league chat (`LeagueChatCard` and the
  App chat state, handlers, and loading). The API chat endpoints are unchanged. Muted managers still
  load for Settings.
- **Settings:** your last 7 days of watch totals sit inside the "Your watch" card (`WatchSyncDetails`, under Sync Now); this replaced the separate `PersonalActivityLedger` and Data Pull Check sections.
- **Header subtitle:** the league name only inside a league page. Otherwise it shows "My Leagues" (or
  "Settings").

## 3. Tests

- `lib/navigation.test.ts`: two tabs everywhere, legacy coercion, landing always Leagues, sub-tabs.
- `components/LeaguePage.test.ts`: sub-tabs (Manage only for the commissioner), week stepper and no
  schedule strip, ticker, "Week X / N", or chat, the pre-season lobby without Lock, the read-only Ally
  on the web viewer, personal stats in Settings, and the App source contract.
- `components/LeagueAndSettings.test.ts`: the Leagues list has no Manage module, plus
  `LeagueManagePanel` for managers and commissioners.

## 4. Round 2: stat cards, Settings sections, notifications, themes

- **No app footer** in any mode ("Fantasy Fitness · Private wearable matchups …" is gone), and the
  leftover footer, ticker, and chat CSS was deleted.
- **League stat cards** on the Leagues list (`LeaguesView`, helpers in `lib/league-card.ts`): accent
  bar (red for commissioner leagues, navy otherwise), badge, name, role, chevron, and three tiles:
  Managers (`8/12`), Week (`Wk 3 of 16`, kickoff date before Week 1, `Final` after the season),
  Your rank (`#2`, `—` before kickoff or when unknown). The week is computed from `seasonStartDate`
  and `totalWeeks` in the league time zone. App loads ranks lazily with `fetchStandings` for
  signed-in leagues (2 at a time, once per session; failures show `—`).
- **Settings sections**, all collapsible (first one open): Profile · Watch and data · Notifications ·
  Appearance · Help and support · Account. See `docs/DESIGN.md` §5.10.
- **Notifications:** `UserProfileRecord.notifications = { allyReminder, weeklyResult, syncProblem }`
  (all default `true`; Firestore reads fill missing fields). `PATCH /api/me/profile` accepts a partial
  `notifications` object of booleans (unknown keys, non-booleans, or an empty object → 400
  `INVALID_PAYLOAD`); a notifications-only patch does not touch league member records. Settings
  saves each switch immediately and reverts on failure. Phone app only: the web viewer shows a pointer
  to the phone app. **Not built yet:** sending push notifications,
  permission prompts, and the push plugin (needs the Apple push key, Firebase Android app, and a new
  app build).
- **Appearance:** Automatic (follows the device: Classic or Dark), Classic (default), Dark, Cute.
  Saved per device in `localStorage.ff_theme`; applied as `<html data-theme>` by an inline script in
  `index.html` (no flash) and by `lib/theme.ts` (`useThemePreference`). Token tables in
  `docs/DESIGN.md` §8.
- **Help and support:** How scoring works and Help center (support site; system browser in the native
  app), Contact support, Report a problem (`mailto:` with only the app version and platform), and
  App version (`__APP_VERSION__` from `apps/web/package.json`, injected in `vite.config.ts`).

### Tests

- `components/SettingsAndThemes.test.ts`: no footer or dead CSS, stat card tiles (rank `—`,
  pre-season kickoff, `Final`), Settings section order and collapsed defaults, notifications per mode
  (switches / phone-app line / hidden), appearance options, help links, and the theme boot script.
- `lib/theme.test.ts`: `resolveTheme`, storage read/write, `applyTheme`.
- `apps/api/src/profile.test.ts`: notification defaults, partial patch, strict validation, legacy
  profiles; `firebase-store.test.ts`: missing switches default to on.
