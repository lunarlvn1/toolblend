import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { denoiseOutput } from './denoiser.mjs';

const execAsync = promisify(exec);

export async function atomicEditAndVerify(cwd, { edits = [], verify = '', rollbackOnFail = true, verifyTimeoutMs = 45000 }) {
  if (!Array.isArray(edits) || edits.length === 0) {
    return { ok: false, error: 'No edits provided' };
  }

  const backups = new Map(); // fullPath -> { existed, content }
  const staged = [];

  // Phase 1: Validate all edits in memory before touching disk
  for (const ed of edits) {
    const full = path.resolve(cwd, ed.path);
    const existed = fs.existsSync(full);
    const orig = existed ? fs.readFileSync(full, 'utf8') : '';
    backups.set(full, { existed, content: orig });

    if (typeof ed.create === 'string') {
      staged.push({ full, rel: path.relative(cwd, full), next: ed.create, hunksApplied: 1 });
      continue;
    }

    if (!existed) {
      return { ok: false, error: `File not found: ${ed.path}` };
    }

    let cur = orig;
    let count = 0;
    for (const h of (ed.hunks || [])) {
      if (!h.target || !cur.includes(h.target)) {
        return { ok: false, error: `Target not found in ${ed.path}: ${String(h.target || '').slice(0, 80)}` };
      }
      cur = h.replaceAll ? cur.split(h.target).join(h.replacement) : cur.replace(h.target, h.replacement);
      count++;
    }
    staged.push({ full, rel: path.relative(cwd, full), next: cur, hunksApplied: count });
  }

  // Phase 2: Commit all staged writes atomically
  const rollback = () => {
    for (const [full, snap] of backups.entries()) {
      try {
        if (snap.existed) fs.writeFileSync(full, snap.content, 'utf8');
        else if (fs.existsSync(full)) fs.unlinkSync(full);
      } catch {}
    }
  };

  try {
    for (const st of staged) {
      fs.mkdirSync(path.dirname(st.full), { recursive: true });
      fs.writeFileSync(st.full, st.next, 'utf8');
    }
  } catch (e) {
    rollback();
    return { ok: false, error: `Write failed (rolled back): ${e.message}` };
  }

  // Phase 3: Optional inline verify command with denoised output & auto-rollback
  let verifyResult = null;
  if (verify && verify.trim()) {
    try {
      const { stdout, stderr } = await execAsync(verify, {
        cwd,
        timeout: verifyTimeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, CI: '1' }
      });
      const denoised = denoiseOutput((stdout || '') + '\n' + (stderr || ''), { maxChars: 2500 });
      verifyResult = { passed: true, exitCode: 0, ...denoised };
    } catch (e) {
      const raw = (e.stdout || '') + '\n' + (e.stderr || '') + '\n' + (e.message || '');
      const denoised = denoiseOutput(raw, { maxChars: 3000 });
      if (rollbackOnFail) rollback();
      return {
        ok: false,
        rolledBack: !!rollbackOnFail,
        filesTouched: staged.map(s => s.rel),
        verify: { passed: false, exitCode: e.code || 1, ...denoised }
      };
    }
  }

  return {
    ok: true,
    rolledBack: false,
    filesModified: staged.map(s => ({ file: s.rel, hunks: s.hunksApplied })),
    verify: verifyResult
  };
}
