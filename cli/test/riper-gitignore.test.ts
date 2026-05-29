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
    const init = run(tmp, ['init', '--yes']);
    if (init.code !== 0) throw new Error(`init --yes failed (exit ${init.code}): ${init.stderr}`);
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
    expect(body).toMatch(/analytics\.db-shm/);
    expect(body).toMatch(/analytics\.db-wal/);
    expect(body).toMatch(/backups\//);
  });

  it('re-running init does not overwrite a user-customized .gitignore', () => {
    const gi = path.join(tmp, '.riper', '.gitignore');
    fs.writeFileSync(gi, 'my-custom-entry\n');
    const r = run(tmp, ['init', '--yes']);
    expect(r.code).toBe(0);
    expect(fs.readFileSync(gi, 'utf-8')).toBe('my-custom-entry\n');
  });
});
