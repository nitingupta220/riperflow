# Riperflow M0 — "Stop the Bleeding" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship riperflow v1.0.3 — a patch release where nothing bricks, machine-readable output pipes cleanly, corrupt state degrades gracefully, secrets are never commit-eligible, and CI runs lint.

**Architecture:** Seven small, independent fixes to the existing CLI. The headline fix exempts riperflow's own control-plane state file (`.riper/state.json`) from the RIPER enforcement check, breaking an unrecoverable gate/role deadlock. The rest are stdout discipline, an exit-code fix, a corrupt-state fallback, a dependency diet, a `.gitignore`, and a CI lint step. No behavior change to the public methodology.

**Tech Stack:** TypeScript (ESM, `"type":"module"`, `.js` import specifiers), Node 20+, Commander, fs-extra, chalk, vitest. Unit tests run `.ts` directly; subprocess tests spawn the built `dist/index.js` (so they require `npm run build` first).

**Scope note:** This is milestone **M0** of the roadmap in `docs/superpowers/specs/2026-05-29-riperflow-100x-roadmap-design.md`. M1–M7 get their own plans when reached. Do NOT start them here.

**Working directory:** All paths are relative to `cli/` unless prefixed with repo root (`.github/...`). Run all `npm`/`npx` commands from `cli/`.

**Branch first:** You are on `main`. Before Task 1:
```bash
git checkout -b m0/stop-the-bleeding
```

---

## File Structure

| File | Responsibility | Change |
|---|---|---|
| `cli/src/core/enforce.ts` | RIPER permission gate for file ops | Modify — exempt `.riper/state.json` |
| `cli/src/commands/status.ts` | `status` command | Modify — exit 1 when uninitialized; corrupt-state fallback |
| `cli/src/commands/mode.ts` | `mode` command | Modify — corrupt-state fallback |
| `cli/src/core/modes.ts` | Mode/phase definitions | Modify — add `getModeOrDefault`/`getPhaseOrDefault` |
| `cli/src/index.ts` | CLI entry + preAction hook | Modify — banner to stderr |
| `cli/src/config/loader.ts` | Config/state IO + dir scaffolding | Modify — write `.riper/.gitignore` |
| `cli/package.json` | Dependencies | Modify — drop `conf`,`ora`,`picocolors` |
| `.github/workflows/ci.yml` | CI | Modify — add `npm run lint` |
| `cli/test/control-plane-deadlock.test.ts` | Deadlock regression | Create (unit) |
| `cli/test/status-uninitialized.test.ts` | Exit-code regression | Create (subprocess) |
| `cli/test/stdout-discipline.test.ts` | Pipe-safety regression | Create (subprocess) |
| `cli/test/corrupt-state.test.ts` | Corrupt-state regression | Create (subprocess) |
| `cli/test/riper-gitignore.test.ts` | Secret-hygiene regression | Create (subprocess) |

---

## Task 1: Exempt `.riper/state.json` from enforcement (fix the control-plane deadlock)

**Why:** `gate advance/approve/reset` (`commands/gate.ts:108,167,225`), `role set` (`commands/role.ts:91`), and the dashboard mode-flip (`dashboard/server.ts:253`) all call `enforce('write', '.riper/state.json')`. In the default `research` mode, `checkModePermissions` blocks all writes; and once the quality gate is at `design`, `checkGateBlockers` (`core/enforcer.ts:185`) blocks writes regardless of mode. So you cannot advance/approve/reset the gate — the only escape is hand-editing JSON. `.riper/state.json` is riperflow's own bookkeeping, not a user artifact; it must never be gated. (PRD docs under `.riper/prds/` and `.riper/protection.json` stay gated by mode — that is intended behavior, enshrined by `dist-smoke.test.ts:203`.)

**Files:**
- Create: `cli/test/control-plane-deadlock.test.ts`
- Modify: `cli/src/core/enforce.ts:31-35` (top of `enforce()`)

- [ ] **Step 1: Write the failing test**

Create `cli/test/control-plane-deadlock.test.ts`:

```typescript
import { describe, it, expect, vi } from 'vitest';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { gateCommand } from '../src/commands/gate.js';
import {
  saveState, getDefaultState, saveConfig, getDefaultConfig, loadState,
} from '../src/config/loader.js';

// Reproduces the control-plane deadlock: in the DEFAULT research mode (read-only)
// with the quality gate at 'design', every command that writes .riper/state.json
// (gate advance/approve/reset, role set, dashboard mode-flip) was blocked by
// enforce(), making the gate workflow unrecoverable without hand-editing JSON.
async function setupBrickedProject(): Promise<string> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'riper-deadlock-'));
  await fs.ensureDir(path.join(tmp, '.riper'));
  const spy = vi.spyOn(process, 'cwd').mockReturnValue(tmp);
  try {
    await saveConfig(getDefaultConfig());
    // DEFAULT state => currentMode 'research' (read-only). Pre-record the design
    // gate's required approvals so the ONLY thing that could block `advance` is
    // the (buggy) enforce() write-check on .riper/state.json.
    await saveState({
      ...getDefaultState(),
      gateStatuses: {
        current: 'design',
        design: {
          gate: 'design',
          approved: true,
          approvers: ['po', 'architect'],
          timestamp: new Date().toISOString(),
        },
      },
    });
  } finally {
    spy.mockRestore();
  }
  return tmp;
}

async function runWithExitGuard(fn: () => Promise<unknown>): Promise<{ exitCode: number | null; output: string }> {
  let exitCode: number | null = null;
  const origExit = process.exit;
  const lines: string[] = [];
  const origLog = console.log;
  process.exit = ((code?: number) => { exitCode = code ?? 0; throw new Error(`exit:${code}`); }) as any;
  console.log = (...args: any[]) => lines.push(args.join(' '));
  try {
    await fn().catch((e) => {
      if (!(e instanceof Error) || !e.message.startsWith('exit:')) throw e;
    });
  } finally {
    process.exit = origExit;
    console.log = origLog;
  }
  return { exitCode, output: lines.join('\n') };
}

describe('control-plane deadlock: .riper/state.json is exempt from enforce()', () => {
  it('gate advance succeeds in default research mode (was bricked by enforce)', async () => {
    const tmp = await setupBrickedProject();
    const spy = vi.spyOn(process, 'cwd').mockReturnValue(tmp);
    try {
      const { exitCode } = await runWithExitGuard(() => gateCommand('advance'));
      expect(exitCode).toBeNull(); // no process.exit fired
      const after = await loadState();
      expect(after?.gateStatuses?.current).toBe('development');
    } finally {
      spy.mockRestore();
      await fs.remove(tmp);
    }
  });

  it('gate reset succeeds in research mode (the fully unrecoverable case)', async () => {
    const tmp = await setupBrickedProject();
    const spy = vi.spyOn(process, 'cwd').mockReturnValue(tmp);
    try {
      const { exitCode } = await runWithExitGuard(() => gateCommand('reset'));
      expect(exitCode).toBeNull();
      const after = await loadState();
      expect(after?.gateStatuses?.current).toBe('design');
    } finally {
      spy.mockRestore();
      await fs.remove(tmp);
    }
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run test/control-plane-deadlock.test.ts`
Expected: FAIL — `exitCode` is `1` (not `null`) because `enforce()` throws `EnforcementError` ("does not allow WRITE" / "Code modifications blocked at Design") and `advanceGate` calls `process.exit(1)`.

- [ ] **Step 3: Implement the exemption**

In `cli/src/core/enforce.ts`, insert the exemption at the very start of the `enforce` function body (before `const state = await loadState();`):

```typescript
export async function enforce(
  action: 'read' | 'write' | 'delete' | 'create',
  targetPath: string
): Promise<void> {
  // riperflow's own runtime state file is control-plane bookkeeping, not a
  // user-authored artifact. Gating it by the user's RIPER mode/gate creates an
  // unrecoverable deadlock: switching gate/role/mode writes .riper/state.json,
  // but the current gate ('design' blocks writes) or read-only mode forbids
  // exactly that write. Always allow operations on the control-plane state file.
  const normalizedTarget = targetPath.replace(/\\/g, '/');
  if (normalizedTarget === '.riper/state.json' || normalizedTarget.endsWith('/.riper/state.json')) {
    return;
  }

  const state = await loadState();
```

(Leave the rest of the function unchanged.)

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run test/control-plane-deadlock.test.ts`
Expected: PASS (both cases).

- [ ] **Step 5: Run the existing gate test to confirm no regression**

Run: `npx vitest run test/gate-progression.test.ts`
Expected: PASS (2 tests). The exemption only loosens `.riper/state.json`; gate-progression logic is unchanged.

- [ ] **Step 6: Commit**

```bash
git add cli/src/core/enforce.ts cli/test/control-plane-deadlock.test.ts
git commit -m "fix(core): exempt .riper/state.json from enforce to break gate/role deadlock"
```

---

## Task 2: `status` exits non-zero on an uninitialized project

**Why:** Every other command exits 1 when RIPER isn't initialized; `status` (`commands/status.ts:14`) `return`s (exit 0). This breaks `riperflow status >/dev/null && ...` scripting.

**Files:**
- Create: `cli/test/status-uninitialized.test.ts`
- Modify: `cli/src/commands/status.ts:11-15`

- [ ] **Step 1: Write the failing test**

Create `cli/test/status-uninitialized.test.ts`:

```typescript
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, '..', 'dist', 'index.js');

function run(cwd: string, args: string[]): { code: number; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf-8' });
  return { code: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
}

describe('status on an uninitialized project', () => {
  beforeAll(() => {
    if (!fs.existsSync(CLI)) throw new Error(`dist build missing at ${CLI} — run \`npm run build\` first`);
  });

  it('exits non-zero, matching every other command', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'riper-status-uninit-'));
    try {
      const r = run(tmp, ['status']);
      expect(r.code).toBe(1);
      expect(r.stdout + r.stderr).toMatch(/not initialized/i);
    } finally {
      fs.removeSync(tmp);
    }
  });
});
```

- [ ] **Step 2: Build and run the test to verify it fails**

Run: `npm run build && npx vitest run test/status-uninitialized.test.ts`
Expected: FAIL — `r.code` is `0` (current code `return`s instead of exiting 1).

- [ ] **Step 3: Implement the exit code**

In `cli/src/commands/status.ts`, change the uninitialized branch:

```typescript
  if (!config || !state) {
    console.log(chalk.yellow('⚠ RIPER is not initialized.\n'));
    console.log(chalk.gray('Run "riperflow init" to get started.\n'));
    process.exit(1);
  }
```

(Replace the trailing `return;` with `process.exit(1);`.)

- [ ] **Step 4: Rebuild and run the test to verify it passes**

Run: `npm run build && npx vitest run test/status-uninitialized.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add cli/src/commands/status.ts cli/test/status-uninitialized.test.ts
git commit -m "fix(status): exit non-zero on uninitialized project"
```

---

## Task 3: Move the "Detected tools" banner to stderr

**Why:** The `preAction` hook (`index.ts:52`) writes `Detected tools: …` to **stdout** on every command in an initialized project. `analytics export --format json` writes pure JSON to stdout (`commands/analytics.ts:153`), so the banner corrupts `riperflow analytics export --format json | jq`.

**Files:**
- Create: `cli/test/stdout-discipline.test.ts`
- Modify: `cli/src/index.ts:51-53`

- [ ] **Step 1: Write the failing test**

Create `cli/test/stdout-discipline.test.ts`:

```typescript
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, '..', 'dist', 'index.js');

function run(cwd: string, args: string[]): { code: number; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf-8' });
  return { code: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
}

describe('stdout discipline (preAction banner must not poison stdout)', () => {
  let tmp: string;

  beforeAll(() => {
    if (!fs.existsSync(CLI)) throw new Error(`dist build missing at ${CLI} — run \`npm run build\` first`);
  });

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'riper-stdout-'));
    run(tmp, ['init', '--yes']);                          // config now exists
    fs.ensureDirSync(path.join(tmp, '.cursor', 'rules')); // guarantee a detectable tool
  });

  afterEach(() => {
    fs.removeSync(tmp);
  });

  it('banner goes to stderr, not stdout', () => {
    const r = run(tmp, ['status']);
    expect(r.stderr).toMatch(/Detected tools/);
    expect(r.stdout).not.toMatch(/Detected tools/);
  });

  it('analytics export --format json emits parseable JSON on stdout', () => {
    const r = run(tmp, ['analytics', 'export', '--format', 'json']);
    expect(() => JSON.parse(r.stdout)).not.toThrow();
  });
});
```

- [ ] **Step 2: Build and run the test to verify it fails**

Run: `npm run build && npx vitest run test/stdout-discipline.test.ts`
Expected: FAIL — banner appears in `stdout` (first case) and `JSON.parse(r.stdout)` throws because stdout starts with `Detected tools: …` (second case).

- [ ] **Step 3: Implement the move to stderr**

In `cli/src/index.ts`, change the banner line inside the `preAction` hook:

```typescript
        const tools = await detectTools();
        if (tools.length > 0) {
          console.error(chalk.gray(`\nDetected tools: ${tools.map(t => t.displayName).join(', ')}\n`));
        }
```

(Change `console.log` to `console.error` on line 52. Leave everything else in the hook unchanged.)

- [ ] **Step 4: Rebuild and run the test to verify it passes**

Run: `npm run build && npx vitest run test/stdout-discipline.test.ts`
Expected: PASS (both cases).

- [ ] **Step 5: Commit**

```bash
git add cli/src/index.ts cli/test/stdout-discipline.test.ts
git commit -m "fix(cli): write 'Detected tools' banner to stderr so machine output pipes cleanly"
```

---

## Task 4: Corrupt-state fallback (no `TypeError` on a bad `state.json`)

**Why:** `status.ts:20-24` and `mode.ts:20-23` do `MODES[state.currentMode].emoji` / `PHASES[state.currentPhase]`. A hand-edited or corrupt `state.json` with an unknown mode yields `undefined.emoji` → an uncaught `TypeError` with a stack trace. Add safe accessors and use them.

**Files:**
- Create: `cli/test/corrupt-state.test.ts`
- Modify: `cli/src/core/modes.ts` (add two helpers near the existing `getMode`/`getPhase`)
- Modify: `cli/src/commands/status.ts:20-21`
- Modify: `cli/src/commands/mode.ts:20`

- [ ] **Step 1: Write the failing test**

Create `cli/test/corrupt-state.test.ts`:

```typescript
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, '..', 'dist', 'index.js');

function run(cwd: string, args: string[]): { code: number; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf-8' });
  return { code: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
}

function corruptState(tmp: string): void {
  const statePath = path.join(tmp, '.riper', 'state.json');
  const st = JSON.parse(fs.readFileSync(statePath, 'utf-8'));
  st.currentMode = 'bogus-mode';
  st.currentPhase = 'bogus-phase';
  fs.writeFileSync(statePath, JSON.stringify(st, null, 2));
}

describe('corrupt state.json degrades gracefully', () => {
  let tmp: string;

  beforeAll(() => {
    if (!fs.existsSync(CLI)) throw new Error(`dist build missing at ${CLI} — run \`npm run build\` first`);
  });

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'riper-corrupt-'));
    run(tmp, ['init', '--yes']);
    corruptState(tmp);
  });

  afterEach(() => {
    fs.removeSync(tmp);
  });

  it('status falls back to defaults instead of throwing TypeError', () => {
    const r = run(tmp, ['status']);
    expect(r.stdout + r.stderr).not.toMatch(/TypeError/);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/Research/); // fell back to the default mode
  });

  it('mode (no arg) falls back to defaults instead of throwing TypeError', () => {
    const r = run(tmp, ['mode']);
    expect(r.stdout + r.stderr).not.toMatch(/TypeError/);
    expect(r.code).toBe(0);
  });
});
```

- [ ] **Step 2: Build and run the test to verify it fails**

Run: `npm run build && npx vitest run test/corrupt-state.test.ts`
Expected: FAIL — output contains `TypeError: Cannot read properties of undefined (reading 'emoji')` and `r.code` is `1`.

- [ ] **Step 3: Add the safe accessors**

In `cli/src/core/modes.ts`, add after the existing `getPhase` function (around line 225):

```typescript
export function getModeOrDefault(modeName: string | undefined): ModeDefinition {
  return (modeName ? MODES[modeName.toLowerCase()] : undefined) ?? MODES.research;
}

export function getPhaseOrDefault(phaseName: string | undefined): PhaseDefinition {
  return (phaseName ? PHASES[phaseName.toLowerCase()] : undefined) ?? PHASES.uninitiated;
}
```

- [ ] **Step 4: Use the accessors in `status.ts`**

In `cli/src/commands/status.ts`, change the import on line 3 and the lookups on lines 20-21:

```typescript
import { MEMORY_FILES, MODES, PHASES, getModeOrDefault, getPhaseOrDefault } from '../core/modes.js';
```

```typescript
  const mode = getModeOrDefault(state.currentMode);
  const phase = getPhaseOrDefault(state.currentPhase);
```

(`MODES`/`PHASES` stay imported — `MEMORY_FILES` is still used; `MODES`/`PHASES` may now be unused in this file, so drop them from the import if `npm run lint`/`tsc` complains: `import { MEMORY_FILES, getModeOrDefault, getPhaseOrDefault } from '../core/modes.js';`)

- [ ] **Step 5: Use the accessor in `mode.ts`**

In `cli/src/commands/mode.ts`, change the import on line 4 and line 20:

```typescript
import { MODES, getMode, getModeOrDefault } from '../core/modes.js';
```

```typescript
    const modeDef = getModeOrDefault(state.currentMode);
```

(`MODES` is still used at line 28 for the modes list, keep it. `getMode` is still used at line 46, keep it.)

- [ ] **Step 6: Rebuild and run the test to verify it passes**

Run: `npm run build && npx vitest run test/corrupt-state.test.ts`
Expected: PASS (both cases).

- [ ] **Step 7: Run lint to catch any now-unused import**

Run: `npm run lint`
Expected: exit 0 (warnings OK). If a `no-unused-vars` warning appears for `MODES`/`PHASES` in `status.ts`, remove them from that import as noted in Step 4.

- [ ] **Step 8: Commit**

```bash
git add cli/src/core/modes.ts cli/src/commands/status.ts cli/src/commands/mode.ts cli/test/corrupt-state.test.ts
git commit -m "fix(status,mode): fall back to default mode/phase on corrupt state instead of crashing"
```

---

## Task 5: Drop the dead dependencies `conf`, `ora`, `picocolors`

**Why:** All three are declared production dependencies but imported nowhere in `src/`, `test/`, or `scripts/` (verified: zero matches). Pure download weight.

**Files:**
- Modify: `cli/package.json` (dependencies), `cli/package-lock.json` (auto)

- [ ] **Step 1: Re-verify they are unused**

Run: `grep -rn "'conf'\|\"conf\"\|picocolors\|'ora'\|\"ora\"" src test scripts --include='*.ts' --include='*.mjs' --include='*.js'`
Expected: no output (empty). If anything prints, STOP — do not remove that dependency.

- [ ] **Step 2: Uninstall the three packages**

Run: `npm uninstall conf ora picocolors`
Expected: `package.json` no longer lists them under `dependencies`; `package-lock.json` updated.

- [ ] **Step 3: Verify the build still succeeds**

Run: `npm run build`
Expected: exits 0, `dist/` regenerated.

- [ ] **Step 4: Verify the full suite still passes**

Run: `npx vitest run`
Expected: all tests PASS (including the new ones from Tasks 1-4).

- [ ] **Step 5: Commit**

```bash
git add cli/package.json cli/package-lock.json
git commit -m "chore(deps): drop unused conf, ora, picocolors"
```

---

## Task 6: Write `.riper/.gitignore` so secrets are never commit-eligible

**Why:** `init` never creates a `.gitignore`, so the 256-bit `dashboard.token`, `analytics.db`, and `.pid` files land commit-eligible in the user's repo. Write a scoped `.gitignore` (ignore only the sensitive/machine-local files — users may legitimately commit `config.json`/`state.json`).

**Files:**
- Create: `cli/test/riper-gitignore.test.ts`
- Modify: `cli/src/config/loader.ts` (`ensureDirectories`, lines 84-95)

- [ ] **Step 1: Write the failing test**

Create `cli/test/riper-gitignore.test.ts`:

```typescript
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, '..', 'dist', 'index.js');

function run(cwd: string, args: string[]): { code: number; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf-8' });
  return { code: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
}

describe('.riper/.gitignore keeps secrets out of version control', () => {
  let tmp: string;

  beforeAll(() => {
    if (!fs.existsSync(CLI)) throw new Error(`dist build missing at ${CLI} — run \`npm run build\` first`);
  });

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'riper-gitignore-'));
    run(tmp, ['init', '--yes']);
  });

  afterEach(() => {
    fs.removeSync(tmp);
  });

  it('init writes .riper/.gitignore excluding token, pid, and db', () => {
    const gi = path.join(tmp, '.riper', '.gitignore');
    expect(fs.existsSync(gi)).toBe(true);
    const body = fs.readFileSync(gi, 'utf-8');
    expect(body).toMatch(/dashboard\.token/);
    expect(body).toMatch(/\*\.pid/);
    expect(body).toMatch(/analytics\.db/);
  });
});
```

- [ ] **Step 2: Build and run the test to verify it fails**

Run: `npm run build && npx vitest run test/riper-gitignore.test.ts`
Expected: FAIL — `.riper/.gitignore` does not exist.

- [ ] **Step 3: Implement the `.gitignore` write**

In `cli/src/config/loader.ts`, extend `ensureDirectories` (after the `for (const dir of dirs)` loop, before the closing brace):

```typescript
export async function ensureDirectories(): Promise<void> {
  const dirs = [
    getRiperDir(),
    getMemoryBankDir(),
    getGlobalDir(),
    path.join(getRiperDir(), 'backups')
  ];

  for (const dir of dirs) {
    await fs.ensureDir(dir);
  }

  // Keep machine-local secrets and artifacts out of version control. Users may
  // legitimately commit config.json / state.json to share project setup, so we
  // ignore only the sensitive / machine-specific files, not the whole directory.
  const gitignorePath = path.join(getRiperDir(), '.gitignore');
  if (!(await fs.pathExists(gitignorePath))) {
    await fs.writeFile(gitignorePath, [
      '# Riperflow machine-local files — never commit these',
      'dashboard.token',
      '*.pid',
      'analytics.db',
      'analytics.db-shm',
      'analytics.db-wal',
      'backups/',
      '',
    ].join('\n'));
  }
}
```

- [ ] **Step 4: Rebuild and run the test to verify it passes**

Run: `npm run build && npx vitest run test/riper-gitignore.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add cli/src/config/loader.ts cli/test/riper-gitignore.test.ts
git commit -m "fix(init): write .riper/.gitignore so dashboard token and db are never commit-eligible"
```

---

## Task 7: Run lint in CI

**Why:** CI runs only build + tests. `npm run lint` (`eslint src --ext .ts`) already exits 0 (43 warnings, 0 errors) — a zero-cost quality gate. The stale comment in `ci.yml` wrongly implies lint is blocked.

**Files:**
- Modify: `.github/workflows/ci.yml:34-40` (repo root)

- [ ] **Step 1: Confirm lint exits 0 locally**

Run (from `cli/`): `npm run lint; echo "exit=$?"`
Expected: ends with `✖ 43 problems (0 errors, 43 warnings)` and `exit=0`. (If `exit` is non-zero, STOP — a `no-error` assumption broke; fix the error before wiring CI.)

- [ ] **Step 2: Add the lint step and remove the stale comment**

In `.github/workflows/ci.yml`, replace the steps block (lines 34-40):

```yaml
      - run: npm ci
      - run: npm run build
      - run: npm run lint
      - run: npx vitest run
```

(Delete the three trailing comment lines about lint being deferred.)

- [ ] **Step 3: Verify the workflow file is valid YAML**

Run (from repo root): `node -e "const fs=require('fs'); const s=fs.readFileSync('.github/workflows/ci.yml','utf8'); if(!/npm run lint/.test(s)) throw new Error('lint step missing'); if(/once those are cleaned up/.test(s)) throw new Error('stale comment still present'); console.log('ci.yml OK');"`
Expected: prints `ci.yml OK`.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: run npm run lint as a quality gate"
```

---

## Final verification (before opening the PR)

- [ ] **Step 1: Clean build + full suite**

Run (from `cli/`): `npm run build && npx vitest run`
Expected: build succeeds; ALL tests pass (the 5 new test files + the existing suite, ~225+ tests).

- [ ] **Step 2: Lint**

Run: `npm run lint; echo "exit=$?"`
Expected: `exit=0`.

- [ ] **Step 3: Manual smoke of the headline fix**

```bash
cd "$(mktemp -d)"
node /home/nitin/riperflow/cli/dist/index.js init --yes
node /home/nitin/riperflow/cli/dist/index.js gate reset       # must NOT error in default research mode
node /home/nitin/riperflow/cli/dist/index.js gate advance     # advances (or reports missing approvals) — must NOT say "does not allow WRITE"
node /home/nitin/riperflow/cli/dist/index.js status; echo "status-exit=$?"   # initialized => 0
```
Expected: no `EnforcementError` / "does not allow WRITE" on the gate commands; `status-exit=0`.

- [ ] **Step 4: Bump version to 1.0.3**

In `cli/package.json`, set `"version": "1.0.3"`. Add a `CHANGELOG.md` entry (or top-of-file note) summarizing the 7 fixes.

```bash
git add cli/package.json CHANGELOG.md
git commit -m "chore(release): v1.0.3 — stop the bleeding (deadlock, stdout, exit codes, secrets, lint)"
```

- [ ] **Step 5: Push and open the PR**

```bash
git push -u origin m0/stop-the-bleeding
gh pr create --title "M0: Stop the bleeding (v1.0.3)" --body "Fixes the control-plane deadlock, stdout pipe poisoning, status exit code, corrupt-state crash, commit-eligible secrets, dead deps, and wires lint into CI. See docs/superpowers/plans/2026-05-29-riperflow-m0-stop-the-bleeding.md."
```

---

## Notes for the executor

- **Subprocess tests need a fresh `dist/`.** Always `npm run build` before running any test file that spawns `dist/index.js` (Tasks 2,3,4,6). Unit tests (Task 1) run `.ts` directly — no build needed.
- **`role set` and the dashboard mode-flip are fixed by Task 1** — they call the identical `enforce('write', '.riper/state.json')`. The gate tests prove the exemption; no separate test is required for M0.
- **Do not touch `prd`/`protect` enforcement** — they write `.riper/prds/*.json` and `.riper/protection.json`, which are intentionally mode-gated (`dist-smoke.test.ts:203` enshrines `prd create` being blocked in research mode). Changing that is out of scope for M0 (handled by the M1 enforcement-pipeline rework).
- **`.riper/.gitignore`** only protects new `init`s. A separate note in the M0 PR should tell existing users to add the same lines manually (or run `init` again — it is idempotent for the gitignore via the `pathExists` guard).
