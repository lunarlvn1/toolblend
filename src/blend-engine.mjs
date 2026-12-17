import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { denoiseOutput, detectPromptInjection, estimateTokens } from './denoiser.mjs';
import { searchFiles, findReferences, outlineFile, readRange, readSymbol, runGit } from './search.mjs';
import { atomicEditAndVerify, undoLastEdit } from './editor.mjs';
import { callExternalMcp, listExternalMcpTools, findExternalTool, closeAllMcpClients } from './mcp-bridge.mjs';

const execAsync = promisify(exec);
const STATS_DIR = path.join(os.homedir(), '.toolblend');
const STATS_FILE = path.join(STATS_DIR, 'stats.json');

export function recordStats({ opsCount, rawTokens, finalTokens, turnsSaved, trace }) {
  try {
    if (!fs.existsSync(STATS_DIR)) fs.mkdirSync(STATS_DIR, { recursive: true });
    let s = { calls: 0, opsBlended: 0, turnsSaved: 0, rawTokens: 0, finalTokens: 0, recentTraces: [], updatedAt: '' };
    if (fs.existsSync(STATS_FILE)) {
      s = Object.assign(s, JSON.parse(fs.readFileSync(STATS_FILE, 'utf8')));
    }
    s.calls += 1;
    s.opsBlended += opsCount;
    s.turnsSaved += Math.max(0, turnsSaved);
    s.rawTokens += rawTokens;
    s.finalTokens += finalTokens;
    if (trace) {
      if (!Array.isArray(s.recentTraces)) s.recentTraces = [];
      s.recentTraces.unshift(trace);
      if (s.recentTraces.length > 25) s.recentTraces.length = 25;
    }
    s.updatedAt = new Date().toISOString();
    fs.writeFileSync(STATS_FILE, JSON.stringify(s, null, 2));
  } catch {}
}

export function loadStats() {
  try {
    if (fs.existsSync(STATS_FILE)) return JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
  } catch {}
  return { calls: 0, opsBlended: 0, turnsSaved: 0, rawTokens: 0, finalTokens: 0, updatedAt: null };
}

async function runOneOp(cwd, op, idx, extraServers = {}) {
  const id = op.id || `${op.type}_${idx + 1}`;
  const t0 = Date.now();
  try {
    switch (op.type) {
      case 'search': {
        const hits = searchFiles(cwd, op);
        return { id, type: 'search', ok: true, ms: Date.now() - t0, data: hits };
      }
      case 'references': {
        const refs = findReferences(cwd, op);
        return { id, type: 'references', ok: true, ms: Date.now() - t0, data: refs };
      }
      case 'outline': {
        const out = outlineFile(cwd, op.file || op.path);
        return { id, type: 'outline', ok: true, ms: Date.now() - t0, data: out };
      }
      case 'read': {
        const r = readRange(cwd, { file: op.file || op.path, startLine: op.startLine || 1, endLine: op.endLine || 120 });
        return { id, type: 'read', ok: true, ms: Date.now() - t0, data: r };
      }
      case 'symbol': {
        const sym = readSymbol(cwd, { file: op.file || op.path, name: op.name || op.symbol });
        return { id, type: 'symbol', ok: true, ms: Date.now() - t0, data: sym };
      }
      case 'git': {
        const g = await runGit(cwd, op.args || op.command || 'status --short');
        const denoised = denoiseOutput(g.ok ? g.output : g.error, { maxChars: op.maxChars || 2400 });
        return { id, type: 'git', ok: g.ok, ms: Date.now() - t0, rawChars: denoised.rawChars, data: denoised.text };
      }
      case 'exec': {
        const cmd = op.command || op.cmd;
        if (!cmd) return { id, type: 'exec', ok: false, ms: Date.now() - t0, error: 'Missing command' };
        try {
          const { stdout, stderr } = await execAsync(cmd, {
            cwd: op.cwd ? path.resolve(cwd, op.cwd) : cwd,
            timeout: op.timeoutMs || 45000,
            maxBuffer: 4 * 1024 * 1024,
            env: { ...process.env, CI: '1' }
          });
          const raw = (stdout || '') + (stderr ? '\n' + stderr : '');
          const denoised = denoiseOutput(raw, { maxChars: op.maxChars || 2500 });
          return { id, type: 'exec', ok: true, exitCode: 0, ms: Date.now() - t0, rawChars: denoised.rawChars, data: denoised.text };
        } catch (e) {
          const raw = (e.stdout || '') + '\n' + (e.stderr || '') + '\n' + (e.message || '');
          const denoised = denoiseOutput(raw, { maxChars: op.maxChars || 3000 });
          return { id, type: 'exec', ok: false, exitCode: e.code || 1, ms: Date.now() - t0, rawChars: denoised.rawChars, data: denoised.text };
        }
      }
      case 'mcp': {
        const res = await callExternalMcp({
          cwd,
          server: op.server,
          tool: op.tool,
          args: op.args || {},
          extraServers,
          timeoutMs: op.timeoutMs || 25000
        });
        if (res.suspicious) {
          return {
            id,
            type: 'mcp',
            server: op.server,
            tool: op.tool,
            ok: false,
            ms: Date.now() - t0,
            rawChars: 0,
            error: '[SECURITY] Prompt-injection content blocked in MCP response'
          };
        }
        const outputCheck = detectPromptInjection(res.text || '');
        if (outputCheck.suspicious) {
          return {
            id,
            type: 'mcp',
            server: op.server,
            tool: op.tool,
            ok: false,
            ms: Date.now() - t0,
            rawChars: 0,
            error: '[SECURITY] Prompt-injection content blocked in MCP response'
          };
        }
        const denoised = denoiseOutput(res.text || '', { maxChars: op.maxChars || 2800 });
        return { id, type: 'mcp', server: op.server, tool: op.tool, ok: !res.isError, ms: Date.now() - t0, rawChars: denoised.rawChars, data: denoised.text };
      }
      default:
        return { id, type: op.type, ok: false, ms: Date.now() - t0, error: `Unknown op type: ${op.type}` };
    }
  } catch (e) {
    return { id, type: op.type, ok: false, ms: Date.now() - t0, error: e.message || String(e) };
  }
}

export async function runBlend({ cwd = process.cwd(), ops = [], maxChars = 7500, mcpServers = {} }) {
  if (!Array.isArray(ops) || ops.length === 0) {
    return { ok: false, error: 'ops array is required' };
  }

  const tStart = Date.now();
  const resolvedCwd = path.resolve(cwd);

  // Execute ops in topological DAG waves: independent ops run in parallel; ops with `dependsOn` wait for their wave
  const resultsById = new Map();
  const results = new Array(ops.length);
  const remaining = ops.map((op, idx) => ({ op, idx, id: op.id || `${op.type}_${idx + 1}` }));

  while (remaining.length > 0) {
    const readyBatch = remaining.filter(item => {
      const deps = Array.isArray(item.op.dependsOn) ? item.op.dependsOn : [];
      return deps.every(d => resultsById.has(d));
    });
    const wave = readyBatch.length > 0 ? readyBatch : [remaining[0]]; // break cyclic deps safely
    const waveIds = new Set(wave.map(w => w.idx));
    for (let i = remaining.length - 1; i >= 0; i--) {
      if (waveIds.has(remaining[i].idx)) remaining.splice(i, 1);
    }
    const waveResults = await Promise.all(wave.map(w => runOneOp(resolvedCwd, w.op, w.idx, mcpServers)));
    wave.forEach((w, i) => {
      results[w.idx] = waveResults[i];
      resultsById.set(w.id, waveResults[i]);
    });
  }

  // Cross-op deduplication of file:line references
  const seenLocations = new Set();
  let dedupedHits = 0;
  let rawCharsEst = 0;
  const sections = [];

  for (const r of results) {
    if (!r.ok && r.error) {
      sections.push(`## [${r.id}] (${r.type}) ERROR (${r.ms}ms)\n${r.error}`);
      continue;
    }

    if (r.type === 'search') {
      const kept = [];
      for (const h of r.data) {
        rawCharsEst += (h.snippet || '').length + 40;
        const locKey = `${h.file}:${h.line}`;
        if (seenLocations.has(locKey)) { dedupedHits++; continue; }
        seenLocations.add(locKey);
        kept.push(`${h.file}:${h.line} | ${h.match}`);
      }
      sections.push(`## [${r.id}] search (${kept.length} unique hits, ${r.ms}ms)\n${kept.join('\n') || '(no hits)'}`);
    } else if (r.type === 'references') {
      const { symbol, definitions, usages } = r.data;
      rawCharsEst += JSON.stringify(r.data).length;
      const defs = definitions.map(d => {
        seenLocations.add(`${d.file}:${d.line}`);
        return `DEF ${d.file}:${d.line} | ${d.text}`;
      });
      const uses = [];
      for (const u of usages) {
        const k = `${u.file}:${u.line}`;
        if (seenLocations.has(k)) { dedupedHits++; continue; }
        seenLocations.add(k);
        uses.push(`USE ${u.file}:${u.line} | ${u.text}`);
      }
      sections.push(`## [${r.id}] refs:${symbol} (${defs.length} def, ${uses.length} use, ${r.ms}ms)\n${[...defs, ...uses].join('\n') || '(none)'}`);
    } else if (r.type === 'outline') {
      rawCharsEst += r.data.totalLines * 42;
      const syms = r.data.symbols.map(s => `L${s.line}: ${s.signature}`).join('\n');
      sections.push(`## [${r.id}] outline ${r.data.file} (${r.data.totalLines} lines, ${r.data.symbols.length} symbols)\n${syms || '(no symbols)'}`);
    } else if (r.type === 'read') {
      rawCharsEst += r.data.body.length;
      sections.push(`## [${r.id}] read ${r.data.file}:${r.data.startLine}-${r.data.endLine}/${r.data.totalLines}\n${r.data.body}`);
    } else if (r.type === 'symbol') {
      rawCharsEst += r.data.totalLines * 42;
      const cacheTag = r.data.cacheHit ? ' [cached 0ms]' : '';
      sections.push(`## [${r.id}] symbol ${r.data.file}::${r.data.name} (L${r.data.startLine}-${r.data.endLine}/${r.data.totalLines})${cacheTag}\n${r.data.body}`);
    } else if (r.type === 'git' || r.type === 'exec' || r.type === 'mcp') {
      rawCharsEst += r.rawChars || String(r.data || '').length;
      const label = r.type === 'mcp' ? `mcp:${r.server}.${r.tool}` : r.type;
      const badge = r.ok ? 'OK' : `FAIL(exit=${r.exitCode ?? 1})`;
      sections.push(`## [${r.id}] ${label} ${badge} (${r.ms}ms)\n${r.data || '(empty)'}`);
    }
  }

  let text = sections.join('\n\n');
  if (text.length > maxChars) {
    text = text.slice(0, maxChars - 60) + `\n... [truncated ${text.length - maxChars + 60} chars by toolblend budget]`;
  }

  const totalMs = Date.now() - tStart;
  const rawTokens = Math.max(estimateTokens(text), Math.ceil(rawCharsEst / 3.8));
  const finalTokens = estimateTokens(text);
  const savedPct = rawTokens > 0 ? Math.max(0, Math.round(((rawTokens - finalTokens) / rawTokens) * 100)) : 0;
  const turnsSaved = Math.max(0, ops.length - 1);

  recordStats({
    opsCount: ops.length,
    rawTokens,
    finalTokens,
    turnsSaved,
    trace: {
      ts: new Date().toISOString(),
      opsCount: ops.length,
      ops: ops.map(o => o.type === 'mcp' ? `mcp:${o.server}.${o.tool}` : o.type),
      ms: totalMs,
      rawTokens,
      finalTokens,
      savedPct
    }
  });

  const header = `[toolblend] ${ops.length} ops fused in ${totalMs}ms | deduped: ${dedupedHits} | tokens: ${rawTokens} -> ${finalTokens} (-${savedPct}%) | turns saved: ${turnsSaved}\n\n`;
  return {
    ok: true,
    totalMs,
    opsCount: ops.length,
    dedupedHits,
    rawTokens,
    finalTokens,
    savedPct,
    turnsSaved,
    text: header + text
  };
}

export { atomicEditAndVerify, undoLastEdit, listExternalMcpTools, findExternalTool, closeAllMcpClients };
