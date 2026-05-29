import { describe, it, expect, vi } from 'vitest';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { gateCommand } from '../src/commands/gate.js';
import {
  saveState, getDefaultState, saveConfig, getDefaultConfig,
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
      const after = JSON.parse(await fs.readFile(path.join(tmp, '.riper', 'state.json'), 'utf-8'));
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
      const after = JSON.parse(await fs.readFile(path.join(tmp, '.riper', 'state.json'), 'utf-8'));
      expect(after?.gateStatuses?.current).toBe('design');
    } finally {
      spy.mockRestore();
      await fs.remove(tmp);
    }
  });
});
