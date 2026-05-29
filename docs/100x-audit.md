# riperflow — 100x Improvement Audit

> Multi-agent audit, 2026-05-29. 7 subsystem maps → 8 dimension analyses → 42 proposals, each adversarially verified (22 confirmed, 20 impact-deflated, 0 rejected). This is analysis only — no code changed.

## TL;DR

riperflow is well-tested (~225 tests) and cleanly built (~10.7k LOC), but it sells **one promise it does not actually keep**: "one source of truth for rules the AI *follows*." Enforcement is advisory markdown, never a runtime gate. That gap is simultaneously the biggest weakness *and* the only defensible moat.

Two root causes generate most of the findings:

1. **Enforcement is honor-system text.** `enforce`/`canPerformOperation` (`enforce.ts:44`, `enforcer.ts:26`) only guard riperflow's *own* `.riper/` files. It never touches the AI's edits to user source. `protection.ts` (locked/frozen files) has **zero live callers**. → North-star fix.
2. **No canonical `ToolId` type.** `tools` is `Record<string,boolean>` camelCase (`types.ts:64`); the registry uses hyphenated keys + alias rows (`base.ts:128`) + a literal `.replace('claude-code','claudeCode')` hack (`mcp/manager.ts:442`); detection emits a third convention. Verified root of 5+ bugs.

Honest framing: only the **strategic levers** (Tier 2) are truly "100x." Everything else is correctness/security/DX hygiene that protects credibility. For a product whose pitch *is* trustworthiness and accurate docs, hygiene is not optional.

---

## NORTH STAR — Ship a real riperflow MCP server

**Make the RIPER methodology runtime-callable, not honor-system markdown.** (Effort: L)

Every enforcement claim today is prose injected into the model's context (`rules-generator.ts:209-219` is pure text; `protection.ts` is dead). The universal-**sync** core is already commoditized — `rulesync` does 20+ tools (vs riperflow's 10) with no lock-in. So riperflow competes in the category it *loses* and gives away the category it could *own*.

An MCP server exposing the **already-pure** logic (`enforcer.ts canPerformOperation`, `gates.ts`, `violations.ts`, `protection.ts`) as model-invoked tools (`check_permission` / `get_mode` / `check_protection`) turns the honor system into a real round-trip with **server-side denial logging** — the one capability rulesync cannot copy without adopting RIPER. It also makes the violations/analytics/dashboard stack *real* instead of decorative.

**Honest deflator:** MCP is *model-invoked* — a strong nudge + audit trail, not OS-level write interception. Do not market "the AI *cannot* violate your rules" — that capability does not exist even after this. Capability must precede the claim.

**Building blocks already exist and are pure.** Main work: add `@modelcontextprotocol/sdk` (not currently a dep, despite architecture.md implying it), write a stdio server with ~7 tools, register it in the ~5 MCP-capable adapters, rewrite rule prose to instruct calling the tools, + tests/docs.

---

## Tier 1 — Stop the bleeding (cheap, unblocks everything)

| Impact | Effort | Item |
|---|---|---|
| **8** | S | **Design-gate deadlock** — permanently bricks the gate/role/prd/protect workflow |
| 6 | M | Introduce canonical `ToolId` + single `normalizeToolId()` (root of 5+ bugs) |
| 5 | S | Fix first-run dead ends + stdout discipline |

- **Deadlock (reproduced live):** once `gateStatuses.current` is persisted as `design` (which `gate reset` itself writes, `gate.ts:234`), every control-plane command (`advance`/`approve`/`reset`, `role set`, `prd`, `protect`, dashboard mode-flip) calls `enforce` write on `.riper/state.json` first and is **blocked by its own gate** — the error literally says "Advance to Development gate first" while blocking the advance. `gate-progression.test.ts:64-66` was engineered to dodge it. Fix: exempt `.riper/**` from the matrix in `enforce.ts` and/or drop `enforce` from the self-authorizing commands. ~5 lines + one inverse regression test.
- **ToolId:** two hardcoded lists in `manager.ts` (367, 540) disagree; `init --tools roo-code` leaves `roo=false`; `--tools` is additive not replacement; MCP registry split-brain. Needs an on-disk config migration path.
- **stdout:** `preAction` hook writes "Detected tools" to STDOUT every command (`index.ts:52`), poisoning `analytics export --format json | jq` (reproduced). `status` exits 0 on uninitialized projects (`status.ts:14`) — the lone outlier. Corrupted `state.json` → raw `TypeError` on `.emoji`.

---

## Tier 2 — Make the promise real (the only genuine 100x levers)

| Impact | Effort | Item |
|---|---|---|
| 7 | L | **NORTH STAR: real MCP enforcement server** (above) |
| 7 | M | **Auto-populate the memory bank from the codebase** |
| 5 | S | Reposition around enforced modes — *only after* MCP ships |

- **Blank-page cliff:** `init` ships 485 lines of **empty** fill-in-the-blank templates; `ensureMemoryBank` (`loader.ts:173`) copies them verbatim with zero scanning. The "source of truth" all 10 tools point at contains **zero truth on first run** — fatal time-to-first-value. Fix tier (a) deterministic offline extraction: parse `package.json`/`pyproject`/`go.mod`/`Cargo.toml` for stack + scripts, pull README into the brief, infer architecture from top-level dirs, pre-fill protection defaults. Tier (b) optional `--ai` enrichment rides on the MCP server.
- **Repositioning trap:** README leads with the commoditized *sync* message. Sharper wedge = "RIPER modes the AI actually follows," targeting solo/small-team devs burned by sweeping agent edits. But the strongest headline describes enforcement that doesn't exist yet — **free copy rewrite only after the north star ships.**

---

## Tier 3 — Trust, safety & architecture hardening

| Impact | Effort | Item |
|---|---|---|
| 6 | L | Collapse the two divergent gate/protection impls into one enforcement pipeline (foundation the MCP server calls into) |
| 5 | S | Code = single source of truth for permission matrix + drift snapshot test |
| 5 | M | Atomic write-to-temp+rename + symmetric locking; delete dead lock class |
| 5 | M | Harden MCP supply-chain + secret handling |
| 5 | M | Dashboard secret lifecycle: gitignore token, WS auth off URL, rotation |

- **Divergent logic:** `enforcer.ts` has a private `checkGateBlockers` special-casing only gate `design` (the deadlock); the richer `gates.ts isOperationAllowedAtGate` has **zero callers**; `protection.ts` is dead in the live path; roles' approve/deploy perms ignored; `verdict.reason` overwritten so only the last denial surfaces.
- **Atomic writes:** zero `fs.rename` anywhere; `saveConfig`/`saveState` truncate-then-write → crash leaves partial JSON; loads read unlocked while saves lock. Real lost-update race (gate approve racing role set; dashboard racing CLI). Blast radius low (small files, fail-safe readers, `.bak` backups) — single `atomicUpdateJson(path, mutator)` + delete the ~210-LOC dead `MemoryFileLock`.
- **MCP supply-chain:** 6 of 8 advertised MCP packages are dead (playwright/docker/sqlite 404; github/brave/postgres deprecated as of 2026-05-29) → generated configs fail at IDE startup. Repoint + pin, `execFile --ignore-scripts` on global install, CI allowlist. GitHub token referenced under 3 names, `substituteEnv` never enabled → ships a literal placeholder while validation falsely passes.
- **Dashboard:** `init` never writes `.gitignore`, so the 256-bit `dashboard.token` (+ `analytics.db`, `.pid`) is commit-eligible in the user's repo; WS token travels in the URL query string (`index.html:566`) → proxy logs; never rotates. Bounded (binds 127.0.0.1, worst authed action is a mode flip).

---

## Tier 4 — Maintainability, CI & documentation truth

| Impact | Effort | Item |
|---|---|---|
| 7 | M | Lazy-load command handlers + drop dead deps + optionalize express/ws/inquirer |
| 6 | M | Quarantine architecture.md (45KB of fiction) + reconcile PRD + docs-drift CI check |
| 6 | M | Promote CI from smoke gate to quality gate (lint + coverage floor) |
| 6 | M | Delete the dead-code shadow layer (~400 LOC unused divergent primitives) |

- **Footprint:** `index.ts` statically imports all 17 handlers → even `--version` pays the full graph incl. inquirer→rxjs (12MB, 46% of install). Lazy `import()` (pattern already at `base.ts:126`) ≈ 150-250ms saved. `conf`/`picocolors`/`ora` are declared prod deps **imported nowhere**. Dropping them + swapping `inquirer`→`@inquirer/prompts` + moving express/ws to optional deps ≈ 26MB/152 pkgs → ~4MB/38 pkgs (~84%). Real wins — ~2-3× startup, ~84% install, **not** 100×.
- **Docs fiction:** for a "keep AI anchored to accurate docs" product, `architecture.md` documents **17 nonexistent files** (engine.ts, symbols.ts, core/bmad/) and 6 unused libs (Ink, React, Vite, Pino, MCP SDK). README test count stale (215 vs 225). The ~10× token-efficiency headline has **no test backing** (`validateRulesLength` is dead code). The product fails to dogfood its own thesis. Blast radius limited to GitHub visitors (not in npm package).

---

## Quick wins (S-effort, do-now)

1. Fix the design-gate deadlock (`.riper/**` bypass in `enforce.ts`).
2. `status` → exit non-zero on uninitialized project (`status.ts:14`).
3. Move "Detected tools" banner to **stderr** (`index.ts:52`); gate behind `--quiet`.
4. Remove `conf`, `picocolors`, `ora` from deps (imported nowhere).
5. Guard `MODES[state.currentMode]`/`PHASES` with a fallback → clean warning, not TypeError.
6. Delete orphan symbolic templates (`cursor.mdc`, `claude.md`) with unexpanded placeholders.
7. Add `npm run lint` to `ci.yml` (already exits 0 today — zero-cost gate).
8. Write `.riper/.gitignore` in `ensureDirectories()` (token / db / pid never commit-eligible).

---

## Top risks

1. **Existential:** core value prop is commoditized (rulesync: 20+ tools, no lock-in). Without the enforcement moat, riperflow is a weaker entrant in a category it loses. The enforcement story is the entire bet.
2. **Positioning trap:** the most compelling headline describes a capability that doesn't exist. Marketing it before/over-claiming after the MCP server ships is a false promise — worse than silence for a trust product.
3. **Sustainability:** one contributor (~50 commits, ~3 weeks) maintains six half-built subsystems (dashboard, BMAD, PRD, gates, protection, MCP, analytics). Surface area exceeds what one person keeps correct. Defer/hide non-core aggressively.
4. **Credibility decay:** the docs are the least accurate artifact in a docs-accuracy product. One spot-checked false claim discounts all of them.
5. **Silent misconfiguration:** missing `ToolId` → tools silently dropped, `--tools` additive, MCP registry split-brain — different result than docs promise, exit 0, no warning. Worst failure mode for first-session trust.

---

## Recommended sequence

```
1. Tier 1: fix deadlock + ToolId + stdout      (now — unblocks everything, cheap)
2. Tier 2b: auto-populate memory bank           (time-to-first-value)
3. Tier 2a: build the MCP enforcement server    (the moat)
4. Tier 2c: reposition copy                      (ONLY after #3 makes the claim true)
5. Tier 3/4: harden + dedupe + docs truth        (protect credibility, ongoing)
```
