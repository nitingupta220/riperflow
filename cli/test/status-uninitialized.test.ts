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
