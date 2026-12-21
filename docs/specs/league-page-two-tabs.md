# Feature Spec: Two Tabs + League Page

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

## 2. Behavior (native app, web viewer, and demo host)

- **Two primary tabs:** Leagues · Settings (web viewer keeps the "Account" label). Applies to the
  bottom bar and the desktop nav. `lib/navigation.ts` returns the same two tabs in every mode and
  league count.
- **Landing:** app open always shows the Leagues list, even with exactly one league.
  Old `?tab=matchup|standings|ally-sync` links coerce to Leagues. `?tab=settings` still works.
  `?join=` invite links work as before. After creating or joining a league, its page opens.
- **Leagues list** (`LeaguesView`): Your Leagues (card = shield, name, `N/12 managers`, role stamp;
  tap opens the league page), Join a League, Create a League. No league tools on the list.
- **League page** (`LeagueDetailView`, still under the Leagues tab): `← Leagues` back button, league
  name, role stamp (`COMMISSIONER` / `MANAGER` / `DEMO`), then an accessible tablist (≥ 44px,
  arrow-key navigation): **Matchup · Standings · Ally**, plus **Manage** for the commissioner only.
  Tapping the Leagues tab again while on a league page returns to the list.
  - **Matchup:** this week's matchup with a compact `‹ This week (Wk 3) ›` stepper on the matchup
    card. You can step back to past weeks, and forward only up to this week. Before kickoff it shows
    the lobby: roster chips, kickoff date, and the commissioner's Mint & Copy Invite Link. The Scoring
    Rules modal, IR Pass, and share card stay here.
  - **Standings:** the standings tables and brackets. Non-commissioners (and the web viewer) also
    get a collapsed **League Info** module at the bottom with the read-only roster, scoring rules,
    and Leave League (signed-in managers of real leagues).
  - **Ally:** only the weekly Ally Flex pick. The web viewer shows the current pick and points to the
    mobile app to change it.
  - **Manage** (`LeagueManagePanel variant="manage"`): Invites, League settings (including Lock
    Season Schedule), Scoring rules, League Roster (Drop), and Delete league, each collapsed.
- **Removed:** `ScoreboardTicker`, the Season Schedule strip, "Week X / N · Rules vN" labels, the
  lobby's Lock Week 1 Schedule (it is in Manage now), and league chat (`LeagueChatCard` and the
  App chat state, handlers, and loading). The API chat endpoints are unchanged. Muted managers still
  load for Settings.
- **Settings:** your 7-day watch activity ledger (`PersonalActivityLedger`) sits under the watch
  connection. On the demo host, Settings has the inline watch picker, Data Pull Check, a demo
  ledger, and Sign In (Sign Out when signed in).
- **Header subtitle:** the league name only inside a league page. Otherwise it shows "My Leagues" (or
  "Settings").

## 3. Tests

- `lib/navigation.test.ts`: two tabs everywhere, legacy coercion, landing always Leagues, sub-tabs.
- `components/LeaguePage.test.ts`: sub-tabs (Manage only for the commissioner), week stepper and no
  schedule strip, ticker, "Week X / N", or chat, the pre-season lobby without Lock, the read-only Ally
  on the web viewer, personal stats in Settings, and the App source contract.
- `components/LeagueAndSettings.test.ts`: the Leagues list has no Manage module, plus
  `LeagueManagePanel` for managers and commissioners.
