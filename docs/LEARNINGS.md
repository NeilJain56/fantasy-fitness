# Engineering Learnings & Pitfall Log

An append-only log of non-obvious constraints, bugs, and architectural lessons. Every entry should pair with a concrete prevention mechanism (automated test, `arch:check` rule, lint rule, or skill update).

## Entry Template

```markdown
### L-NNN: Short descriptive title (YYYY-MM-DD)

- **Context**: What we were building or investigating.
- **Finding / Root Cause**: What went wrong or what constraint was discovered.
- **Prevention**: Test, script check, skill, or ADR added so this never bites us again.
```

---

### L-001: Apple Watch HealthKit cannot be read directly from a web browser (2026-12-17)

- **Context**: Designing wearable data ingestion for mixed-device leagues (Apple Watch, Whoop, Garmin, Fitbit, Oura).
- **Finding / Root Cause**: Apple HealthKit data lives on-device on iOS and has no public web OAuth API. Only a native iOS app (or an Apple Shortcuts webhook/export workflow) can read HealthKit metrics, whereas Whoop, Garmin, Fitbit, and Oura expose cloud OAuth APIs usable from a backend.
- **Prevention**: Recorded in [docs/adr/0001-architecture-and-wearable-strategy.md](adr/0001-architecture-and-wearable-strategy.md), enforced via `WEARABLE_CATALOG` transport metadata in `src/wearables/catalog.ts`, and documented in `.agents/skills/wearable-adapter/SKILL.md`.
