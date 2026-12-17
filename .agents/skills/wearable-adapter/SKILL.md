---

name: wearable-adapter
description: Use this skill when adding or modifying wearable integrations (Apple Watch, Whoop, Garmin, Fitbit, Oura) so payloads normalize cleanly into Fantasy Fitness domain metrics.
---

# Wearable Adapter Workflow

Integrate diverse wearables behind one deterministic normalization contract.

## Provider Realities

- **Apple Watch**: HealthKit data cannot be accessed directly from a web browser. Support either an iOS/React Native companion using HealthKit or an Apple Shortcuts webhook/JSON export payload.
- **Whoop, Garmin, Fitbit, Oura**: Support server-side OAuth2 + webhook/polling adapters that normalize provider payloads into daily snapshots.

## Steps

1. **Confirm Contract**:
   - Review `src/domain/types.ts` and `src/wearables/catalog.ts` before adding fields.
   - Keep provider-specific payload parsing inside `src/wearables/` only; never leak raw vendor schemas into `src/domain/`.

2. **Handle Missing & Asymmetric Signals**:
   - Not all devices report identical metrics (e.g., Whoop/Oura report recovery/readiness; Apple Watch/Fitbit/Garmin emphasize steps, active minutes, and workouts).
   - Ensure missing optional metrics default or score gracefully according to league rules without throwing `NaN`.

3. **Test with Fixtures & Property Checks**:
   - Add sanitized fixture payloads under `tests/wearables/` covering valid records, missing optional metrics, timezone/date boundary edges, and malformed inputs.
   - Never commit real user tokens, OAuth secrets, or PII in test fixtures.

4. **Verify**:
   - Run `npm run verify` to confirm `arch:check` passes and coverage thresholds hold.
