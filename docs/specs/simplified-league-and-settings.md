# Feature Spec: Simplified League Tab & Settings Profile

> **Update (2026-12-20):** The public demo (demo host, demo leagues, client demo engine) was removed in favor of staging; see [`remove-demo.md`](./remove-demo.md). Demo references below are historical.

- **Slug:** `simplified-league-and-settings`
- **Status:** `Implemented`
- **Branch:** `feat/league-settings-simplify`
- **Supersedes:** the header league toggle from [`league-aware-navigation.md`](./league-aware-navigation.md)

> **Partly superseded (`feat/league-page-two-tabs`):** the active-league Manage League / League
> Details module and the `ACTIVE` marker left the League tab. League tools now live in the league
> page (Manage sub-tab, or League Info under Standings). Header Sign Out never shows because every
> mode has Settings. See [`league-page-two-tabs.md`](./league-page-two-tabs.md).

## 1. Problem

- The top-of-app league toggle felt disconnected from the rest of the app and made no sense for
  users with no league.
- The League tab showed every commissioner tool, personal team name, and personal timezone form at
  once. It was busy and mixed account settings with league settings.
- Sign Out and Privacy/Terms links were repeated in the header, footer, and several panels.

## 2. Behavior

### League tab (`apps/web/src/components/LeaguesView.tsx`)
The tab holds three things:
1. **Your Leagues:** one row per league (role stamp, `ACTIVE` marker). Tapping a row makes that league
   active and opens its Matchup. This is the only way to switch leagues; `LeagueSwitcher` and
   `shouldShowLeagueSwitcher` were deleted.
2. **Join a League:** an invite code form (still gated on verified sync).
3. **Create a League:** name, Week 1 start date, and league timezone. Scoring preset, season length,
   manager cap, consolation name, stat correction, IR passes, median, and Ally Flex carry-over are under
   a collapsed **Advanced options** section.

Join and Create are collapsed when the user has at least one league, and open when they have none.
The active league gets one collapsed module:
- **Commissioner:** **Manage League**. It holds separate collapsed groups for Invites, League settings
  (including Lock Season Schedule), Scoring rules, League Roster (with Drop), and a red Delete league
  group.
- **Manager / web viewer / demo:** **League Details**. It shows the read-only roster and scoring rules.
  Signed-in managers of real leagues also get Leave league.

The web viewer replaces Join/Create with the mobile-app callout. The demo session shows sign-in prompts.
The zero-league "Your Sync" strip is still shown.

### Settings (`apps/web/src/components/SettingsView.tsx`)
- **Profile** (new, at the top; only shown when signed in) has Team name (2–40 characters), Time zone
  ("Use league default" plus common zones), and Day reset hour (0–12), with one Save button. It sends
  only the changed fields to `PATCH /api/me/profile`. Team name applies to all leagues. Time zone and
  reset hour apply only to leagues whose season hasn't started; for the others (`lockedLeagueIds`) the
  form shows "Time zone changes apply from next season in: …".
  The team name is prefilled from the profile, then the active league's member name, then the session
  name.
- **Account** has Sign Out (the only one in the signed-in app). Below it, the **Privacy & legal** area
  sits next to Delete Account: Privacy & Data Control, Privacy Policy, Terms of Service, and Support.

### App shell (`apps/web/src/App.tsx`)
- The header Sign Out shows only when there is no Settings tab (the demo web host). Pre-app screens
  (sync onboarding, account load error) keep their own Sign Out.
- The footer Privacy button was removed. The watch panel used from Settings no longer gets a privacy
  link. LoginView, SyncOnboardingView, and the demo-host inline sync hub are unchanged.
- `GET /api/me/profile` loads after sign-in. After a save, the live workspace refreshes so league
  data shows the new team name.

## 3. Tests
- `apps/web/src/components/LeagueAndSettings.test.ts` covers:
  - League tab structure and collapsed defaults.
  - No personal fields in the League tab.
  - Manager vs. commissioner views.
  - Advanced options placement.
  - Zero-league and demo states.
  - The Settings Profile form, Sign Out, and single legal area.
  - `buildProfilePatch`.
  - The profile API client.
  - An App source contract: no switcher, header Sign Out gated, no footer privacy.
- `apps/web/src/lib/navigation.test.ts` checks that the switcher helper is gone and the Leagues tab is
  always present.
