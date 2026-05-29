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
    const init = run(tmp, ['init', '--yes']);             // config now exists
    if (init.code !== 0) throw new Error(`init --yes failed (exit ${init.code}): ${init.stderr}`);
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
