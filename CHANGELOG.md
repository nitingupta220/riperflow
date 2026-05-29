# Changelog

## 1.0.3 — 2026-05-29

**M0 "stop the bleeding" — correctness, hygiene, and CI.**

### Fixed
- **Control-plane deadlock:** `gate advance/approve/reset`, `role set`, and the dashboard mode-flip no longer brick in read-only modes or at the `design` gate. `.riper/state.json` (riperflow's own bookkeeping) is exempt from RIPER mode/gate enforcement; user files, PRDs, and the protection registry remain gated.
- **`status` exit code:** exits non-zero on an uninitialized project, matching every other command (scriptability).
- **Pipe safety:** the "Detected tools" banner now goes to stderr, so `riperflow analytics export --format json | jq` works.
- **Corrupt state:** `status` and `mode` fall back to the default mode/phase instead of crashing with a `TypeError` on a hand-edited `state.json`.
- **Secret hygiene:** `init` writes `.riper/.gitignore` so `dashboard.token`, `*.pid`, and `analytics.db*` are never commit-eligible (`config.json`/`state.json` stay committable).

### Changed
- Dropped unused dependencies `conf`, `ora`, `picocolors`.

### CI
- `npm run lint` now runs as a quality gate.
