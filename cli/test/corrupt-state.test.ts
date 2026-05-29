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
    const init = run(tmp, ['init', '--yes']);
    if (init.code !== 0) throw new Error(`init --yes failed (exit ${init.code}): ${init.stderr}`);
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
    expect(r.stdout).not.toMatch(/bogus-phase/);   // corrupt phase must not be shown raw
    expect(r.stdout).toMatch(/UNINITIATED/i);       // fell back to the default phase name
  });
});
