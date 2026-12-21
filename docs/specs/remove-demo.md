# Spec: Remove the Public Demo (Staging Replaces It)

**Status:** Done (branch `chore/remove-demo`) · **Date:** 2026-12-20

## Why

The public "Interactive Demo" sandbox (`demo.fantasyfitness.club`, `try-fantasy-fitness.cloud.run`)
was a 16-week fake league that ran entirely in the browser, plus server-side demo leagues
(`isDemo: true`) seeded with simulated teammates. Now that there is a staging environment with
"APP PREVIEW · SAMPLE DATA" (mock watch data via `ENABLE_MOCK_WATCH`) and a production app, the
demo is redundant. It also added branches to scoring, league rules, and most screens.

## What was removed

- **Web (`apps/web`):** the local demo engine (`lib/demo-engine.ts`), demo host detection
  (including localhost `?demo=1`), the `lg_demo` league, the "Try 16-Week Demo Sandbox"
  launchpad, the DEMO strip and Reset Demo button, the `"demo"` league role, the demo ledger in
  Settings, the `"demo-host"` nav mode, and `features.demoMode` / `hostMode` / `urls.demoUrl`
  in the client config types.
- **API (`apps/api`):** demo leagues (`isDemo` on `POST /api/leagues` is now ignored; a real
  league is created and the sync gate applies), simulated teammates and seeding,
  `POST /api/leagues/:id/demo/simulate`, every `league.isDemo` rule exception (including
  `DEMO_SCHEDULE_DYNAMIC`), `?isDemo=` on `GET /api/me/metrics`, and the demo fields in
  `/api/config/public` and `/app-config.js`. Demo origins are no longer allowed by CORS.
- **Scoring engine:** the `isDemoLeague` flag. Simulator snapshots and workouts are always
  excluded from scoring, exactly as real leagues always did.
- **Marketing (`apps/marketing`):** the demo base URL helpers and `demoBaseUrl` in
  `/app-config.js`.

## What stays

- **Staging sample data:** `POST /api/dev/mock-watch-sync` (only when `ENABLE_MOCK_WATCH=true`)
  still writes 14 days of watch-provenance data. Its generator is now named
  `generateDeterministicMockWeek` / `MockArchetype` in `packages/connectors/src/simulator.ts`.
- **Old demo URLs:** any request on `demo.fantasyfitness.club`, `try-fantasy-fitness.cloud.run`,
  or `demo-fantasy-fitness.cloud.run` gets a `302` to `https://app.fantasyfitness.club/`
  (`/?join=<code>` keeps the invite code). See `LEGACY_DEMO_HOSTS` in `apps/api/src/server.ts`.

## Data

Neither database had any league with `isDemo: true`, so there is no migration. Older league
documents may still have an `isDemo: false` field; it is ignored and never written for new
leagues (removed from `LeagueRecord` and `firebase-blueprint.json`).

## Unused environment variables

These can be deleted from the Cloud Run services whenever convenient (nothing reads them now):

- `PUBLIC_DEMO_URL` on `fantasy-fitness`
- `DEMO_BASE_URL` on `fantasy-fitness-site`

## Behavior change for real users

- A signed-in user with no leagues sees the normal Leagues list (Join / Create) — same as before
  on production; the demo launchpad only ever showed on the demo host.
- The simulator provenance label reads "Simulated" instead of "Demo" (never scored).
