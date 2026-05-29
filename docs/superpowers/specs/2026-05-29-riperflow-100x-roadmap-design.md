# riperflow 100x Roadmap — Design Spec

**Date:** 2026-05-29
**Status:** Approved structure (Approach A), pending spec review
**Source:** `docs/100x-audit.md` (58-agent audit, 42 verified findings)
**Current version:** v1.0.2

---

## 1. What "100x" means here (honest framing)

The audit's single largest lever was a **pivot** to runtime enforcement (an MCP server) as a defensible moat. The owner decided **not** to pivot: riperflow stays positioned as the universal "one source of truth for AI-coding rules across 10 tools" sync tool, and instead **hardens and completes** the existing product.

Under that constraint there is **no single 100x lever**. "100x" is therefore defined as **compounding multiplicative gains** across seven axes, each individually a 2–5× improvement, stacking to a categorically better product:

| Axis | Today | Target | Rough multiple |
|---|---|---|---|
| Correctness | core workflow bricks (deadlock); silent tool drops | zero known bricks; typed tool ids; atomic IO | ∞ → reliable |
| Security/trust | token commit-eligible; dead MCP pkgs; broken secrets | safe in untrusted repos; pinned supply chain | ~5× |
| Docs accuracy | 45KB fiction; stale claims | generated, drift-tested, every claim backed | ~10× |
| Install/startup | 26MB / 152 pkgs; eager imports | ~4MB / ~38 pkgs; lazy | ~6× / ~3× |
| Test/CI rigor | smoke-only; 0% CLI coverage; lint=warn | quality gate; CLI subprocess tests; lint=error | ~4× |
| Feature completeness | 6 half-built subsystems | 6 real subsystems | ~3× |
| Time-to-first-value | blank-page memory bank | auto-populated from codebase | ~5× |

Compounded, this is the "100x" target: not one moat, but a product that is correct, safe, honest, fast, tested, complete, and instantly useful — where today it is none of those at once.

**Two honest risks the owner is accepting** (carried forward into §9):
1. **No moat (deliberately deferred, not abandoned).** The sync category is commoditized (rulesync: 20+ tools, no lock-in). This plan competes on quality/completeness first; the real moat — runtime enforcement — is **traction-gated** and ships in M7 once the product has earned the right to build it (see M7 trigger). Hardening is the prerequisite for traction, and the M1 backbone is built MCP-ready so M7 is cheap to fire on demand.
2. **Max surface for a solo maintainer.** Finishing all 6 subsystems is the audit's #3 existential risk. The plan mitigates by **front-loading a shared backbone** (M1) so subsystems sit on one foundation instead of six divergent islands, and by gating every milestone behind CI quality bars (M5 brought partly forward).

---

## 2. Strategic decisions (locked)

| Decision | Choice | Consequence for the plan |
|---|---|---|
| Ambition | **Harden + ship, no pivot** | Positioning unchanged; MCP enforcement demoted to optional M7 feature |
| Subsystems | **Finish all 6** (dashboard, BMAD, PRD, gates, analytics, MCP) | M6 completes them; M1 backbone is a prerequisite |
| Plan horizon | **Full roadmap, in depth** | All 42 findings sequenced across M0–M7 below |
| Target user | **Both solo + teams** (don't narrow) | Core = solo-friendly defaults; BMAD/gates = team layer, both kept first-class |
| Tool breadth | **Stay at 10** | M6 unifies adapter lifecycle but adds **no** new tools |
| Roadmap shape | **Approach A** (risk-and-value ordered, each milestone shippable) | vs. subsystem-by-subsystem (B) or one big v2 (C) |

---

## 3. Guiding principles

1. **Backbone before features.** ToolId + one enforcement pipeline + atomic IO (M1) land before any subsystem work (M6), so completion builds on solid shared primitives.
2. **Every milestone ships.** Each Mx is an independently releasable version with its own acceptance criteria. No long-lived branches.
3. **Dogfood the thesis.** A "keep your docs accurate" product must have accurate docs and machine-verified claims (M3). Drift checks in CI.
4. **Serve both audiences without forking.** Solo path = zero-config defaults, enforced modes. Team path = BMAD roles/gates/PRD as an additive layer on the same core. One codebase, one config schema.
5. **Tests gate behavior changes.** Behavior-changing milestones (M1, M6) require the CLI subprocess test harness (M5 partially pulled forward) before merge.
6. **Migrations are mandatory, not optional.** Any on-disk format change (ToolId config, state schema) ships a forward migration + a test that loads a v1.0.2 project.

---

## 4. Architecture backbone (the M1 foundation, referenced throughout)

Three shared primitives that most findings depend on:

### 4.1 Canonical `ToolId`
- **Problem:** `tools` is `Record<string,boolean>` camelCase (`core/types.ts:64`); registry uses hyphenated keys + alias rows (`adapters/base.ts:128`); a `.replace('claude-code','claudeCode')` hack (`mcp/manager.ts:442`); detection emits a third convention; two hardcoded lists in `manager.ts` (367, 540) disagree.
- **Design:** a single `ToolId` union type + a `TOOL_REGISTRY` keyed by it (canonical id, display name, aliases, capabilities: `{ rules, mcp, dashboard }`). One `normalizeToolId(input): ToolId | null` at every CLI boundary; unknown ids **error loudly** (not silent exit 0). Delete all alias hacks and hardcoded lists.
- **Unblocks:** silent tool drops, additive-`--tools`, MCP registry split-brain, alias-dependent tests.

### 4.2 One enforcement pipeline
- **Problem:** two divergent impls — `enforcer.ts checkGateBlockers` (special-cases only gate `design` → the deadlock) vs. `gates.ts isOperationAllowedAtGate` (**zero callers**); `protection.ts` is dead in the live path; role approve/deploy perms ignored; `verdict.reason` overwritten so only the last denial surfaces.
- **Design:** `ValidationPipeline` = ordered pure layers `[mode, role, gate, protection]`, each `(op, ctx) → Allow | Deny{reason}`. Aggregate **all** denials. Route every decision through it. `.riper/**` is exempt (fixes deadlock root, see M0 for the fast patch). This is the function M7's MCP server later calls.
- **Unblocks:** deadlock (permanently), dead protection layer, M6 BMAD gates becoming real, M7 enforcement server.

### 4.3 Atomic IO primitive
- **Problem:** zero `fs.rename` anywhere; `saveConfig`/`saveState` truncate-then-write (crash → partial JSON); loads read unlocked while saves lock.
- **Design:** one `atomicUpdateJson(path, mutator, {schema})` — read-under-lock → mutate → validate via schema → write temp → `fsync` → `rename`. Route **all** config/state/memory/MCP writes through it. Schema validation at the trust boundary replaces `any`-typed `JSON.parse`. Delete the ~210-LOC dead `MemoryFileLock` class (zero callers).
- **Unblocks:** corruption/lost-update races, schema-validated IO finding, dead-shadow-layer cleanup.

---

## 5. Milestone roadmap

> Effort legend S/M/L/XL is relative. Each milestone lists the audit findings it closes (with file refs), the key design, and **acceptance criteria** (what makes it done & shippable).

### M0 · v1.0.3 — "Stop the bleeding" (patch)
**Goal:** nothing bricks, machine output pipes cleanly, no secret is commit-eligible.

Scope (all S-effort, high certainty):
- **Design-gate deadlock** (impact 8) — fast patch: exempt `.riper/**` in `core/enforce.ts` and/or drop `enforce` from self-authorizing `gate advance/approve/reset` (`commands/gate.ts:108,167,225`). Full pipeline fix lands in M1; this unblocks now. + inverse regression test.
- **stdout discipline** — move "Detected tools" banner to **stderr** (`index.ts:52`), gate behind `--quiet`; skip `detectTools` for read-only/non-TTY. (Unbreaks `analytics export --format json | jq`.)
- **`status` exit code** — exit non-zero on uninitialized project (`commands/status.ts:14`), matching every other command.
- **corrupt-state guards** — fallback on `MODES[state.currentMode]`/`PHASES` reads so a bad `state.json` yields a clean warning, not `TypeError` on `.emoji`.
- **drop dead deps** — remove `conf`, `picocolors`, `ora` (imported nowhere in `src`/`dist`).
- **`.riper/.gitignore`** — write in `ensureDirectories()` so `dashboard.token`, `analytics.db`, `.pid` are never commit-eligible.
- **delete orphan templates** — `cursor.mdc`, `claude.md` with unexpanded placeholders (dead + misleading).
- **lint in CI** — add `npm run lint` to `ci.yml` (already exits 0 today; zero-cost gate).

**Acceptance:** deadlock reproduction test passes; `| jq` works; uninitialized `status` exits 1; corrupt `state.json` prints a clean message; `npm ls` shows the 3 deps gone; fresh `init` produces `.riper/.gitignore`; CI runs lint.

---

### M1 · v1.1.0 — "Foundation backbone"
**Goal:** the three §4 primitives land; the bug cluster they root is closed.

Scope:
- **§4.1 Canonical `ToolId`** + `normalizeToolId()` + `TOOL_REGISTRY` (arch finding 6/M). Closes: `init --tools claude-code/roo-code` silent failure (3/S), additive `--tools` (4/M), MCP registry split-brain.
- **§4.2 Enforcement pipeline** (arch finding 6/L) — replaces the M0 deadlock patch with the real ordered-layer engine; **wires `protection.ts` into the live path** (closes "protection is dead code" 5/M; required since we're finishing subsystems and protection must actually work).
- **§4.3 Atomic IO** (5/M) + schema-validated JSON I/O (5/S). Closes: no-atomic-writes corruption (5/M).
- **delete dead-code shadow layer** (~250–400 LOC: `MemoryFileLock`, dead `AnalyticsDatabase` factories, unused protection API — keep `protection.ts` metadata exports used by `protect.ts`) (6/M). Flip `tsconfig` `noUnusedLocals`/`noUnusedParameters` → true.
- **config migration** — load a v1.0.2 project, migrate `tools` keys to canonical ids; migration test.

**Acceptance:** every CLI tool-id boundary routes through `normalizeToolId`; unknown id errors with a list of valid ids; all writes go through `atomicUpdateJson`; pipeline aggregates multiple denials; protection denials surface in a live `protect`-guarded op; v1.0.2 project migrates cleanly; dead-code deleted with `tsc` strict-unused passing.

**Risk:** behavior-changing + rewrites ~338 LOC of gate/protection tests. Mitigation: requires the M5 subprocess harness — **pull that harness forward to M1** (see §6).

---

### M2 · v1.2.0 — "Trust & security"
**Goal:** safe to run `npx riperflow` in an untrusted repo; supply chain pinned.

Scope:
- **MCP supply-chain** (5/M) — 6 of 8 advertised MCP packages are dead/deprecated (playwright/docker/sqlite 404; github/brave/postgres deprecated as of 2026-05-29). Repoint to resolving packages, **pin versions**, switch `--global` install path to `execFile` with `--ignore-scripts`, add a CI `npm view` allowlist check.
- **MCP secret handling** (4/S) — GitHub token referenced under 3 names; `substituteEnv` never enabled → ships a literal placeholder while validation falsely passes. Canonicalize on the standard env-var name, emit verbatim, make validation advisory, add a no-placeholder test.
- **Dashboard secret lifecycle** (5/M) — gitignore done in M0; here: move WS auth **off the URL query string** (`dashboard/public/index.html:566`) to a `Sec-WebSocket-Protocol` header reusing the existing constant-time compare; add `dashboard rotate-token`; fix `EADDRINUSE` `process.exit`→reject in `startWebDashboard`.
- **Dashboard `--host` allowlist** (3/S) — refuse non-loopback binds without explicit `--allow-remote` + confirmation; document no-HTTPS.
- **Path-traversal hardening** (2/S) — `utils/path-safety.ts` is lexical-only; add the documented symlink-resolution follow-up (TOCTOU/symlink escape in `restore`).

**Acceptance:** generated MCP configs reference only resolving, pinned packages; CI fails if a referenced pkg 404s; no literal placeholder ships; WS token absent from URL; `rotate-token` works; remote bind requires explicit opt-in; restore rejects symlink escapes (test with a crafted backup).

---

### M3 · v1.3.0 — "Docs truth / dogfood"
**Goal:** every public claim is generated or test-backed; docs stop describing a nonexistent product.

Scope:
- **Quarantine architecture.md** (5/S + 6/M) — 45KB describing 17 nonexistent files + 6 unused libs. Move `architecture.md` + `PRD.md` → `docs/planning/` with a "superseded" banner; fix README links (155–156). Then generate `ARCHITECTURE.md` from the `src/` tree + `TOOL_REGISTRY` + `MODES/GATES`, with a **CI drift check**.
- **Generated README claims** (5/M) — test count (stale 215 vs 225) and token-budget numbers generated from source, not hand-typed.
- **Back the 10× token claim** — `validateRulesLength` is dead code; revive it as a test that measures real rendered rule-file token counts and asserts the headline range (518–1763, ~1350 avg). The claim becomes machine-verified.
- **Document the real dashboard** (5/M) — stop calling a console printout a "TUI dashboard" across README + docs; describe what actually ships.
- **Reconcile/retire PRD** (4/S) — align the PRD scope table with shipped reality or move it to `docs/planning/`.
- **Positioning clarity for both audiences** (partial 6/S, *not* a reposition) — README structured: core (solo, zero-config, enforced modes) up top; BMAD/dashboard/teams as a clearly-marked "Advanced/Teams" section. No enforcement over-claim (capability ships in M7).

**Acceptance:** no doc references a nonexistent file (CI drift check passes); README numbers come from a generator; token-budget test passes and matches the README; PRD/architecture relocated; README clearly separates solo vs. team paths.

---

### M4 · v1.4.0 — "Performance & footprint"
**Goal:** ~84% smaller install, ~2–3× faster startup, bounded analytics.

Scope (performance dimension):
- **Lazy-load command handlers** (6/S) — `index.ts` statically imports all 17 handlers (even `--version` pays the full graph). Convert to dynamic `import()` (pattern exists at `base.ts:126`). ~150–250ms saved.
- **Dependency diet** (7/M) — swap `inquirer` → `@inquirer/prompts` (drops `rxjs`, 12MB / 46% of install); move `express`/`ws` → `optionalDependencies` (mirror `better-sqlite3`), loaded only by `dashboard`. Combined with M0's dead-dep removal: ~26MB/152 pkgs → ~4MB/38 pkgs.
- **Analytics scaling** (4/M + 3/S) — unbounded JSONL + full-file scans + non-idempotent `migrate`. Query SQLite for stats; add rotation/compaction; make `migrate` idempotent (dedupe).
- **Sync efficiency** (3/S) — parallelize the sync fan-out; remove double `loadConfig`; cache templates; one tool-detection per invocation.

**Acceptance:** measured fresh-install size + pkg count hit targets (documented in PR); `riperflow --version` startup time drops measurably (benchmark in CI or PR); dashboard still works with optional deps absent → clear "install extras" message; analytics `migrate` run twice is a no-op; large JSONL doesn't load fully for `stats`.

---

### M5 · v1.5.0 — "DX & quality bar"
**Goal:** regression-proof, scriptable, discoverable. (Test harness partially pulled forward to M1 — see §6; this milestone completes the bar.)

Scope:
- **CI quality gate** (6/M) — lint `warn`→`error` (fix the 43 warnings; promote `no-explicit-any`/`no-unused-vars`); add `vitest.config.ts` with a **ratchet-only coverage floor**; run a one-time `prettier --write` then enforce `--check`.
- **Cover the 0% CLI surface** (6/M) — subprocess tests for `index.ts` + `init/mode/protect/role/setup/status` (round-trip role/gate/mode/protect; corrupt-state clean error; deadlock inverse). These are the only tests that exercise real wiring.
- **Property-test the permission matrix** (5/M) — assert emitted matrix == `formatPermissionMatrix(MODES[id])` for every tool; de-hardcode `opencode.ts:124` prose; single source of truth.
- **CLI ergonomics** (4/L + 4/S) — real `--help` for positional `[action]` subcommands (gate/role/mcp/prd/config); consistent exit codes; `--json` for machine-readable commands; idempotent `init`/`setup`; `--tools` replacement (not additive) semantics now that ToolId exists.
- **Greek-notation handling** (3/S) — make the symbolic notation opt-in / add a `--plain` mode; keep hybrid default but stop it being mandatory comprehension tax.

**Acceptance:** CI blocks on lint errors + coverage regressions + prettier; CLI command layer has meaningful coverage; matrix property test passes; `--help` on every subcommand is useful; documented commands produce documented results; `--json` output validated.

---

### M6 · v1.6.0 — "Finish the six subsystems"
**Goal:** all six subsystems are real, sitting on the M1 backbone. **No new tools (stay at 10).**

Scope:
- **Adapter lifecycle unification** (4/L) — push companion-file lifecycle (uninstall symmetry, `safeWrite`, MCP wiring) up into `BaseAdapter` so the 10 adapters stop diverging. (Unification only — no new adapters.)
- **Memory-bank auto-population** (7/M) — `init` ships 485 lines of **empty** templates; `ensureMemoryBank` (`config/loader.ts:173`) copies them verbatim. Deterministic offline extraction: parse `package.json`/`pyproject`/`go.mod`/`Cargo.toml` for stack + scripts, pull README into the brief, infer architecture from top-level dirs, pre-fill protection defaults. (Optional `--ai` enrichment deferred to M7's server.) Kills the blank-page cliff → time-to-first-value in session one.
- **Web dashboard → real feature** — complete beyond the current thin server: memory-file editor, analytics views, mode/phase visualization, live file-watch already present. Now safe (M2 secured the token/transport).
- **BMAD as enforced workflow** — roles/gates/PRD become real now that the M1 pipeline aggregates role + gate denials. Roles' approve/deploy perms actually enforced; gates gate real operations; PRD lifecycle wired to gates.
- **Analytics insights** — turn raw events into reports (mode usage, workflow completion, weekly) backed by the M4 SQLite query path.

**Acceptance:** uninstall reverses install for all 10 adapters (test); fresh `init` on a real repo produces a non-empty, accurate memory bank; dashboard exposes editor + analytics + viz; a gate/role denial actually blocks a real op end-to-end; `analytics weekly` returns real aggregates.

**Risk (carried):** this is the surface-area milestone. Mitigation: it lands **last among the hardening work**, on a tested backbone, behind the M5 quality gate. If maintainer bandwidth is short, ship subsystems individually (each is independently shippable) rather than blocking the release.

---

### M7 · v2.0.0 — "Enforcement as an optional feature" (NOT a reposition) — TRACTION-GATED
**Goal:** deliver the enforcement *capability* the audit identified, as opt-in — without betting the product on it or over-claiming.

**Trigger (do not start M7 until met).** Strategy: harden now, ship the moat once the product has traction. Fire M7 when **any 2 of 3** hold:
- npm weekly downloads ≥ ~1k sustained, or
- GitHub stars ≥ ~500, or
- ≥3 explicit inbound requests for real AI enforcement.

(Numbers adjustable by owner.) **Why gated, not version-pinned:** building the moat before traction wastes effort on a capability no one is asking for yet and risks the positioning trap; building it *never* (perpetual hardening) forfeits the only defensible advantage. The trigger forces the decision instead of letting it drift.

**Backbone readiness (built during M1, free option held open).** M1's `ValidationPipeline` (§4.2) is authored as a pure function with M7 in mind — M7 is "wrap the existing pipeline in a stdio MCP server + register in adapters," not a from-scratch build. Estimated M7 effort *given the M1 backbone*: days, not weeks. This is what makes "fire on demand" credible — including a fast response if a competitor ships enforcement first.

Scope:
- **MCP enforcement server** (7/L) — a stdio MCP server exposing the M1 `ValidationPipeline` as model-invoked tools (`check_permission`, `get_mode`, `check_protection`, `record_violation`). Reuses pure `enforcer.ts`/`gates.ts`/`violations.ts`/`protection.ts`. Register in the ~5 MCP-capable adapters' generated config (opt-in flag). Server-side denial logging makes violations/analytics real.
- Add `@modelcontextprotocol/sdk` (optional dep).
- **`--ai` memory enrichment** (from M6) rides on this server.

**Positioning guardrail:** marketed as "optionally, the AI can call riperflow to check permissions/protection, with an audit trail" — **never** "the AI cannot violate your rules" (MCP is model-invoked, a strong nudge + audit, not OS-level interception). Capability precedes any claim. Major version bump because MCP config format changes for opted-in tools.

**Acceptance:** server starts; a model calling `check_permission` in a read-only mode gets a deny; denials logged server-side; opt-in only (default unchanged); docs state the honest capability boundary.

---

## 6. Cross-cutting concerns

- **Test harness sequencing.** The CLI subprocess harness (nominally M5) is a **prerequisite for M1** (which rewrites enforcement). Pull the harness *creation* forward to M1; M5 then expands coverage + adds the coverage-floor ratchet. Documented here so the writing-plans phase orders it correctly.
- **Versioning.** SemVer. M0 = patch. M1–M6 = minors (each may ship independently; behavior changes are additive or migrated). M7 = major (MCP config format change for opted-in tools).
- **Migrations.** M1 (ToolId/config) and M7 (MCP config) ship forward migrations + a "load a v1.0.2 project" test. No silent breakage.
- **Release discipline.** Each milestone: green CI (build + test + lint + drift + coverage floor), CHANGELOG entry, README claims regenerated (M3+).
- **Backward compatibility.** Public CLI surface stable across M0–M6; only M7 (v2) may break opted-in MCP config.

## 7. Testing strategy

1. **Unit** (exists) — pure core logic; expand for the new pipeline + ToolId.
2. **Subprocess CLI** (new, M1) — spawn the built binary, assert exit codes/stdout/stderr/files. The only layer that catches the live wiring bugs (deadlock, stdout poisoning, silent tool drops).
3. **Migration** — load fixtures from prior on-disk formats.
4. **Drift/property** (M3/M5) — docs match code; emitted permission matrix matches `MODES`; token-budget claim matches rendered output.
5. **Security** (M2) — symlink-escape restore, no-placeholder MCP config, non-loopback bind refusal.

## 8. Success metrics ("how we know it's 100x")

- **Correctness:** 0 known brick paths; deadlock + corrupt-state + silent-drop covered by regression tests.
- **Footprint:** fresh install ≤ ~5MB / ≤ ~40 pkgs; `--version` startup ≤ ~1/3 of today.
- **Trust:** 0 commit-eligible secrets; 0 dead/unpinned MCP packages; 0 doc claims unverifiable in CI.
- **Coverage:** CLI command layer from 0% to a meaningful floor; coverage ratchet never regresses.
- **TTFV:** fresh `init` yields a non-empty, accurate memory bank with no manual typing.
- **Completeness:** all 6 subsystems pass an end-to-end "real feature" acceptance test.

## 9. Risks & mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| No moat — sync category commoditized | Existential | **Traction-gated M7** ships the enforcement moat once earned; M1 backbone built MCP-ready so it fires in days; compete on quality/completeness/trust meanwhile |
| Competitor ships enforcement first during hardening | Low–Med | Requires a rival to adopt RIPER (a big bet sync tools are unlikely to make fast); monitor; M1 backbone lets M7 fire quickly in response |
| Solo maintainer, 6 subsystems | High | Backbone-first (M1); each subsystem independently shippable; M5 quality gate prevents regressions |
| M1 behavior change breaks users | Med | Forward migration + v1.0.2-load test; subprocess harness before merge |
| Over-claiming enforcement | Med (trust) | Hard positioning guardrail in M7; capability precedes claim |
| Scope creep in "finish subsystems" | Med | YAGNI; acceptance criteria per subsystem; no new tools |

## 10. Explicitly out of scope

- **Product repositioning around enforcement** (owner: no pivot).
- **New tool adapters beyond the current 10** (owner: stay at 10).
- **Cloud sync, team server, vector memory, plugin marketplace** (architecture.md "future" — not in this roadmap).
- **OS-level write interception** (technically out of reach for an MCP/CLI tool; never claimed).

## 11. Open questions (resolve during writing-plans)

1. M6 dashboard "real feature" scope — how far? (editor + analytics + viz is the proposed line; could trim to read-only if bandwidth-limited.)
2. M4 `inquirer` → `@inquirer/prompts` migration touches every interactive prompt — confirm acceptable churn vs. keeping `inquirer` and only removing dead deps.
3. M7 default — opt-in per-tool flag vs. a single global `riperflow mcp enable-enforcement`.
